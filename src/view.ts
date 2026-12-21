import { GrammyError, InputFile, type Api } from 'grammy';
import type { TurnEvent } from './claude.js';
import type { Logger } from './log.js';
import {
  escapeHtml,
  htmlToText,
  isRtl,
  markdownToRichHtml,
  RICH_MESSAGE_LIMIT,
  splitMarkdown,
  toolIcon,
  truncate,
} from './render.js';
import type { Texts } from './texts.js';

export interface ViewOptions {
  api: Api;
  chatId: number;
  /** The user's message; the first message of the answer replies to it */
  replyTo?: number | undefined;
  texts: Texts;
  /** Direction of messages that have no text of their own, from the bot's language */
  rtl: boolean;
  log: Logger;
  /** How often the draft is updated */
  draftIntervalMs?: number;
  /** A draft fades after about 30 seconds, so it is sent again before that */
  keepAliveMs?: number;
}

interface ToolEntry {
  id: string;
  tool: string;
  summary: string;
  ok?: boolean;
}

type Finished = Extract<TurnEvent, { type: 'finished' }>;

/** With more messages than this, the answer is sent as an answer.md file */
export const MAX_ANSWER_MESSAGES = 3;

/**
 * Nothing is added to the text in progress after this size. The full answer from the CLI
 * replaces it anyway; endless text only comes from a broken run.
 */
export const MAX_PARTIAL_CHARS = 1_000_000;

/** The most actions listed under the answer (a rich message has at most 500 blocks) */
const MAX_TOOL_LINES = 60;

/** Error details shown under a failed answer */
const MAX_ERROR_DETAILS = 1500;

/**
 * One answer in the chat:
 * - while Claude works, a draft with the text so far, what it is doing now and a stop button;
 * - every complete message Claude writes in the middle of the work is sent on its own, silently;
 * - the final message is the last answer, with the list of actions and the time it took.
 * Telegram calls run one after another, in the order of the events.
 */
export class TurnView {
  /** Id of the draft; Telegram's stop button comes back with it */
  readonly draftId = 1 + Math.floor(Math.random() * 2_000_000_000);
  private partial = '';
  private held: string | undefined;
  private readonly tools: ToolEntry[] = [];
  private current: ToolEntry | undefined;
  private thinking = false;
  private stopping: string | undefined;
  private done = false;
  private replied = false;
  /** The Bot API server has no drafts (404), so "typing…" is shown instead */
  private draftsBroken = false;
  private liveTimer: NodeJS.Timeout | undefined;
  private keepAliveTimer: NodeJS.Timeout | undefined;
  private lastLiveAt = 0;
  private chain: Promise<void> = Promise.resolve();

  constructor(private readonly opts: ViewOptions) {
    this.scheduleLive();
  }

  /** The answer will not be shown, e.g. the message runs again; the draft just fades. */
  cancel(): void {
    this.done = true;
    clearTimeout(this.liveTimer);
    clearTimeout(this.keepAliveTimer);
  }

  /** Stop was asked for: the draft says so until the CLI ends, then `note` is the last word. */
  markStopping(note: string): void {
    this.stopping = note;
    this.scheduleLive();
  }

  /** Takes the CLI's events in order. The promise ends when the chat shows this event. */
  event(event: TurnEvent): Promise<void> {
    if (this.done) return this.chain;
    switch (event.type) {
      case 'textDelta':
        if (this.partial.length < MAX_PARTIAL_CHARS) this.partial += event.text;
        this.thinking = false;
        break;
      case 'text':
        this.flushHeld();
        this.held = event.text;
        this.partial = '';
        this.thinking = false;
        break;
      case 'thinking':
        this.thinking = true;
        break;
      case 'toolCall': {
        this.flushHeld();
        const entry: ToolEntry = { id: event.id, tool: event.tool, summary: event.summary };
        this.tools.push(entry);
        this.current = entry;
        break;
      }
      case 'toolResult': {
        const entry = this.tools.find((t) => t.id === event.id);
        if (entry) entry.ok = event.ok;
        if (this.current === entry) this.current = undefined;
        break;
      }
      case 'finished':
        return this.finish(event);
      default:
        break;
    }
    this.scheduleLive();
    return this.chain;
  }

  // ---------- the draft ----------

  private scheduleLive(): void {
    if (this.done || this.liveTimer) return;
    const interval = this.opts.draftIntervalMs ?? 1000;
    const delay = Math.max(0, this.lastLiveAt + interval - Date.now());
    this.liveTimer = setTimeout(() => this.runLive(), delay);
  }

  private runLive(): void {
    this.liveTimer = undefined;
    if (this.done) return;
    this.lastLiveAt = Date.now();
    clearTimeout(this.keepAliveTimer);
    // "typing…" lasts 5 seconds, a draft about 30
    const keepAlive = this.draftsBroken ? 4500 : (this.opts.keepAliveMs ?? 20_000);
    this.keepAliveTimer = setTimeout(() => this.scheduleLive(), keepAlive);
    void this.serial(async () => {
      if (this.done) return;
      try {
        await this.renderLive();
      } catch (error) {
        if (error instanceof GrammyError && error.error_code === 404) this.draftsBroken = true;
        this.opts.log.debug('could not update the draft', { error: String(error) });
      }
    });
  }

  private async renderLive(): Promise<void> {
    const { api, chatId } = this.opts;
    if (this.draftsBroken) {
      await api.sendChatAction(chatId, 'typing');
      return;
    }
    const text = [this.held, this.partial].filter(Boolean).join('\n\n');
    await api.raw.sendRichMessageDraft({
      chat_id: chatId,
      draft_id: this.draftId,
      rich_message: {
        html: this.draftHtml(text),
        is_rtl: text.trim() ? isRtl(text) : this.opts.rtl,
      },
      can_stop: true,
    });
  }

  private draftHtml(text: string): string {
    const parts: string[] = [];
    // only the end of the text; the draft is just a preview
    if (text.trim()) parts.push(markdownToRichHtml(splitMarkdown(text, 3500).at(-1) ?? ''));
    const status = this.status(Boolean(text.trim()));
    if (status) parts.push(`<tg-thinking>${escapeHtml(truncate(status, 200))}</tg-thinking>`);
    return parts.join('\n');
  }

  /** What Claude is doing now, under the text */
  private status(hasText: boolean): string | undefined {
    if (this.stopping) return this.opts.texts.stopping;
    if (this.current) return `${toolIcon(this.current.tool)} ${this.current.summary}`;
    if (!hasText || this.thinking) return this.opts.texts.thinking;
    return undefined;
  }

  // ---------- messages ----------

  /** Runs after every Telegram call that is already waiting */
  private serial(work: () => Promise<void>): Promise<void> {
    const next = this.chain.then(work);
    this.chain = next.catch(() => undefined);
    return this.chain;
  }

  /** A complete message from the middle of the work */
  private flushHeld(): void {
    const text = this.held;
    this.held = undefined;
    if (!text?.trim()) return;
    void this.serial(async () => {
      try {
        await this.sendAnswer(text, '', true);
      } catch (error) {
        this.opts.log.warn('could not send a message', { error: String(error) });
      }
    });
  }

  private finish(finished: Finished): Promise<void> {
    this.done = true;
    clearTimeout(this.liveTimer);
    clearTimeout(this.keepAliveTimer);
    const { texts } = this.opts;
    const answer = this.held ?? this.partial;
    /** HTML blocks under the answer */
    const notes: string[] = [];
    if (finished.outcome === 'failed') {
      const code = finished.error?.code ?? 'internal';
      notes.push(`<p>${texts.error(code)}</p>`);
      // the user runs this bot for themselves, so Claude Code's own words help
      if ((code === 'crashed' || code === 'internal') && finished.error?.message) {
        const details = escapeHtml(truncate(finished.error.message, MAX_ERROR_DETAILS));
        notes.push(
          `<details><summary>${texts.errorDetails}</summary><pre>${details}</pre></details>`,
        );
      }
    } else if (finished.outcome === 'interrupted') {
      notes.push(`<p>${this.stopping ?? texts.interrupted}</p>`);
    } else if (!answer.trim()) {
      notes.push(`<p>${texts.emptyAnswer}</p>`);
    }
    const tail = [
      ...notes,
      this.toolsHtml(),
      `<footer>${texts.finishedIn(finished.durationMs)}</footer>`,
    ]
      .filter(Boolean)
      .join('\n');
    return this.serial(async () => {
      try {
        await this.sendAnswer(answer, tail, false);
      } catch (error) {
        this.opts.log.error('could not send the answer', { error: String(error) });
      }
    });
  }

  private toolsHtml(): string {
    if (this.tools.length === 0) return '';
    const shown = this.tools.slice(-MAX_TOOL_LINES);
    const items = shown.map((t) => {
      const icon = t.ok === false ? '❌' : toolIcon(t.tool);
      return `<li>${icon} <code>${escapeHtml(truncate(t.summary || t.tool, 300))}</code></li>`;
    });
    if (shown.length < this.tools.length) items.unshift('<li>…</li>');
    return `<details><summary>${this.opts.texts.toolsDone(this.tools.length)}</summary><ul>${items.join('')}</ul></details>`;
  }

  /** Markdown in one or more rich messages; `tail` (HTML) goes at the end of the last one. */
  private async sendAnswer(markdown: string, tail: string, silent: boolean): Promise<void> {
    let chunks = markdown.trim() ? splitMarkdown(markdown, RICH_MESSAGE_LIMIT) : [];
    if (chunks.length > MAX_ANSWER_MESSAGES) {
      const replyTo = this.replyTo();
      await this.opts.api.sendDocument(
        this.opts.chatId,
        new InputFile(Buffer.from(markdown, 'utf8'), 'answer.md'),
        {
          caption: this.opts.texts.longAnswer,
          disable_notification: silent,
          ...(replyTo
            ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } }
            : {}),
        },
      );
      chunks = [];
    }
    if (chunks.length === 0 && tail) chunks = [''];
    for (const [index, chunk] of chunks.entries()) {
      const last = index === chunks.length - 1;
      const html = [chunk ? markdownToRichHtml(chunk) : '', last ? tail : '']
        .filter(Boolean)
        .join('\n');
      await this.sendRich(html, chunk ? isRtl(chunk) : this.opts.rtl, silent);
    }
  }

  private async sendRich(html: string, rtl: boolean, silent: boolean): Promise<void> {
    const { api, chatId, log } = this.opts;
    const replyTo = this.replyTo();
    const common = {
      chat_id: chatId,
      disable_notification: silent,
      ...(replyTo
        ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } }
        : {}),
    };
    try {
      await api.raw.sendRichMessage({ ...common, rich_message: { html, is_rtl: rtl } });
    } catch (error) {
      if (!(error instanceof GrammyError) || error.error_code !== 400) throw error;
      // Telegram refused the HTML: the same text, without formatting
      log.warn('rich message refused; sending plain text', { error: error.description });
      for (const part of splitMarkdown(htmlToText(html), 4000)) {
        await api.raw.sendMessage({ ...common, text: part });
      }
    }
  }

  /** Only the first message of the answer replies to the user's message. */
  private replyTo(): number | undefined {
    if (this.replied || !this.opts.replyTo) return undefined;
    this.replied = true;
    return this.opts.replyTo;
  }
}
