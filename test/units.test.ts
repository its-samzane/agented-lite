import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cliEnv, ConfigError, loadConfig } from '../src/config.js';
import { Folders, promptWithFiles } from '../src/files.js';
import { createLogger } from '../src/log.js';
import { Store } from '../src/store.js';
import { size, textsFor } from '../src/texts.js';

const TOKEN = `123456789:${'A'.repeat(35)}`;

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'agented-lite-units-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('loadConfig', () => {
  it('reads the .env settings', () => {
    const config = loadConfig({
      TELEGRAM_BOT_TOKEN: ` ${TOKEN} `,
      TELEGRAM_ALLOWED_USERS: '111, 222 333',
      BOT_LANGUAGE: 'FA',
      CLAUDE_MODEL: 'opus',
      TURN_TIMEOUT_MINUTES: '5',
    });
    expect(config).toMatchObject({
      botToken: TOKEN,
      allowedUsers: [111, 222, 333],
      language: 'fa',
      model: 'opus',
      turnTimeoutMs: 300_000,
      claudeBinary: 'claude',
      telegramApiRoot: 'https://api.telegram.org',
      logLevel: 'info',
    });
  });

  it('lists every problem at once', () => {
    const read = () =>
      loadConfig({
        TELEGRAM_BOT_TOKEN: 'not-a-token',
        TELEGRAM_ALLOWED_USERS: '@me',
        BOT_LANGUAGE: 'de',
        TURN_TIMEOUT_MINUTES: '0',
      });
    expect(read).toThrow(ConfigError);
    expect(read).toThrow(
      /TELEGRAM_BOT_TOKEN[\s\S]*TELEGRAM_ALLOWED_USERS[\s\S]*BOT_LANGUAGE[\s\S]*TURN_TIMEOUT/,
    );
    expect(() => loadConfig({})).toThrow(
      /TELEGRAM_BOT_TOKEN is missing[\s\S]*TELEGRAM_ALLOWED_USERS is missing/,
    );
  });

  it('keeps the Telegram settings away from Claude Code', () => {
    const env = cliEnv({
      TELEGRAM_BOT_TOKEN: TOKEN,
      TELEGRAM_ALLOWED_USERS: '1',
      HOME: '/home/agent',
    });
    expect(env).toEqual({ HOME: '/home/agent' });
  });
});

describe('Store', () => {
  it('keeps chats and greetings across restarts', async () => {
    const file = join(dir, 'state', 'state.json');
    const store = new Store(file);
    await store.load();
    await store.update(1, { sessionId: 's1', model: 'opus' });
    await store.update(1, { model: undefined });
    await store.markGreeted(7);

    const again = new Store(file);
    await again.load();
    expect(again.chat(1)).toEqual({ sessionId: 's1' });
    expect(again.chat(2)).toEqual({});
    expect(again.greeted(7)).toBe(true);
    expect(again.greeted(8)).toBe(false);
  });

  it('writes one change after another', async () => {
    const file = join(dir, 'state.json');
    const store = new Store(file);
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => store.update(i, { sessionId: `s${i}` })),
    );
    const saved = JSON.parse(await readFile(file, 'utf8')) as { chats: Record<string, unknown> };
    expect(Object.keys(saved.chats)).toHaveLength(20);
  });

  it('refuses a state file it cannot read, rather than starting over', async () => {
    const file = join(dir, 'state.json');
    await writeFile(file, '{ broken');
    await expect(new Store(file).load()).rejects.toThrow();
  });
});

describe('files', () => {
  it('finds a free, safe name in inbox/', async () => {
    const folders = new Folders(dir);
    await folders.create();
    expect(await folders.reserveInboxName('report.pdf')).toBe('report.pdf');
    expect(await folders.reserveInboxName('report.pdf')).toBe('report-2.pdf');
    expect(await folders.reserveInboxName('../../etc/passwd')).toBe('passwd');
    expect(await folders.reserveInboxName('..')).toBe('file');
    expect(await folders.reserveInboxName('a\u0000b')).toBe('a_b');
    await rm(folders.inbox, { recursive: true });
    expect(await folders.reserveInboxName('again.txt')).toBe('again.txt');
    const names = await Promise.all(
      Array.from({ length: 5 }, () => folders.reserveInboxName('x.txt')),
    );
    expect(new Set(names).size).toBe(5);
  });

  it('lists attached files under the prompt', () => {
    expect(promptWithFiles('hi', [])).toBe('hi');
    expect(promptWithFiles('look', ['inbox/a.png', 'inbox/b.png'])).toBe(
      'look\n\nAttached files:\n- inbox/a.png\n- inbox/b.png',
    );
  });
});

describe('texts', () => {
  it('has every text in both languages', () => {
    expect(Object.keys(textsFor('fa')).sort()).toEqual(Object.keys(textsFor('en')).sort());
  });

  it('writes sizes and durations for people', () => {
    expect(size(20 * 1024 * 1024, 'en')).toBe('20 MB');
    expect(size(20 * 1024 * 1024, 'fa')).toBe('۲۰ مگ');
    expect(size(1.5 * 1024 ** 3, 'en')).toBe('1.5 GB');
    expect(textsFor('en').finishedIn(125_000)).toBe('⏱ 2 min 5 s');
    expect(textsFor('fa').finishedIn(60_000)).toBe('⏱ ۱ دقیقه');
  });
});

describe('createLogger', () => {
  it('writes one line per event, from the chosen level up', () => {
    const lines: string[] = [];
    const log = createLogger('warn', (line) => lines.push(line));
    log.info('hidden');
    log.warn('shown', { userId: 1 });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z WARN  shown \{"userId":1\}$/);
  });
});
