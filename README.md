<p align="center">
  <img src="docs/banner.png" alt="agented-lite: Claude Code, in your Telegram" width="100%">
</p>

<p align="center">
  <a href="https://github.com/its-samzane/agented-lite/actions/workflows/ci.yml"><img src="https://github.com/its-samzane/agented-lite/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-8b5cf6" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/runs%20on-Linux%20%C2%B7%20macOS%20%C2%B7%20Windows-0ea5e9" alt="Runs on Linux, macOS and Windows">
</p>

<p align="center">
  <b>English</b> · <a href="README.fa.md">فارسی</a>
</p>

**agented-lite** is a small Telegram bot that runs [Claude Code](https://docs.anthropic.com/en/docs/claude-code) on your own computer. Send it a task from your phone, and Claude Code does it in a folder on your computer: it reads and writes files, runs commands, and answers you in the chat.

- **Your computer, your account.** It runs the official Claude Code CLI, signed in with your own Claude plan or API key. Nothing goes through anyone else's server.
- **Live answers.** You see the answer as it is written, what Claude is doing at each step, and a stop button.
- **Files both ways.** Send files and photos to Claude; get back the files it makes.
- **One script to set it up.** It installs Docker if needed, asks you a few questions and starts the bot. It runs on Linux, macOS and Windows.
- **Small and readable.** About 2,000 lines of TypeScript, no database. English and Persian.

<p align="center">
  <img src="docs/chats.png" alt="The bot while it works, and when it is done" width="88%">
</p>

## Quick start

You need a Telegram account, and a Claude plan (Pro, Max, Team or Enterprise) or an Anthropic API key.

**1. Make a bot.** In Telegram, open [@BotFather](https://t.me/BotFather) and send `/newbot`. Give it a name and a username that ends in `bot`. BotFather answers with a **token**; keep it for the next step.

**2. Run the setup.** On Linux or macOS, in a terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/its-samzane/agented-lite/main/install.sh | bash
```

On Windows, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/its-samzane/agented-lite/main/install.ps1 | iex
```

This puts agented-lite in an `agented-lite` folder in your home folder and starts the setup, which:

1. checks Docker, and offers to install it if it is missing;
2. asks for your bot's token;
3. asks you to send `/start` to your bot, so it learns your Telegram ID: the bot answers only you;
4. builds the bot and signs Claude Code in: open the link it shows, sign in, and paste the code back;
5. starts the bot, which says hello to you in Telegram.

**3. Talk to your bot.** Send it a task, like _"Make a small website about cats in a folder called cats"_.

<details>
<summary>Prefer git?</summary>

```bash
git clone https://github.com/its-samzane/agented-lite.git
cd agented-lite
./setup.sh
```

On Windows, run `powershell -ExecutionPolicy Bypass -File .\setup.ps1` in the folder instead of `./setup.sh`.

</details>

## Using the bot

Every message goes to Claude Code. A chat is one ongoing conversation: Claude remembers what you said before, until you start a new one with `/new`. If you send a message while Claude is busy, it waits its turn.

| Command   | What it does                                                               |
| --------- | -------------------------------------------------------------------------- |
| `/new`    | Start a new conversation                                                   |
| `/stop`   | Stop the current task (the stop button under a live answer does too)       |
| `/status` | Claude Code's version, its sign-in, and the model of this chat             |
| `/model`  | Show or change the model: `/model opus`, `/model sonnet`, `/model default` |
| `/files`  | How files work                                                             |
| `/help`   | The list of commands                                                       |

Claude Code's own commands, like `/compact`, are passed to it.

### Files

Claude works in the **workspace** folder: `agented-lite/workspace` on your computer. You can put your own projects there, and you can see everything Claude makes.

- **To Claude:** send a document, photo, video or audio file. It is saved in `workspace/inbox/` and attached to your next message. Write the task in the file's caption to do it in one step. Telegram gives bots files up to 20 MB.
- **From Claude:** ask for a file, and Claude puts it in `workspace/outbox/`. The bot sends it to you after the answer and moves it to `outbox/sent/`. Telegram takes files up to 50 MB from bots.

## Managing it

Run these in the `agented-lite` folder. On Windows, use `.\setup.ps1` instead of `./setup.sh`.

| Command                | What it does                                            |
| ---------------------- | ------------------------------------------------------- |
| `./setup.sh logs`      | Show what the bot is doing                              |
| `./setup.sh login`     | Sign Claude Code in again                               |
| `./setup.sh update`    | Get the newest agented-lite and Claude Code             |
| `./setup.sh stop`      | Stop the bot                                            |
| `./setup.sh start`     | Start it again                                          |
| `./setup.sh`           | Run the whole setup again, e.g. for another bot or user |
| `./setup.sh uninstall` | Remove the bot, Claude Code's sign-in and conversations |

The bot starts again by itself when your computer restarts, as long as Docker starts too. Docker Desktop on macOS and Windows has a setting for that.

### Settings

The setup writes your settings to `.env` in the `agented-lite` folder. To change one, edit the file and run `docker compose up -d`.

| Setting                  | Default           | What it is                                                  |
| ------------------------ | ----------------- | ----------------------------------------------------------- |
| `TELEGRAM_BOT_TOKEN`     |                   | Your bot's token, from @BotFather                           |
| `TELEGRAM_ALLOWED_USERS` |                   | Telegram user IDs that may use the bot, separated by commas |
| `BOT_LANGUAGE`           | `en`              | Language of the bot's messages: `en` or `fa`                |
| `WORKSPACE_FOLDER`       | `./workspace`     | The folder on your computer that Claude works in            |
| `CLAUDE_MODEL`           | Claude Code's own | Model for chats that did not choose one with `/model`       |
| `TURN_TIMEOUT_MINUTES`   | `60`              | The longest time one task may take                          |
| `ANTHROPIC_API_KEY`      |                   | Pay per use with an API key, instead of a Claude plan       |
| `LOG_LEVEL`              | `info`            | `debug`, `info`, `warn` or `error`                          |

## How it works

```mermaid
flowchart LR
  you["📱 You, in Telegram"] <-->|Telegram Bot API| bot
  subgraph pc["🐳 Docker, on your computer"]
    bot["agented-lite"] -->|"claude -p, one run per message"| cc["Claude Code CLI"]
    cc <--> ws[("workspace/")]
  end
  cc <-->|"your Claude account"| anthropic["Anthropic"]
```

For each message, the bot runs the official `claude` CLI in print mode and continues the chat's session with `--resume`. It reads the CLI's `stream-json` output and shows it as a live Telegram draft, then sends the final answer as a rich message, with the list of actions and the time the task took. The bot keeps only a small JSON file: the session and model of each chat. The conversations themselves stay in Claude Code's own folder, in a Docker volume.

## Security

- **Only you.** The bot answers only the Telegram users in `TELEGRAM_ALLOWED_USERS`. Messages from everyone else, and from groups, are ignored.
- **Claude acts without asking.** Nobody is at a terminal to answer permission prompts, so Claude Code runs with them turned off. Inside the container it can run any command, and it can read and change everything in the workspace folder and use the internet. It cannot see the rest of your computer. Keep in the workspace only what you are fine with Claude changing.
- **Your accounts stay with you.** Claude Code's sign-in is kept in a Docker volume on your computer. The bot talks only to Telegram, and Claude Code talks to Anthropic. agented-lite sends nothing anywhere else.
- **The token is a key.** Anyone with your bot's token can read what is sent to the bot. It lives in `.env`, which only your user can read, and Claude Code does not get it. If it leaks, send `/revoke` to @BotFather and run `./setup.sh` again.

## Questions

<details>
<summary><b>Does my computer have to stay on?</b></summary>

Yes. The bot runs on your computer, so it answers only while the computer is on and awake. To reach it at any time, run it on an always-on machine, like a home server or a small cloud server. The setup is the same on a Linux server.

</details>

<details>
<summary><b>Can other people use my bot?</b></summary>

Yes: add their Telegram user IDs to `TELEGRAM_ALLOWED_USERS` in `.env`, separated by commas, and run `docker compose up -d`. Each person has their own conversation, but they all share one workspace folder and your Claude account. When someone who is not allowed writes to the bot, the log shows their ID.

</details>

<details>
<summary><b>The bot does not answer.</b></summary>

Look at `./setup.sh logs`:

- _"ignored a user who is not in TELEGRAM_ALLOWED_USERS"_: put the ID from the log in `TELEGRAM_ALLOWED_USERS`, then run `docker compose up -d`.
- _"Another program is taking this bot's messages"_: the same token is used somewhere else. Stop the other program, or make a new bot.
- _"Telegram does not accept the bot token"_: the token was revoked or mistyped. Run `./setup.sh` again.

</details>

<details>
<summary><b>The bot says Claude Code is not signed in, or reached its limit.</b></summary>

Run `./setup.sh login` to sign in again. A usage limit belongs to your Claude plan: wait until it resets, or use an API key.

</details>

<details>
<summary><b>The sign-in link does not work.</b></summary>

A long link can break across lines in a narrow terminal. Make the window wider and run `./setup.sh login` again.

</details>

<details>
<summary><b>Docker does not start on Windows.</b></summary>

Docker Desktop uses WSL 2. Open Docker Desktop once and follow its steps; Windows may need a restart. Then run the setup again.

</details>

<details>
<summary><b>Can Claude install more tools?</b></summary>

Yes. It can use `sudo apt-get install` inside the container, but what it installs is lost when the container is made again, for example after an update. To keep a tool, add it to the `apt-get install` line in the `Dockerfile` and run `./setup.sh update`.

</details>

## Roadmap

- Codex and Gemini CLI, next to Claude Code. The code already has a small `Driver` interface for them.
- Voice messages.
- More than one conversation at a time, in Telegram topics.

Ideas and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Agented

agented-lite is the small, open-source sibling of **[Agented](https://agented.ir)**. Agented gives you the same kind of agent without running anything yourself: an always-on server of your own with Claude Code, Codex and Gemini CLI, in Telegram or Bale, with voice messages and a web dashboard.

## License

[MIT](LICENSE)
