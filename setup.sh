#!/usr/bin/env bash
# agented-lite setup, for Linux and macOS. On Windows, use setup.ps1.
#
#   ./setup.sh             set everything up (safe to run again)
#   ./setup.sh login       sign Claude Code in again
#   ./setup.sh update      get the newest agented-lite and Claude Code
#   ./setup.sh logs        see what the bot is doing
#   ./setup.sh stop        stop the bot
#   ./setup.sh start       start it again
#   ./setup.sh uninstall   remove the bot, Claude Code's sign-in and its conversations

if [ -z "${BASH_VERSION:-}" ]; then exec bash "$0" "$@"; fi
set -euo pipefail

REPO="its-samzane/agented-lite"
cd "$(dirname "${BASH_SOURCE[0]}")"

# ---------- output ----------

if [ -t 1 ]; then
  BOLD=$'\033[1m' DIM=$'\033[2m' RED=$'\033[31m' GREEN=$'\033[32m' YELLOW=$'\033[33m'
  BLUE=$'\033[34m' RESET=$'\033[0m'
else
  BOLD='' DIM='' RED='' GREEN='' YELLOW='' BLUE='' RESET=''
fi

step() { printf '\n%s==> %s%s\n' "$BOLD$BLUE" "$*" "$RESET"; }
ok() { printf '%s✓%s %s\n' "$GREEN" "$RESET" "$*"; }
note() { printf '%s\n' "$*"; }
warn() { printf '%s!%s %s\n' "$YELLOW" "$RESET" "$*"; }
die() {
  printf '\n%s✗ %s%s\n' "$RED" "$*" "$RESET" >&2
  exit 1
}

# Answers come from the terminal, so the script also works when it is piped in.
ask() {
  printf '%s%s%s ' "$BOLD" "$1" "$RESET"
  if [ -n "${2:-}" ]; then printf '%s[%s]%s ' "$DIM" "$2" "$RESET"; fi
  IFS= read -r REPLY </dev/tty || die "No answer."
  REPLY=${REPLY:-${2:-}}
}

ask_secret() {
  printf '%s%s%s ' "$BOLD" "$1" "$RESET"
  IFS= read -rs REPLY </dev/tty || die "No answer."
  printf '\n'
}

confirm() {
  ask "$1 (y/n)" "${2:-y}"
  case $REPLY in [Yy]*) return 0 ;; *) return 1 ;; esac
}

# A value from .env, or nothing
env_value() {
  if [ -f .env ]; then sed -n "s/^$1=//p" .env | tail -n 1; fi
}

workspace_path() {
  local folder
  folder=$(env_value WORKSPACE_FOLDER)
  folder=${folder:-./workspace}
  printf '%s' "${folder/#\~/$HOME}"
}

# ---------- Docker ----------

DOCKER=(docker)

compose() { "${DOCKER[@]}" compose "$@"; }
docker_ok() { "${DOCKER[@]}" info >/dev/null 2>&1; }

wait_for() {
  local waited=0
  while ! "$1"; do
    if [ "$waited" -ge "$2" ]; then return 1; fi
    sleep 2
    waited=$((waited + 2))
  done
}

install_docker() {
  case "$(uname -s)" in
    Darwin)
      if command -v brew >/dev/null 2>&1 &&
        confirm "Docker is not installed. Install Docker Desktop with Homebrew now?"; then
        brew install --cask docker
      else
        note "Install Docker Desktop from https://www.docker.com/products/docker-desktop/"
        note "Open it once, then run this script again."
        exit 1
      fi
      ;;
    Linux)
      confirm "Docker is not installed. Install it now with Docker's official script? (needs sudo)" ||
        die "Docker is needed. See https://docs.docker.com/engine/install/"
      curl -fsSL https://get.docker.com | sudo sh
      sudo systemctl enable --now docker >/dev/null 2>&1 || true
      # so you can use docker without sudo the next time you log in
      if [ "$(id -u)" != 0 ]; then sudo usermod -aG docker "$(id -un)" || true; fi
      ;;
    *) die "This script is for Linux and macOS. On Windows, use setup.ps1." ;;
  esac
}

need_docker() {
  step "Checking Docker"
  command -v docker >/dev/null 2>&1 || install_docker
  if ! docker_ok; then
    if [ "$(uname -s)" = Darwin ]; then
      note "Starting Docker Desktop..."
      open -a Docker >/dev/null 2>&1 || true
      wait_for docker_ok 180 ||
        die "Docker Desktop did not start. Open it, wait until it is running, and run this script again."
    else
      # the service may be stopped, or this user may not be in the docker group yet
      if command -v systemctl >/dev/null 2>&1; then sudo systemctl start docker || true; fi
      if ! docker_ok && [ "$(id -u)" != 0 ] && sudo docker info >/dev/null 2>&1; then
        DOCKER=(sudo docker)
      fi
      docker_ok || die "Docker is installed but not running. Start it and run this script again."
    fi
  fi
  compose version >/dev/null 2>&1 ||
    die "Docker Compose is missing. See https://docs.docker.com/compose/install/"
  ok "Docker is ready."
}

# ---------- Telegram ----------

TOKEN=''
BOT_USERNAME=''
USER_ID=''

# Calls the Bot API. The token goes to curl on stdin, never on the command line.
tg() {
  printf 'url = "https://api.telegram.org/bot%s/%s"\n' "$TOKEN" "$1${2:+?$2}" |
    curl -sS --max-time 70 -K - 2>/dev/null || true
}

bot_username() {
  tg getMe | sed -n 's/.*"username":"\([A-Za-z0-9_]*\)".*/\1/p'
}

ask_token() {
  step "Your Telegram bot"
  note "1. In Telegram, open @BotFather and send /newbot."
  note "2. Give the bot a name, then a username that ends in \"bot\"."
  note "3. BotFather answers with a token like 123456789:AAH4k... Copy it."
  note ""
  while :; do
    ask_secret "Paste the token here (it stays hidden):"
    TOKEN=$(printf '%s' "$REPLY" | tr -d '[:space:]')
    if ! [[ $TOKEN =~ ^[0-9]{5,}:[A-Za-z0-9_-]{30,}$ ]]; then
      warn "That does not look like a bot token. Try again."
      continue
    fi
    local me
    me=$(tg getMe)
    if [ -z "$me" ]; then die "Could not reach api.telegram.org. Check the internet connection."; fi
    if [[ $me == *'"ok":true'* ]]; then
      BOT_USERNAME=$(bot_username)
      ok "Found your bot: @$BOT_USERNAME"
      return
    fi
    warn "Telegram does not accept this token. Copy it again from @BotFather."
  done
}

# Small readers for getUpdates answers with one update. grep finds nothing in an empty
# answer; that is not an error here.
last_update_id() { grep -o '"update_id":[0-9]*' | tail -n 1 | cut -d: -f2 || true; }
# a private chat has the user's own ID; groups have negative IDs and give nothing
private_chat_id() { grep -o '"chat":{"id":[0-9][0-9]*' | head -n 1 | cut -d: -f3 || true; }
first_username() { grep -o '"username":"[A-Za-z0-9_]*"' | head -n 1 | cut -d'"' -f4 || true; }

find_user() {
  step "Who may use the bot"
  local updates last offset id username deadline
  updates=$(tg getUpdates 'offset=-1&timeout=0')
  if [[ $updates == *'"error_code":409'* ]]; then
    if [[ $updates == *webhook* ]]; then
      tg deleteWebhook >/dev/null
    else
      die "Another program is using this bot right now. Stop it, or make a new bot, and run this script again."
    fi
  fi
  # only a message sent from now on counts
  last=$(printf '%s' "$updates" | last_update_id)
  offset=$((${last:-0} + 1))

  note "Open https://t.me/$BOT_USERNAME in Telegram and press Start (or send /start)."
  printf 'Waiting for your message'
  deadline=$(($(date +%s) + 600))
  while [ "$(date +%s)" -lt "$deadline" ]; do
    updates=$(tg getUpdates "offset=$offset&limit=1&timeout=30&allowed_updates=%5B%22message%22%5D")
    last=$(printf '%s' "$updates" | last_update_id)
    if [ -z "$last" ]; then
      printf '.'
      # a long poll that ends at once means Telegram could not be reached
      if [[ $updates != *'"ok":true'* ]]; then sleep 3; fi
      continue
    fi
    offset=$((last + 1))
    id=$(printf '%s' "$updates" | private_chat_id)
    if [ -z "$id" ]; then continue; fi
    username=$(printf '%s' "$updates" | first_username)
    printf '\n'
    if confirm "A message came from ${username:+@$username, }user ID $id. Is that you?"; then
      USER_ID=$id
      break
    fi
    printf 'Waiting for your message'
  done
  [ -n "$USER_ID" ] || die "No message came in 10 minutes. Run this script again when you are ready."
  # mark it as read, so the bot does not answer this /start again
  tg getUpdates "offset=$offset&timeout=0" >/dev/null
  ok "Only you (ID $USER_ID) can use the bot. Others are ignored."
}

ask_language() {
  step "Language"
  note "  1) English"
  note "  2) Persian (فارسی)"
  ask "Language of the bot's messages:" 1
  case $REPLY in 2 | [Ff]*) LANGUAGE=fa ;; *) LANGUAGE=en ;; esac
}

write_env() {
  local old_umask
  old_umask=$(umask)
  umask 077
  {
    note "# agented-lite settings, written by setup.sh. .env.example lists all of them."
    note "TELEGRAM_BOT_TOKEN=$TOKEN"
    note "TELEGRAM_ALLOWED_USERS=$USER_ID"
    note "BOT_LANGUAGE=$LANGUAGE"
    if [ "$(uname -s)" = Linux ] && [ "$(id -u)" != 0 ]; then
      note ""
      note "# Your user and group on this computer, so the files in the workspace are yours"
      note "AGENT_UID=$(id -u)"
      note "AGENT_GID=$(id -g)"
    fi
  } >.env
  umask "$old_umask"
  ok "Saved the settings in .env"
}

make_workspace() {
  local folder
  folder=$(workspace_path)
  mkdir -p "$folder"
  # run as root, the folder must still belong to the container's user (1000)
  if [ "$(uname -s)" = Linux ] && [ "$(id -u)" = 0 ]; then chown 1000:1000 "$folder"; fi
}

# ---------- Claude Code ----------

claude_signed_in() { compose run --rm --no-deps -T bot claude auth status >/dev/null 2>&1; }

login() {
  step "Signing Claude Code in"
  if [ -n "$(env_value ANTHROPIC_API_KEY)" ]; then
    ok "Claude Code uses the API key in .env."
    note "To sign in with your Claude account instead, delete ANTHROPIC_API_KEY from .env and run ./setup.sh login."
    return
  fi
  note "  1) With your Claude account: a Pro, Max, Team or Enterprise plan (recommended)"
  note "  2) With an Anthropic API key: pay for what you use (console.anthropic.com)"
  ask "How should Claude Code sign in?" 1
  if [ "$REPLY" = 2 ]; then
    ask_secret "Paste the API key here (it stays hidden):"
    local key
    key=$(printf '%s' "$REPLY" | tr -d '[:space:]')
    [ -n "$key" ] || die "No key was given. Run ./setup.sh login to try again."
    if [[ $key != sk-ant-* ]]; then warn "That does not look like an Anthropic API key; saved anyway."; fi
    printf '\nANTHROPIC_API_KEY=%s\n' "$key" >>.env
    ok "Saved the API key in .env"
    return
  fi
  note ""
  note "Claude Code shows a link. Open it in your browser, sign in, then paste the code"
  note "you get back here. If the link looks broken, make this window wider and run"
  note "./setup.sh login again."
  note ""
  compose run --rm -it bot claude auth login || true
  if claude_signed_in; then
    ok "Claude Code is signed in."
  else
    die "Claude Code is not signed in yet. Run ./setup.sh login to try again."
  fi
}

# ---------- the bot ----------

start_bot() {
  step "Starting the bot"
  local since waited=0
  since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  compose up -d --remove-orphans
  while [ "$waited" -lt 120 ]; do
    if grep -q 'bot started' <<<"$(compose logs --no-color --since "$since" bot 2>/dev/null)"; then
      ok "The bot is running."
      return
    fi
    sleep 2
    waited=$((waited + 2))
  done
  compose logs --no-color --since "$since" bot >&2 || true
  die "The bot did not start; its log is above. Fix the problem and run ./setup.sh again."
}

setup() {
  printf '\n%sagented-lite%s · Claude Code from your Telegram\n' "$BOLD" "$RESET"
  command -v curl >/dev/null 2>&1 || die "curl is needed. Install it and run this script again."
  need_docker
  # a bot that is already running would take the messages this setup waits for
  if [ -f .env ]; then compose stop >/dev/null 2>&1 || true; fi

  if [ -n "$(env_value TELEGRAM_BOT_TOKEN)" ] &&
    confirm "Settings from an earlier setup are in .env. Keep them?"; then
    TOKEN=$(env_value TELEGRAM_BOT_TOKEN)
    BOT_USERNAME=$(bot_username)
  else
    ask_token
    find_user
    ask_language
    write_env
  fi
  make_workspace

  step "Building the bot (the first time takes a few minutes)"
  compose build
  if [ -n "$(env_value ANTHROPIC_API_KEY)" ] || claude_signed_in; then
    ok "Claude Code is signed in."
  else
    login
  fi
  start_bot

  printf '\n%s%sAll set!%s\n' "$BOLD" "$GREEN" "$RESET"
  note "Open https://t.me/${BOT_USERNAME:-your_bot} and send your bot a task."
  note "Claude works in this folder: $(workspace_path)"
  note ""
  note "  ./setup.sh logs     see what the bot is doing"
  note "  ./setup.sh update   get the newest agented-lite and Claude Code"
  note "  ./setup.sh login    sign Claude Code in again"
  note "  ./setup.sh stop     stop the bot (start: ./setup.sh start)"
}

update() {
  step "Getting the newest agented-lite"
  if [ -d .git ] && command -v git >/dev/null 2>&1; then
    git pull --ff-only || warn "git could not update this folder (local changes?). Keeping this version."
  else
    curl -fsSL "https://codeload.github.com/$REPO/tar.gz/refs/heads/main" |
      tar -xz --strip-components=1 ||
      warn "Could not download the new version. Keeping this one."
  fi
  # the new script does the rest
  exec bash ./setup.sh rebuild
}

rebuild() {
  need_docker
  step "Building with the newest Claude Code"
  compose build --pull --build-arg "CLAUDE_CODE_REFRESH=$(date +%s)"
  start_bot
}

uninstall() {
  need_docker
  confirm "Remove the bot, Claude Code's sign-in and its conversations? Your workspace folder and .env stay." n ||
    exit 0
  compose down --volumes --rmi local
  ok "Removed. Your files are still in $(workspace_path). Delete this folder to remove the rest."
}

usage() { sed -n '2,10p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

main() {
  case "${1:-}" in
    '') setup ;;
    login)
      [ -f .env ] || die "Run ./setup.sh first."
      need_docker
      login
      ;;
    update) update ;;
    rebuild) rebuild ;;
    logs)
      need_docker
      compose logs -f --tail 100 bot
      ;;
    stop)
      need_docker
      compose stop
      ok "Stopped."
      ;;
    start)
      need_docker
      start_bot
      ;;
    uninstall) uninstall ;;
    help | -h | --help) usage ;;
    *)
      usage
      exit 1
      ;;
  esac
}

# The tests load the functions only.
if [ -n "${AGENTED_LITE_SOURCE_ONLY:-}" ]; then return 0; fi

# on one line, so an update that rewrites this file cannot change what runs next
main "$@"; exit $?
