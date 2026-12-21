import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ClaudeDriver,
  Parser,
  type TurnEvent,
  type TurnRequest,
  toolSummary,
} from '../src/claude.js';

const here = fileURLToPath(new URL('.', import.meta.url));
const fakeClaude = join(here, 'fake-claude.mjs');
const fixture = (name: string) => join(here, 'fixtures', name);

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'agented-lite-claude-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function driver(mode: string, fixtureName = 'text.jsonl', options: { timeoutMs?: number } = {}) {
  return new ClaudeDriver({
    binary: fakeClaude,
    workdir: dir,
    timeoutMs: options.timeoutMs ?? 10_000,
    interruptGraceMs: 300,
    env: {
      ...process.env,
      FAKE_CLAUDE_MODE: mode,
      FAKE_CLAUDE_FIXTURE: fixture(fixtureName),
      FAKE_CLAUDE_RECORD: join(dir, 'record'),
    },
  });
}

async function run(d: ClaudeDriver, request: TurnRequest = { prompt: 'hi' }) {
  const events: TurnEvent[] = [];
  const turn = d.start(request, (event) => events.push(event));
  await turn.done;
  return { events, turn };
}

const finishedOf = (events: TurnEvent[]) => {
  const last = events.at(-1);
  if (last?.type !== 'finished') throw new Error(`last event is ${last?.type}`);
  return last;
};

describe('ClaudeDriver', () => {
  it('runs the official CLI in print mode, with the prompt on stdin', async () => {
    const d = driver('');
    await run(d, {
      prompt: '--not-a-flag',
      sessionId: 'abc',
      model: 'opus',
      instructions: 'Reply briefly.',
    });
    const args = JSON.parse(await readFile(join(dir, 'record.args'), 'utf8')) as string[];
    expect(args).toEqual([
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--permission-mode',
      'bypassPermissions',
      '--resume',
      'abc',
      '--model',
      'opus',
      '--append-system-prompt',
      'Reply briefly.',
    ]);
    expect(await readFile(join(dir, 'record.stdin'), 'utf8')).toBe('--not-a-flag');
  });

  it('turns stream-json into events', async () => {
    const { events } = await run(driver(''));
    expect(events.map((e) => e.type)).toEqual([
      'started',
      'textDelta',
      'textDelta',
      'text',
      'finished',
    ]);
    expect(events[0]).toEqual({
      type: 'started',
      sessionId: '5d1c7f0e-1111-4c2b-9a77-1e1a2b3c4d5e',
      model: 'claude-sonnet-5',
    });
    expect(events[3]).toEqual({ type: 'text', text: 'Hello! How can I help?' });
    expect(finishedOf(events)).toMatchObject({
      outcome: 'success',
      sessionId: '5d1c7f0e-1111-4c2b-9a77-1e1a2b3c4d5e',
    });
    expect(finishedOf(events).error).toBeUndefined();
  });

  it('reports tools and leaves subagent chatter out', async () => {
    const { events } = await run(driver('', 'tool-use.jsonl'));
    const tools = events.filter((e) => e.type === 'toolCall' || e.type === 'toolResult');
    expect(tools).toEqual([
      { type: 'toolCall', id: 'toolu_01', tool: 'Bash', summary: 'npm test' },
      { type: 'toolResult', id: 'toolu_01', ok: false },
      {
        type: 'toolCall',
        id: 'toolu_02',
        tool: 'Edit',
        summary: '/home/agent/workspace/app/src/auth.ts',
      },
      { type: 'toolResult', id: 'toolu_02', ok: true },
      { type: 'toolCall', id: 'toolu_03', tool: 'Task', summary: 'Review the fix' },
      { type: 'toolResult', id: 'toolu_03', ok: true },
    ]);
    expect(events.some((e) => e.type === 'thinking')).toBe(true);
    const texts = events.filter((e) => e.type === 'text').map((e) => e.text);
    expect(texts).toEqual([
      'First I will run the tests.',
      'All tests pass now. The token expiry used the wrong unit.',
    ]);
  });

  it.each([
    ['rate-limit.jsonl', 'rate_limited'],
    ['signed-out.jsonl', 'signed_out'],
    ['max-turns.jsonl', 'internal'],
  ])('explains %s as %s', async (name, code) => {
    const { events } = await run(driver('', name));
    expect(finishedOf(events)).toMatchObject({ outcome: 'failed', error: { code } });
    // the synthetic error message is not an answer
    expect(events.filter((e) => e.type === 'text').map((e) => e.text)).not.toContain(
      'Not logged in · Please run /login',
    );
  });

  it('knows a session that does not exist', async () => {
    const { events } = await run(driver('no-session'), { prompt: 'hi', sessionId: 'gone' });
    expect(finishedOf(events)).toMatchObject({
      outcome: 'failed',
      error: { code: 'session_not_found' },
      sessionId: 'gone',
    });
  });

  it('reports a crash with what the CLI said', async () => {
    const { events } = await run(driver('crash'));
    expect(finishedOf(events)).toMatchObject({
      outcome: 'failed',
      error: { code: 'crashed', message: 'boom' },
    });
  });

  it('reports a CLI that is not installed', async () => {
    const d = new ClaudeDriver({ binary: join(dir, 'missing'), workdir: dir, timeoutMs: 1000 });
    const { events } = await run(d);
    expect(finishedOf(events)).toMatchObject({
      outcome: 'failed',
      error: { code: 'not_installed' },
    });
    expect(await d.status()).toEqual({
      installed: false,
      version: '',
      signedIn: undefined,
      authMethod: '',
    });
  });

  it('stops the CLI on interrupt', async () => {
    const d = driver('hang');
    const events: TurnEvent[] = [];
    const turn = d.start({ prompt: 'hi' }, (event) => events.push(event));
    await waitUntil(() => events.some((e) => e.type === 'started'));
    turn.interrupt();
    await turn.done;
    expect(finishedOf(events)).toMatchObject({
      outcome: 'interrupted',
      sessionId: '5d1c7f0e-1111-4c2b-9a77-1e1a2b3c4d5e',
    });
  });

  it('terminates a CLI that ignores the interrupt', async () => {
    const d = driver('stubborn');
    const events: TurnEvent[] = [];
    const turn = d.start({ prompt: 'hi' }, (event) => events.push(event));
    await waitUntil(() => events.some((e) => e.type === 'started'));
    const startedAt = Date.now();
    turn.interrupt();
    await turn.done;
    expect(finishedOf(events).outcome).toBe('interrupted');
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(250);
  });

  it('stops an answer that takes too long', async () => {
    const { events } = await run(driver('hang', 'text.jsonl', { timeoutMs: 300 }));
    expect(finishedOf(events)).toMatchObject({ outcome: 'failed', error: { code: 'timeout' } });
  });

  it('reads the version and the sign-in state', async () => {
    expect(await driver('').status()).toEqual({
      installed: true,
      version: '2.1.353',
      signedIn: true,
      authMethod: 'claude.ai',
    });
    expect(await driver('signed-out').status()).toMatchObject({
      installed: true,
      signedIn: false,
      authMethod: '',
    });
  });
});

describe('Parser', () => {
  it('ignores lines that are not JSON', () => {
    const parser = new Parser();
    expect(parser.line('Warning: something')).toEqual([]);
    expect(parser.line('null')).toEqual([]);
    expect(parser.line('')).toEqual([]);
  });

  it('treats 401 and 529 from the API as sign-in and limit errors', () => {
    const parser = new Parser();
    parser.line(
      JSON.stringify({ type: 'result', subtype: 'success', is_error: true, api_error_status: 401 }),
    );
    expect(parser.outcome.error?.code).toBe('signed_out');
    parser.line(
      JSON.stringify({ type: 'result', subtype: 'success', is_error: true, api_error_status: 529 }),
    );
    expect(parser.outcome.error?.code).toBe('rate_limited');
  });
});

describe('toolSummary', () => {
  it('says what a tool call does in one short line', () => {
    expect(toolSummary('Bash', { command: 'npm test\nnpm run lint' })).toBe('npm test …');
    expect(toolSummary('Read', { file_path: '/a/b.ts' })).toBe('/a/b.ts');
    expect(toolSummary('WebSearch', { query: 'grammy drafts' })).toBe('grammy drafts');
    expect(toolSummary('mcp__x__y', { path: '/tmp' })).toBe('/tmp');
    expect(toolSummary('TodoWrite', {})).toBe('TodoWrite');
    expect([...toolSummary('Bash', { command: 'x'.repeat(500) })]).toHaveLength(121);
  });
});

async function waitUntil(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
