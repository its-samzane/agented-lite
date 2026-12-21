import type {
  CliStatus,
  Driver,
  Outcome,
  Turn,
  TurnError,
  TurnEvent,
  TurnRequest,
} from '../src/claude.js';

/** One answer of the fake CLI; the test decides what happens in it. */
export class FakeTurn {
  interrupted = false;
  readonly done: Promise<void>;
  private resolve!: () => void;
  private ended = false;

  constructor(
    readonly request: TurnRequest,
    private readonly onEvent: (event: TurnEvent) => void,
    readonly sessionId: string,
  ) {
    this.done = new Promise((resolve) => (this.resolve = resolve));
  }

  emit(event: TurnEvent): void {
    if (!this.ended) this.onEvent(event);
  }

  started(): void {
    this.emit({ type: 'started', sessionId: this.sessionId, model: 'claude-sonnet-5' });
  }

  finish(outcome: Outcome = 'success', error?: TurnError): void {
    if (this.ended) return;
    this.onEvent({ type: 'finished', outcome, error, sessionId: this.sessionId, durationMs: 1200 });
    this.ended = true;
    this.resolve();
  }
}

/**
 * A Driver whose answers the test writes. By default every prompt is answered at once with
 * "echo: <prompt>"; with `manual`, the test drives each turn itself.
 */
export class FakeDriver implements Driver {
  readonly name = 'Fake CLI';
  readonly turns: FakeTurn[] = [];
  manual = false;
  /** Called at the start of each turn, before the answer */
  beforeAnswer: ((turn: FakeTurn) => Promise<void> | void) | undefined;
  status_: CliStatus = {
    installed: true,
    version: '2.1.353',
    signedIn: true,
    authMethod: 'claude.ai',
  };
  private sessions = 0;

  start(request: TurnRequest, onEvent: (event: TurnEvent) => void): Turn {
    const sessionId = request.sessionId ?? `session-${++this.sessions}`;
    const turn = new FakeTurn(request, onEvent, sessionId);
    this.turns.push(turn);
    if (!this.manual) {
      void (async () => {
        await Promise.resolve();
        turn.started();
        await this.beforeAnswer?.(turn);
        turn.emit({ type: 'text', text: `echo: ${request.prompt}` });
        turn.finish();
      })();
    }
    return {
      interrupt: () => {
        turn.interrupted = true;
        setTimeout(() => turn.finish('interrupted'), 5);
      },
      done: turn.done,
    };
  }

  status(): Promise<CliStatus> {
    return Promise.resolve(this.status_);
  }

  /** The n-th turn (from 1), once it has started */
  async turn(n: number, timeoutMs = 4000): Promise<FakeTurn> {
    const deadline = Date.now() + timeoutMs;
    while (this.turns.length < n) {
      if (Date.now() > deadline) throw new Error(`turn ${n} did not start`);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return this.turns[n - 1]!;
  }
}
