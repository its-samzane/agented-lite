import { homedir } from 'node:os';
import { join } from 'node:path';
import type { LogLevel } from './log.js';

export type Language = 'en' | 'fa';

export interface Config {
  /** Token from @BotFather */
  botToken: string;
  /** Telegram user IDs that may talk to the bot. Everyone else is ignored. */
  allowedUsers: number[];
  /** Language of the bot's own messages */
  language: Language;
  /** Folder where Claude Code works; inbox/ and outbox/ live inside it */
  workspace: string;
  /** Where the bot keeps its small state (session of each chat) */
  stateFile: string;
  /** The Claude Code executable */
  claudeBinary: string;
  /** Model for new conversations, e.g. "opus" or "sonnet"; empty means Claude Code's default */
  model: string | undefined;
  /** Bot API server; change only for a local Bot API server */
  telegramApiRoot: string;
  /** Longest time one answer may take */
  turnTimeoutMs: number;
  logLevel: LogLevel;
}

export class ConfigError extends Error {}

const TOKEN = /^\d{5,}:[\w-]{30,}$/;

/** Reads the configuration from the environment (the .env file in Docker). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const problems: string[] = [];

  const botToken = (env.TELEGRAM_BOT_TOKEN ?? '').trim();
  if (!botToken) problems.push('TELEGRAM_BOT_TOKEN is missing. Get one from @BotFather.');
  else if (!TOKEN.test(botToken))
    problems.push('TELEGRAM_BOT_TOKEN does not look like a bot token (123456789:AA...).');

  const allowedUsers = (env.TELEGRAM_ALLOWED_USERS ?? '')
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  if (allowedUsers.length === 0)
    problems.push('TELEGRAM_ALLOWED_USERS is missing. Put your Telegram user ID there.');
  else if (allowedUsers.some((id) => !Number.isSafeInteger(id) || id <= 0))
    problems.push('TELEGRAM_ALLOWED_USERS must be numeric user IDs, separated by commas.');

  const language = (env.BOT_LANGUAGE ?? 'en').trim().toLowerCase();
  if (language !== 'en' && language !== 'fa') problems.push('BOT_LANGUAGE must be "en" or "fa".');

  const timeoutMinutes = Number(env.TURN_TIMEOUT_MINUTES ?? 60);
  if (!Number.isFinite(timeoutMinutes) || timeoutMinutes <= 0)
    problems.push('TURN_TIMEOUT_MINUTES must be a positive number.');

  const logLevel = (env.LOG_LEVEL ?? 'info').trim().toLowerCase();
  if (!LOG_LEVELS.includes(logLevel))
    problems.push(`LOG_LEVEL must be one of: ${LOG_LEVELS.join(', ')}.`);

  if (problems.length > 0) throw new ConfigError(problems.join('\n'));

  const home = homedir();
  return {
    botToken,
    allowedUsers,
    language: language as Language,
    workspace: env.WORKSPACE_DIR?.trim() || join(home, 'workspace'),
    stateFile: env.STATE_FILE?.trim() || join(home, '.agented-lite', 'state.json'),
    claudeBinary: env.CLAUDE_BINARY?.trim() || 'claude',
    model: env.CLAUDE_MODEL?.trim() || undefined,
    telegramApiRoot: env.TELEGRAM_API_ROOT?.trim() || 'https://api.telegram.org',
    turnTimeoutMs: timeoutMinutes * 60_000,
    logLevel: logLevel as LogLevel,
  };
}

const LOG_LEVELS: string[] = ['debug', 'info', 'warn', 'error'];

/**
 * The environment of Claude Code. It runs whatever Claude decides, and its output reaches the
 * chat, so the bot's own settings stay out of it.
 */
export function cliEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith('TELEGRAM_')) out[key] = value;
  }
  return out;
}
