# Contributing

Thank you for helping. agented-lite stays small on purpose: one bot, one conversation per
person, everything in Docker. Before a big change, please open an issue so we can talk about it
first.

## Working on the code

You need Node.js 24. Docker is only needed to try the image.

```bash
npm ci
npm test            # every test; no Telegram and no Claude account needed
npm run typecheck
npm run format      # Prettier
```

To run the bot without Docker, install and sign in to Claude Code first. Then:

```bash
cp .env.example .env    # put in a test bot's token and your Telegram ID
npm run build
WORKSPACE_DIR=/tmp/lite-workspace node --env-file=.env dist/main.js
```

Careful: outside Docker, Claude Code runs on your computer with permission prompts off.

## How the code is laid out

| File                    | What it does                                                |
| ----------------------- | ----------------------------------------------------------- |
| `src/main.ts`           | Start-up and shutdown                                       |
| `src/config.ts`         | Settings from the environment (`.env`)                      |
| `src/bot.ts`            | Telegram: who may talk, commands, messages and files        |
| `src/conversation.ts`   | One chat: the queue, the Claude Code session, stopping      |
| `src/view.ts`           | How an answer looks: the live draft and the final message   |
| `src/claude.ts`         | Runs the Claude Code CLI and reads its `stream-json` output |
| `src/render.ts`         | Markdown to the HTML of Telegram's rich messages            |
| `src/files.ts`          | `inbox/` and `outbox/`                                      |
| `src/store.ts`          | The small state file                                        |
| `src/texts.ts`          | Everything the bot says, in English and Persian             |
| `setup.sh`, `setup.ps1` | The setup, for Linux and macOS, and for Windows             |

## Adding another CLI

Every CLI is a `Driver` (see `src/claude.ts`): `start()` runs one answer and reports what
happens as `TurnEvent`s, and `status()` tells the version and the sign-in state. Codex and Gemini
CLI are the next ones planned. A new driver needs its own install line in the `Dockerfile`, a way
to choose it, and tests with recorded output like `test/fixtures/`.

## Tests

- `test/bot.test.ts` runs the whole bot against a fake Telegram server (`test/fake-telegram.ts`)
  and a CLI that the test drives (`test/fake-driver.ts`).
- `test/claude.test.ts` runs the real driver against `test/fake-claude.mjs`, which plays back
  recorded `stream-json` from `test/fixtures/`.
- `test/setup.test.sh` and `test/setup.test.ps1` check the helpers of the setup scripts. CI also
  runs them with the bash 3.2 of macOS and with Windows PowerShell 5.1.

## Style

- Prettier formats the code (`npm run format`); CI checks it.
- Messages and comments use plain English and short sentences.
- Every text the bot says lives in `src/texts.ts`, in both languages.
- `setup.ps1` must stay plain ASCII: Windows PowerShell 5.1 reads files without a byte order
  mark in the local code page.
