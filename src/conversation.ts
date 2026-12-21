import type { Api } from 'grammy';
import type { Driver, Turn, TurnEvent, TurnRequest } from './claude.js';
import type { Language } from './config.js';
import { type Folders, promptWithFiles, SEND_LIMIT, sendOutbox } from './files.js';
import type { Logger } from './log.js';
import type { Store } from './store.js';
import { size, type Texts } from './texts.js';
import { TurnView } from './view.js';

export interface ConversationDeps {
  api: Api;
  chatId: number;
  driver: Driver;
  store: Store;
  folders: Folders;
  texts: Texts;
  language: Language;
  log: Logger;
  /** Model when the chat has not chosen one with /model */
  defaultModel: string | undefined;
  draftIntervalMs?: number;
  keepAliveMs?: number;
}

type Finished = Extract<TurnEvent, { type: 'finished' }>;

interface Running {
  view: TurnView;
  turn?: Turn;
  stopped: boolean;
  /** Resolves when the answer and the files in outbox/ are delivered */
  done: Promise<void>;
}

/**
 * The private chat with one user. One answer runs at a time; messages that arrive meanwhile
 * wait in a queue. Files are attached to the next message, unless that message is a Claude
 * Code command like /compact; then they wait for the one after it.
 */
export class Conversation {
  private running: Running | undefined;
  private readonly queue: { prompt: string; messageId: number }[] = [];
  private readonly attachments: string[] = [];
  /** Changes with /new, so an answer that is still running does not bring its session back */
  private epoch = 0;

  constructor(private readonly deps: ConversationDeps) {}

  /** Draft of the running answer, for Telegram's stop button */
  get draftId(): number | undefined {
    return this.running?.view.draftId;
  }

  get busy(): boolean {
    return this.running !== undefined;
  }

  /** Resolves when nothing is running any more */
  get idle(): Promise<void> {
    return this.running?.done ?? Promise.resolve();
  }

  attach(path: string): void {
    this.attachments.push(path);
  }

  async submit(prompt: string, messageId: number): Promise<void> {
    if (this.running) {
      this.queue.push({ prompt, messageId });
      await this.reply(this.deps.texts.queued, messageId);
      return;
    }
    this.start(prompt, messageId);
  }

  /** Stops the running answer and drops the queue. `note` is shown under the answer. */
  stop(note = this.deps.texts.interrupted): boolean {
    const { running } = this;
    if (!running) return false;
    this.queue.length = 0;
    running.stopped = true;
    running.view.markStopping(note);
    running.turn?.interrupt();
    return true;
  }

  /** The next message starts a new Claude Code session; a running answer is left alone. */
  async newSession(): Promise<void> {
    this.epoch++;
    await this.deps.store.update(this.deps.chatId, { sessionId: undefined });
  }

  private start(prompt: string, messageId: number, files?: string[]): void {
    const { api, chatId, driver, store, texts, language, log, folders } = this.deps;
    const chat = store.chat(chatId);
    const epoch = this.epoch;
    // the list of files would become part of a command's arguments
    const attached = files ?? (isCommand(prompt) ? [] : this.attachments.splice(0));
    const view = new TurnView({
      api,
      chatId,
      replyTo: messageId,
      texts,
      rtl: language === 'fa',
      log,
      ...(this.deps.draftIntervalMs ? { draftIntervalMs: this.deps.draftIntervalMs } : {}),
      ...(this.deps.keepAliveMs ? { keepAliveMs: this.deps.keepAliveMs } : {}),
    });
    const request: TurnRequest = {
      prompt: promptWithFiles(prompt, attached),
      sessionId: chat.sessionId,
      model: chat.model ?? this.deps.defaultModel,
      instructions: instructions(folders),
    };

    const running: Running = { view, stopped: false, done: Promise.resolve() };
    this.running = running;

    let finished: Finished | undefined;
    let shown: Promise<void> = Promise.resolve();
    let retry = false;
    const turn = driver.start(request, (event) => {
      if (event.type === 'started' && event.sessionId)
        void this.saveSession(epoch, event.sessionId);
      if (event.type === 'finished') {
        finished = event;
        // The session is gone (e.g. Claude Code's data was reset): the same message, in a new one
        if (
          event.error?.code === 'session_not_found' &&
          request.sessionId &&
          !running.stopped &&
          epoch === this.epoch
        ) {
          retry = true;
          view.cancel();
          return;
        }
      }
      shown = view.event(event);
    });

    running.turn = turn;
    running.done = turn.done
      .then(() => shown)
      .then(async () => {
        if (retry) {
          log.warn('the chat session was not found; starting a new one');
          await store.update(chatId, { sessionId: undefined });
          return;
        }
        if (finished && epoch === this.epoch && finished.sessionId) {
          await store.update(chatId, { sessionId: finished.sessionId });
        }
        await this.deliverFiles();
      })
      .catch((error: unknown) => log.error('could not finish an answer', { error: String(error) }));

    void running.done.then(() => {
      if (this.running !== running) return;
      this.running = undefined;
      if (retry) {
        this.start(prompt, messageId, attached);
        return;
      }
      const next = this.queue.shift();
      if (next) this.start(next.prompt, next.messageId);
    });
  }

  private async saveSession(epoch: number, sessionId: string): Promise<void> {
    if (epoch !== this.epoch) return;
    await this.deps.store.update(this.deps.chatId, { sessionId });
  }

  /** Files Claude put in outbox/ during the answer */
  private async deliverFiles(): Promise<void> {
    const { api, chatId, folders, texts, language, log } = this.deps;
    const result = await sendOutbox(api, chatId, folders, log);
    for (const file of result.tooLarge) {
      await this.reply(
        texts.outboxTooLarge(file.name, size(file.size, language), size(SEND_LIMIT, language)),
      );
    }
  }

  private async reply(html: string, messageId?: number): Promise<void> {
    await this.deps.api.sendMessage(this.deps.chatId, html, {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...(messageId
        ? { reply_parameters: { message_id: messageId, allow_sending_without_reply: true } }
        : {}),
    });
  }
}

/** A message that is a command of Claude Code itself, like /compact */
export function isCommand(prompt: string): boolean {
  return prompt.trimStart().startsWith('/');
}

/** Added to Claude Code's system prompt on every run: where the user is, and where files go */
export function instructions(folders: Folders): string {
  return [
    'The user talks to you from a Telegram chat, usually on a phone. Keep replies short and easy',
    'to read there, and reply in the language the user writes in.',
    `Files the user sends are saved in ${folders.inbox}/; their paths are listed at the end of`,
    'the message.',
    `To send files to the user, save them in ${folders.outbox}/. Each file there is sent to the`,
    'chat when your reply ends (Telegram takes files up to 50 MB), then moved to',
    `${folders.sent}/.`,
  ].join(' ');
}
