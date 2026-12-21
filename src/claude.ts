import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** What happens during one answer, in order. `finished` is always last. */
export type TurnEvent =
  | { type: 'started'; sessionId: string; model: string }
  | { type: 'textDelta'; text: string }
  | { type: 'text'; text: string }
  | { type: 'thinking' }
  | { type: 'toolCall'; id: string; tool: string; summary: string }
  | { type: 'toolResult'; id: string; ok: boolean }
  | {
      type: 'finished';
      outcome: Outcome;
      error?: TurnError | undefined;
      sessionId: string;
      durationMs: number;
    };

export type Outcome = 'success' | 'failed' | 'interrupted';

export type ErrorCode =
  | 'not_installed'
  | 'signed_out'
  | 'rate_limited'
  | 'session_not_found'
  | 'timeout'
  | 'crashed'
  | 'internal';

export interface TurnError {
  code: ErrorCode;
  message: string;
}

export interface TurnRequest {
  prompt: string;
  /** Continue this CLI session; empty starts a new one */
  sessionId?: string | undefined;
  model?: string | undefined;
  /** Added to the CLI's own system prompt for this run, e.g. where files go */
  instructions?: string | undefined;
}

export interface Turn {
  /** Ask the CLI to stop; `finished` follows with outcome "interrupted". */
  interrupt(): void;
  /** Resolves after `finished` was emitted. */
  done: Promise<void>;
}

export interface CliStatus {
  installed: boolean;
  version: string;
  /** undefined when the CLI could not tell */
  signedIn: boolean | undefined;
  authMethod: string;
}

/**
 * One AI command-line tool. Only Claude Code exists today; Codex and Gemini CLI can be added
 * later as other drivers with the same shape.
 */
export interface Driver {
  readonly name: string;
  start(request: TurnRequest, onEvent: (event: TurnEvent) => void): Turn;
  status(): Promise<CliStatus>;
}

export interface ClaudeOptions {
  binary: string;
  /** Claude Code keys its sessions by folder, so this must not change between turns. */
  workdir: string;
  timeoutMs: number;
  /** After SIGINT, how long the CLI gets before it is terminated */
  interruptGraceMs?: number;
  env?: NodeJS.ProcessEnv;
}

const STDERR_LIMIT = 64 * 1024;

/**
 * Drives the official Claude Code CLI, unmodified. Every answer is one `claude -p` run with
 * stream-json output that resumes the chat's session. Sign-in is Claude Code's own; this code
 * never reads credentials.
 */
export class ClaudeDriver implements Driver {
  readonly name = 'Claude Code';

  constructor(private readonly opts: ClaudeOptions) {}

  args(request: TurnRequest): string[] {
    const args = [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      // The container is the sandbox: Claude may act without asking.
      '--permission-mode',
      'bypassPermissions',
    ];
    if (request.sessionId) args.push('--resume', request.sessionId);
    if (request.model) args.push('--model', request.model);
    if (request.instructions) args.push('--append-system-prompt', request.instructions);
    return args;
  }

  start(request: TurnRequest, onEvent: (event: TurnEvent) => void): Turn {
    const startedAt = Date.now();
    const parser = new Parser();
    let interrupted = false;
    let timedOut = false;
    let finished = false;
    let stderr = '';
    const timers: NodeJS.Timeout[] = [];

    const emit = (event: TurnEvent) => {
      if (finished) return;
      if (event.type === 'finished') finished = true;
      try {
        onEvent(event);
      } catch {
        // a broken listener must not break the CLI process handling
      }
    };

    // The prompt goes to stdin, so a message that starts with "-" is never read as a flag.
    const child = spawn(this.opts.binary, this.args(request), {
      cwd: this.opts.workdir,
      env: this.opts.env ?? process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const stop = (signal: NodeJS.Signals) => {
      if (child.exitCode === null && child.signalCode === null) child.kill(signal);
    };
    const interrupt = () => {
      if (finished || interrupted) return;
      interrupted = true;
      stop('SIGINT');
      const grace = this.opts.interruptGraceMs ?? 10_000;
      timers.push(setTimeout(() => stop('SIGTERM'), grace));
      timers.push(setTimeout(() => stop('SIGKILL'), grace + 5_000));
    };
    timers.push(
      setTimeout(() => {
        timedOut = true;
        interrupt();
      }, this.opts.timeoutMs),
    );

    const done = new Promise<void>((resolve) => {
      const end = (event: Extract<TurnEvent, { type: 'finished' }>) => {
        for (const timer of timers) clearTimeout(timer);
        emit(event);
        resolve();
      };

      child.on('error', (error: NodeJS.ErrnoException) => {
        end({
          type: 'finished',
          outcome: 'failed',
          error: {
            code: error.code === 'ENOENT' ? 'not_installed' : 'crashed',
            message: error.message,
          },
          sessionId: parser.sessionId || request.sessionId || '',
          durationMs: Date.now() - startedAt,
        });
      });

      child.stdin.on('error', () => undefined); // the CLI may exit before reading everything
      child.stdin.end(request.prompt);

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        if (stderr.length < STDERR_LIMIT) stderr += chunk;
      });

      const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
      lines.on('line', (line) => {
        for (const event of parser.line(line)) emit(event);
      });

      child.on('close', () => {
        const sessionId = parser.sessionId || request.sessionId || '';
        const durationMs = Date.now() - startedAt;
        const outcome = parser.outcome;
        if (timedOut) {
          end({
            type: 'finished',
            outcome: 'failed',
            error: { code: 'timeout', message: 'the answer took too long' },
            sessionId,
            durationMs,
          });
        } else if (interrupted) {
          end({ type: 'finished', outcome: 'interrupted', sessionId, durationMs });
        } else if (outcome.sawResult) {
          end({
            type: 'finished',
            outcome: outcome.success ? 'success' : 'failed',
            error: outcome.success ? undefined : outcome.error,
            sessionId,
            durationMs,
          });
        } else {
          end({
            type: 'finished',
            outcome: 'failed',
            error: failureFromStderr(stderr),
            sessionId,
            durationMs,
          });
        }
      });
    });

    return { interrupt, done };
  }

  async status(): Promise<CliStatus> {
    const status: CliStatus = {
      installed: false,
      version: '',
      signedIn: undefined,
      authMethod: '',
    };
    const options = { cwd: this.opts.workdir, env: this.opts.env ?? process.env, timeout: 30_000 };
    try {
      const { stdout } = await run(this.opts.binary, ['--version'], options);
      status.installed = true;
      status.version = stdout.trim().split(/\s+/)[0] ?? '';
    } catch {
      return status;
    }
    // `claude auth status` prints JSON and exits non-zero when signed out.
    const out = await run(this.opts.binary, ['auth', 'status'], options).then(
      (result) => result.stdout,
      (error: { stdout?: string }) => error.stdout ?? '',
    );
    try {
      const auth = JSON.parse(out) as { loggedIn?: boolean; authMethod?: string };
      status.signedIn = Boolean(auth.loggedIn);
      if (auth.authMethod && auth.authMethod !== 'none') status.authMethod = auth.authMethod;
    } catch {
      // older CLIs print text; leave it unknown
    }
    return status;
  }
}

const NO_SESSION = /no conversation found|session .* not found/i;

function failureFromStderr(stderr: string): TurnError {
  const message = stderr.trim() || 'Claude Code exited without an answer';
  if (NO_SESSION.test(message)) return { code: 'session_not_found', message };
  return { code: 'crashed', message };
}

// ---------- stream-json ----------

interface Frame {
  type?: string;
  subtype?: string;
  session_id?: string;
  model?: string;
  parent_tool_use_id?: string | null;
  message?: { content?: unknown };
  event?: { type?: string; delta?: { type?: string; text?: string } };
  error?: string;
  is_error?: boolean;
  result?: string;
  api_error_status?: number | null;
  errors?: string[];
}

interface Block {
  type?: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  is_error?: boolean;
}

interface ParsedOutcome {
  sawResult: boolean;
  success: boolean;
  error?: TurnError;
}

/**
 * Turns Claude Code's stream-json lines into turn events. The frames follow the SDKMessage
 * union of the Claude Agent SDK. Lines that are not JSON are ignored.
 */
export class Parser {
  sessionId = '';
  outcome: ParsedOutcome = { sawResult: false, success: false };
  private started = false;
  private assistantError = '';

  line(line: string): TurnEvent[] {
    let frame: Frame;
    try {
      frame = JSON.parse(line) as Frame;
    } catch {
      return [];
    }
    if (typeof frame !== 'object' || frame === null) return [];
    if (frame.session_id) this.sessionId = frame.session_id;
    // Subagent frames stay out of the chat; their report arrives as the parent tool's result.
    if (frame.parent_tool_use_id) return [];

    switch (frame.type) {
      case 'system':
        if (frame.subtype === 'init' && !this.started) {
          this.started = true;
          return [{ type: 'started', sessionId: frame.session_id ?? '', model: frame.model ?? '' }];
        }
        return [];
      case 'stream_event': {
        const event = frame.event;
        if (
          event?.type === 'content_block_delta' &&
          event.delta?.type === 'text_delta' &&
          event.delta.text
        )
          return [{ type: 'textDelta', text: event.delta.text }];
        return [];
      }
      case 'assistant':
        return this.assistant(frame);
      case 'user':
        return blocks(frame).flatMap((block): TurnEvent[] =>
          block.type === 'tool_result' && block.tool_use_id
            ? [{ type: 'toolResult', id: block.tool_use_id, ok: !block.is_error }]
            : [],
        );
      case 'result':
        this.result(frame);
        return [];
      default:
        return [];
    }
  }

  private assistant(frame: Frame): TurnEvent[] {
    // A synthetic message carries an API or account error; the bot explains it from the code.
    if (frame.error) {
      this.assistantError = frame.error;
      return [];
    }
    const events: TurnEvent[] = [];
    for (const block of blocks(frame)) {
      if (block.type === 'text' && block.text?.trim()) {
        events.push({ type: 'text', text: block.text });
      } else if (block.type === 'thinking' && block.thinking?.trim()) {
        events.push({ type: 'thinking' });
      } else if (block.type === 'tool_use' && block.id && block.name) {
        events.push({
          type: 'toolCall',
          id: block.id,
          tool: block.name,
          summary: toolSummary(block.name, block.input),
        });
      }
    }
    return events;
  }

  private result(frame: Frame): void {
    if (frame.subtype === 'success' && !frame.is_error) {
      this.outcome = { sawResult: true, success: true };
      return;
    }
    const message =
      frame.result || (frame.errors ?? []).join('; ') || frame.subtype || 'unknown error';
    this.outcome = {
      sawResult: true,
      success: false,
      error: { code: this.classify(frame), message },
    };
  }

  private classify(frame: Frame): ErrorCode {
    switch (this.assistantError) {
      case 'authentication_failed':
      case 'oauth_org_not_allowed':
      case 'account_on_hold':
      case 'verification_required':
      case 'cloud_credential_error':
        return 'signed_out';
      case 'rate_limit':
      case 'overloaded':
      case 'billing_error':
        return 'rate_limited';
    }
    switch (frame.api_error_status) {
      case 401:
      case 403:
        return 'signed_out';
      case 429:
      case 529:
        return 'rate_limited';
    }
    return 'internal';
  }
}

function blocks(frame: Frame): Block[] {
  const content = frame.message?.content;
  return Array.isArray(content) ? (content as Block[]) : [];
}

const SUMMARY_LIMIT = 120;

/** One line that says what a tool call does, like "npm test" or a file path. */
export function toolSummary(tool: string, input: unknown): string {
  const fields = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const pick = (...keys: string[]) => {
    for (const key of keys) {
      const value = fields[key];
      if (typeof value === 'string' && value) return value;
    }
    return '';
  };
  let summary: string;
  switch (tool) {
    case 'Bash':
      summary = pick('command');
      break;
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      summary = pick('file_path', 'notebook_path');
      break;
    case 'Grep':
    case 'Glob':
      summary = pick('pattern');
      break;
    case 'WebFetch':
      summary = pick('url');
      break;
    case 'WebSearch':
      summary = pick('query');
      break;
    case 'Task':
    case 'Agent':
      summary = pick('description');
      break;
    default:
      summary = pick('command', 'file_path', 'pattern', 'query', 'url', 'path', 'description');
  }
  if (!summary) return tool;
  const first = summary.trim().split('\n')[0]!.trim();
  const line = summary.trim().includes('\n') ? `${first} …` : first;
  const chars = [...line];
  return chars.length > SUMMARY_LIMIT ? `${chars.slice(0, SUMMARY_LIMIT).join('')}…` : line;
}
