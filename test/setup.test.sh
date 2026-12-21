#!/usr/bin/env bash
# Tests for the parts of setup.sh that need neither Docker nor Telegram. They also run
# with the bash 3.2 of macOS.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$root/setup.sh" "$work/"
cd "$work"
# shellcheck source=/dev/null
AGENTED_LITE_SOURCE_ONLY=1 source ./setup.sh

failures=0
check() {
  if [ "$2" = "$3" ]; then
    printf 'ok    %s\n' "$1"
  else
    printf 'FAIL  %s: expected [%s], got [%s]\n' "$1" "$2" "$3"
    failures=$((failures + 1))
  fi
}

private='{"ok":true,"result":[{"update_id":815,"message":{"message_id":3,"from":{"id":111222333,"is_bot":false,"first_name":"سام","username":"some_user","language_code":"fa"},"chat":{"id":111222333,"first_name":"سام","username":"some_user","type":"private"},"date":1766300000,"text":"/start","entities":[{"offset":0,"length":6,"type":"bot_command"}]}}]}'
group='{"ok":true,"result":[{"update_id":816,"message":{"message_id":4,"from":{"id":111222333,"is_bot":false,"first_name":"A"},"chat":{"id":-1001234,"title":"G","type":"supergroup"},"date":1766300000,"text":"hi"}}]}'
check 'update id' 815 "$(printf '%s' "$private" | last_update_id)"
check 'user id from a private chat' 111222333 "$(printf '%s' "$private" | private_chat_id)"
check 'username' some_user "$(printf '%s' "$private" | first_username)"
check 'no user id from a group' '' "$(printf '%s' "$group" | private_chat_id)"
check 'nothing in an empty answer' '' "$(printf '%s' '{"ok":true,"result":[]}' | last_update_id)"

TOKEN="123456789:$(printf 'A%.0s' $(seq 1 35))"
# shellcheck disable=SC2034 # read by write_env
USER_ID=111222333
LANGUAGE=fa
write_env >/dev/null
check 'token in .env' "$TOKEN" "$(env_value TELEGRAM_BOT_TOKEN)"
check 'user in .env' 111222333 "$(env_value TELEGRAM_ALLOWED_USERS)"
check 'language in .env' fa "$(env_value BOT_LANGUAGE)"
check '.env is private' 600 "$(stat -c %a .env 2>/dev/null || stat -f %Lp .env)"
check 'a missing value' '' "$(env_value NOTHING)"
if [ "$(uname -s)" = Linux ] && [ "$(id -u)" != 0 ]; then
  check 'user id for the container' "$(id -u)" "$(env_value AGENT_UID)"
fi
check 'default workspace' ./workspace "$(workspace_path)"
printf 'WORKSPACE_FOLDER=~/projects\n' >>.env
check 'workspace under ~' "$HOME/projects" "$(workspace_path)"

[ "$failures" = 0 ]
