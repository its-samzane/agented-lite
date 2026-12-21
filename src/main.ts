import { GrammyError } from 'grammy';
import { App } from './bot.js';
import { ClaudeDriver } from './claude.js';
import { cliEnv, type Config, ConfigError, loadConfig } from './config.js';
import { Folders } from './files.js';
import { createLogger, type Logger } from './log.js';
import { Store } from './store.js';

async function main(): Promise<void> {
  let config: Config;
  try {
    config = loadConfig();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(
      `agented-lite cannot start. Fix these settings in your .env file:\n${error.message}`,
    );
    process.exit(78); // EX_CONFIG
  }
  const log = createLogger(config.logLevel);

  const folders = new Folders(config.workspace);
  await folders.create();
  const store = new Store(config.stateFile);
  await store.load();
  const driver = new ClaudeDriver({
    binary: config.claudeBinary,
    workdir: config.workspace,
    timeoutMs: config.turnTimeoutMs,
    env: cliEnv(),
  });
  await checkClaude(driver, log);

  const app = new App({ config, driver, store, folders, log });
  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info('stopping', { signal });
    void app.stop().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  try {
    await app.start();
    log.info('bot started', { username: `@${app.bot.botInfo.username}` });
    await app.done;
  } catch (error) {
    log.error(explain(error));
    process.exit(1);
  }
}

async function checkClaude(driver: ClaudeDriver, log: Logger): Promise<void> {
  const status = await driver.status();
  if (!status.installed) {
    log.error('Claude Code was not found. Rebuild the image with the setup script.');
  } else if (status.signedIn === false) {
    log.warn(
      'Claude Code is not signed in. Run "./setup.sh login" (Windows: ".\\setup.ps1 login").',
      { version: status.version },
    );
  } else {
    log.info('Claude Code is ready', {
      version: status.version,
      ...(status.authMethod ? { signIn: status.authMethod } : {}),
    });
  }
}

/** What to do about an error that stops the bot */
function explain(error: unknown): string {
  if (error instanceof GrammyError && error.error_code === 401) {
    return 'Telegram does not accept the bot token. Check TELEGRAM_BOT_TOKEN in .env, or run the setup again.';
  }
  if (error instanceof GrammyError && error.error_code === 409) {
    return "Another program is taking this bot's messages. A bot token works in one place at a time; stop the other one.";
  }
  return `the bot stopped: ${String(error)}`;
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
