import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../src/bot.js';
import type { Config } from '../src/config.js';
import { Folders } from '../src/files.js';
import { silentLogger } from '../src/log.js';
import { Store } from '../src/store.js';
import { textsFor } from '../src/texts.js';
import { FakeDriver } from './fake-driver.js';
import { FakeTelegram } from './fake-telegram.js';

const TOKEN = `123456789:${'A'.repeat(35)}`;
const owner = { id: 111, first_name: 'Owner' };
const stranger = { id: 222, first_name: 'Stranger' };
const en = textsFor('en');
const fa = textsFor('fa');

let dir: string;
let telegram: FakeTelegram;
let driver: FakeDriver;
let store: Store;
let app: App | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'agented-lite-bot-'));
  telegram = await new FakeTelegram(TOKEN).start();
  driver = new FakeDriver();
});

afterEach(async () => {
  await app?.stop();
  app = undefined;
  await telegram.close();
  await rm(dir, { recursive: true, force: true });
});

async function startApp(overrides: Partial<Config> = {}): Promise<void> {
  const config: Config = {
    botToken: TOKEN,
    allowedUsers: [owner.id],
    language: 'en',
    workspace: join(dir, 'workspace'),
    stateFile: join(dir, 'state.json'),
    claudeBinary: 'claude',
    model: undefined,
    telegramApiRoot: telegram.url,
    turnTimeoutMs: 60_000,
    logLevel: 'error',
    ...overrides,
  };
  const folders = new Folders(config.workspace);
  await folders.create();
  store = new Store(config.stateFile);
  await store.load();
  app = new App({
    config,
    driver,
    store,
    folders,
    log: silentLogger,
    throttle: false,
    draftIntervalMs: 20,
    keepAliveMs: 200,
    albumWaitMs: 100,
    shutdownWaitMs: 2000,
  });
  await app.start();
}

const html = (params: Record<string, unknown>) =>
  String((params.rich_message as { html: string }).html);
const richHtml = () => telegram.callsOf('sendRichMessage').map(html);
const waitRich = (text: string) =>
  telegram.waitFor('sendRichMessage', (p) => html(p).includes(text));
const waitText = (text: string) =>
  telegram.waitFor('sendMessage', (p) => String(p.text).includes(text));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitUntil(check: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await sleep(5);
  }
}

describe('answers', () => {
  it('answers a message with a rich message that replies to it', async () => {
    await startApp();
    const id = telegram.text(owner, 'hello');
    const sent = await waitRich('echo: hello');
    expect(sent).toMatchObject({
      chat_id: owner.id,
      reply_parameters: { message_id: id },
      disable_notification: false,
      rich_message: { is_rtl: false },
    });
    expect(html(sent)).toContain('<footer>⏱ 1 s</footer>');
    const { request } = driver.turns[0]!;
    expect(request).toMatchObject({ prompt: 'hello', sessionId: undefined, model: undefined });
    expect(request.instructions).toContain(join(dir, 'workspace', 'outbox'));
  });

  it('shows a draft with a stop button while Claude works', async () => {
    driver.manual = true;
    await startApp();
    telegram.text(owner, 'work');
    const turn = await driver.turn(1);
    turn.started();
    turn.emit({ type: 'textDelta', text: 'Working on' });
    const draft = await telegram.waitFor('sendRichMessageDraft', (p) =>
      html(p).includes('Working on'),
    );
    expect(draft).toMatchObject({ chat_id: owner.id, can_stop: true });
    turn.emit({ type: 'toolCall', id: 't1', tool: 'Bash', summary: 'npm test' });
    await telegram.waitFor('sendRichMessageDraft', (p) =>
      html(p).includes('<tg-thinking>⚙️ npm test</tg-thinking>'),
    );

    telegram.stop(owner.id, draft.draft_id as number);
    await waitUntil(() => turn.interrupted);
    const final = await waitRich(en.interrupted);
    expect(html(final)).toContain('Working on');
    expect(html(final)).toContain('<code>npm test</code>');
  });

  it('sends messages from the middle of the work silently, and sums up the actions', async () => {
    driver.manual = true;
    await startApp();
    const id = telegram.text(owner, 'fix it');
    const turn = await driver.turn(1);
    turn.started();
    turn.emit({ type: 'text', text: 'First I will look.' });
    turn.emit({ type: 'toolCall', id: 't1', tool: 'Read', summary: 'src/a.ts' });
    turn.emit({ type: 'toolResult', id: 't1', ok: true });
    turn.emit({ type: 'toolCall', id: 't2', tool: 'Bash', summary: 'npm test' });
    turn.emit({ type: 'toolResult', id: 't2', ok: false });
    turn.emit({ type: 'text', text: 'Done.' });
    turn.finish();

    const first = await waitRich('First I will look.');
    expect(first).toMatchObject({
      disable_notification: true,
      reply_parameters: { message_id: id },
    });
    const last = await waitRich('Done.');
    expect(last.disable_notification).toBe(false);
    expect(last.reply_parameters).toBeUndefined();
    expect(html(last)).toContain('<details><summary>🛠 2 actions</summary>');
    expect(html(last)).toContain(
      '<li>📖 <code>src/a.ts</code></li><li>❌ <code>npm test</code></li>',
    );
  });

  it('sends a long answer as answer.md', async () => {
    driver.manual = true;
    await startApp();
    telegram.text(owner, 'write a book');
    const turn = await driver.turn(1);
    const chapter = 'word '.repeat(5800).trim();
    turn.emit({ type: 'text', text: Array.from({ length: 4 }, () => chapter).join('\n\n') });
    turn.finish();
    const doc = await telegram.waitFor('sendDocument');
    expect(doc).toMatchObject({ caption: en.longAnswer, document: { name: 'answer.md' } });
    const final = await waitRich('<footer>');
    expect(html(final)).not.toContain('word word');
  });

  it('falls back to plain text when Telegram refuses the HTML', async () => {
    telegram.failures.set('sendRichMessage', {
      code: 400,
      description: "Bad Request: can't parse",
    });
    await startApp();
    telegram.text(owner, 'hi');
    const sent = await waitText('echo: hi');
    expect(String(sent.text)).not.toContain('<p>');
  });

  it('shows "typing" when the Bot API server has no drafts', async () => {
    telegram.failures.set('sendRichMessageDraft', { code: 404, description: 'Not Found' });
    driver.manual = true;
    await startApp();
    telegram.text(owner, 'x');
    const turn = await driver.turn(1);
    turn.started();
    await telegram.waitFor('sendChatAction', (p) => p.action === 'typing');
    turn.finish();
    await waitRich(en.emptyAnswer);
  });

  it("explains errors, with the CLI's own words when they help", async () => {
    driver.manual = true;
    await startApp();
    telegram.text(owner, 'a');
    (await driver.turn(1)).finish('failed', { code: 'signed_out', message: 'Not logged in' });
    const signedOut = await waitRich('./setup.sh login');
    expect(html(signedOut)).not.toContain('Not logged in');

    telegram.text(owner, 'b');
    (await driver.turn(2)).finish('failed', { code: 'crashed', message: 'segfault <here>' });
    const crashed = await waitRich(en.error('crashed'));
    expect(html(crashed)).toContain(
      `<details><summary>${en.errorDetails}</summary><pre>segfault &lt;here&gt;</pre></details>`,
    );
  });

  it('writes right to left in Persian', async () => {
    driver.manual = true;
    await startApp({ language: 'fa' });
    telegram.text(owner, 'سلام');
    (await driver.turn(1)).finish();
    const sent = await waitRich(fa.emptyAnswer);
    expect(sent.rich_message).toMatchObject({ is_rtl: true });
  });
});

describe('the conversation', () => {
  it('continues the same Claude Code session, and /new starts another', async () => {
    await startApp();
    telegram.text(owner, 'one');
    await waitRich('echo: one');
    telegram.text(owner, 'two');
    await waitRich('echo: two');
    expect(driver.turns[1]!.request.sessionId).toBe('session-1');

    telegram.text(owner, '/new');
    await waitText(en.newSession);
    telegram.text(owner, 'three');
    await waitRich('echo: three');
    expect(driver.turns[2]!.request.sessionId).toBeUndefined();

    await waitUntil(() => store.chat(owner.id).sessionId === 'session-2');
    const saved = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8')) as {
      chats: Record<string, { sessionId?: string }>;
    };
    expect(saved.chats[String(owner.id)]?.sessionId).toBe('session-2');
  });

  it('does not bring the old session back when /new comes during an answer', async () => {
    driver.manual = true;
    await startApp();
    telegram.text(owner, 'long');
    const turn = await driver.turn(1);
    turn.started();
    telegram.text(owner, '/new');
    await waitText(en.newSession);
    turn.finish();
    await waitRich(en.emptyAnswer);
    telegram.text(owner, 'next');
    expect((await driver.turn(2)).request.sessionId).toBeUndefined();
  });

  it('queues messages that arrive during an answer', async () => {
    driver.manual = true;
    await startApp();
    telegram.text(owner, 'first');
    const first = await driver.turn(1);
    const second = telegram.text(owner, 'second');
    await telegram.waitFor(
      'sendMessage',
      (p) =>
        p.text === en.queued &&
        (p.reply_parameters as { message_id: number } | undefined)?.message_id === second,
    );
    expect(driver.turns).toHaveLength(1);
    first.started();
    first.finish();
    expect((await driver.turn(2)).request.prompt).toBe('second');
  });

  it('/stop stops the answer and drops the queue', async () => {
    driver.manual = true;
    await startApp();
    telegram.text(owner, 'first');
    (await driver.turn(1)).started();
    telegram.text(owner, 'second');
    await waitText(en.queued);
    telegram.text(owner, '/stop');
    await waitText(en.stopping);
    await waitRich(en.interrupted);
    await sleep(100);
    expect(driver.turns).toHaveLength(1);
    telegram.text(owner, '/stop');
    await waitText(en.nothingToStop);
  });

  it('runs the message again in a new session when the old one is gone', async () => {
    driver.manual = true;
    await startApp();
    await store.update(owner.id, { sessionId: 'lost' });
    telegram.text(owner, 'hello again');
    const first = await driver.turn(1);
    expect(first.request.sessionId).toBe('lost');
    first.finish('failed', { code: 'session_not_found', message: 'No conversation found' });
    const second = await driver.turn(2);
    expect(second.request).toMatchObject({ prompt: 'hello again', sessionId: undefined });
    second.started();
    second.emit({ type: 'text', text: 'Hi!' });
    second.finish();
    await waitRich('Hi!');
    expect(richHtml().some((h) => h.includes(en.error('session_not_found')))).toBe(false);
    await waitUntil(() => store.chat(owner.id).sessionId === 'session-1');
  });

  it('/model sets the model of the chat', async () => {
    await startApp({ model: 'sonnet' });
    telegram.text(owner, '/model');
    await waitText('<code>sonnet</code>');
    telegram.text(owner, '/model opus');
    await waitText(en.modelSet('opus'));
    telegram.text(owner, 'a');
    await waitRich('echo: a');
    expect(driver.turns[0]!.request.model).toBe('opus');
    telegram.text(owner, '/model default');
    await waitText(en.modelCleared);
    telegram.text(owner, 'b');
    await waitRich('echo: b');
    expect(driver.turns[1]!.request.model).toBe('sonnet');
    telegram.text(owner, '/model rm -rf');
    await waitText(en.modelInvalid);
  });

  it('/status tells the version and the sign-in state', async () => {
    await startApp();
    telegram.text(owner, '/status');
    const sent = await waitText('2.1.353');
    expect(String(sent.text)).toContain('Signed in (claude.ai)');
  });

  it("passes Claude Code's own commands to it, without files", async () => {
    await startApp();
    telegram.addFile('f1', 'documents/a.txt', Buffer.from('x'));
    telegram.message(owner, {
      document: { file_id: 'f1', file_unique_id: 'u1', file_name: 'a.txt', file_size: 1 },
    });
    await waitText('inbox/a.txt');
    telegram.text(owner, '/compact');
    await waitRich('echo: /compact');
    telegram.text(owner, 'go on');
    await waitRich('echo: go on');
    expect(driver.turns.map((t) => t.request.prompt)).toEqual([
      '/compact',
      'go on\n\nAttached files:\n- inbox/a.txt',
    ]);
  });
});

describe('who may talk', () => {
  it('ignores people who are not allowed, and group chats', async () => {
    await startApp();
    telegram.text(stranger, 'hello');
    telegram.message(owner, { text: 'in a group' }, { id: -100, type: 'group', title: 'g' });
    telegram.text(owner, 'ping');
    await waitRich('echo: ping');
    expect(driver.turns.map((t) => t.request.prompt)).toEqual(['ping']);
    expect(telegram.calls.filter((c) => c.params.chat_id === stranger.id)).toEqual([]);
    expect(telegram.calls.filter((c) => c.params.chat_id === -100)).toEqual([]);
  });

  it('welcomes each user once, after setup', async () => {
    await startApp();
    await telegram.waitFor('sendMessage', (p) => p.chat_id === owner.id && p.text === en.welcome);
    await app!.stop();
    telegram.calls.length = 0;
    await startApp();
    await sleep(100);
    expect(telegram.callsOf('sendMessage')).toEqual([]);
  });
});

describe('files', () => {
  it('saves files in inbox/ and attaches them to the next message', async () => {
    await startApp();
    telegram.addFile('f1', 'documents/file_1.txt', Buffer.from('hello file'));
    telegram.message(owner, {
      document: { file_id: 'f1', file_unique_id: 'u1', file_name: 'notes.txt', file_size: 10 },
    });
    await waitText(en.fileReceived(['inbox/notes.txt']));
    expect(await readFile(join(dir, 'workspace', 'inbox', 'notes.txt'), 'utf8')).toBe('hello file');

    // the same name again gets a new one
    telegram.addFile('f2', 'documents/file_2.txt', Buffer.from('second'));
    telegram.message(owner, {
      document: { file_id: 'f2', file_unique_id: 'u2', file_name: 'notes.txt', file_size: 6 },
    });
    await waitText(en.fileReceived(['inbox/notes-2.txt']));

    telegram.text(owner, 'summarize them');
    await waitRich('echo: summarize them');
    expect(driver.turns[0]!.request.prompt).toBe(
      'summarize them\n\nAttached files:\n- inbox/notes.txt\n- inbox/notes-2.txt',
    );
  });

  it('takes an album with its caption as one message', async () => {
    await startApp();
    telegram.addFile('p1', 'photos/1.jpg', Buffer.from('a'));
    telegram.addFile('p2', 'photos/2.jpg', Buffer.from('b'));
    const photo = (id: string) => [
      { file_id: `${id}-small`, file_unique_id: `${id}s`, width: 1, height: 1, file_size: 1 },
      { file_id: id, file_unique_id: id, width: 2, height: 2, file_size: 1 },
    ];
    const first = telegram.message(owner, {
      photo: photo('p1'),
      media_group_id: 'g1',
      caption: 'compare these',
    });
    const second = telegram.message(owner, { photo: photo('p2'), media_group_id: 'g1' });
    await waitRich('echo: compare these');
    expect(driver.turns).toHaveLength(1);
    expect(driver.turns[0]!.request.prompt).toBe(
      `compare these\n\nAttached files:\n- inbox/photo-${first}.jpg\n- inbox/photo-${second}.jpg`,
    );
  });

  it('refuses files over 20 MB without downloading them', async () => {
    await startApp();
    telegram.message(owner, {
      document: {
        file_id: 'big',
        file_unique_id: 'big',
        file_name: 'big.zip',
        file_size: 21 * 1024 * 1024,
      },
    });
    await waitText(en.fileTooLarge('20 MB'));
    expect(telegram.callsOf('getFile')).toEqual([]);
  });

  it('says so when a file cannot be downloaded', async () => {
    await startApp();
    telegram.message(owner, {
      document: { file_id: 'missing', file_unique_id: 'm', file_name: 'm.txt', file_size: 1 },
    });
    await waitText(en.fileFailed);
  });

  it('does not take voice messages', async () => {
    await startApp();
    telegram.message(owner, { voice: { file_id: 'v', file_unique_id: 'v', duration: 1 } });
    await waitText(en.voiceNotSupported);
    expect(driver.turns).toEqual([]);
  });

  it('sends the files Claude puts in outbox/, after the answer', async () => {
    await startApp();
    driver.beforeAnswer = () => writeFile(join(dir, 'workspace', 'outbox', 'report.csv'), 'a,b');
    telegram.text(owner, 'make a report');
    const doc = await telegram.waitFor('sendDocument');
    expect(doc.document).toMatchObject({ name: 'report.csv' });
    expect(String((doc.document as { content: Buffer }).content)).toBe('a,b');
    const order = telegram.calls
      .map((c) => c.method)
      .filter((m) => m === 'sendRichMessage' || m === 'sendDocument');
    expect(order).toEqual(['sendRichMessage', 'sendDocument']);
    await waitUntil(() => existsSync(join(dir, 'workspace', 'outbox', 'sent', 'report.csv')));
  });

  it('moves files over 50 MB aside and says so', async () => {
    await startApp();
    driver.beforeAnswer = async () => {
      const big = join(dir, 'workspace', 'outbox', 'video.mp4');
      await writeFile(big, '');
      await truncate(big, 51 * 1024 * 1024);
    };
    telegram.text(owner, 'render it');
    await waitText(en.outboxTooLarge('video.mp4', '51 MB', '50 MB'));
    expect(existsSync(join(dir, 'workspace', 'outbox', 'too-large', 'video.mp4'))).toBe(true);
    expect(telegram.callsOf('sendDocument')).toEqual([]);
  });
});

describe('stopping the bot', () => {
  it('stops running answers and says why', async () => {
    driver.manual = true;
    await startApp();
    telegram.text(owner, 'long task');
    const turn = await driver.turn(1);
    turn.started();
    await app!.stop();
    expect(turn.interrupted).toBe(true);
    expect(richHtml().at(-1)).toContain(en.restarting);
  });
});
