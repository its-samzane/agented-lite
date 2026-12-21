import { autoRetry } from '@grammyjs/auto-retry';
import { apiThrottler } from '@grammyjs/transformer-throttler';
import { Bot, type Context } from 'grammy';
import type { Message } from 'grammy/types';
import type { Driver } from './claude.js';
import type { Config } from './config.js';
import { Conversation } from './conversation.js';
import { type Folders, RECEIVE_LIMIT, saveIncoming } from './files.js';
import type { Logger } from './log.js';
import type { Store } from './store.js';
import { size, type Texts, textsFor } from './texts.js';

export interface AppOptions {
  config: Config;
  driver: Driver;
  store: Store;
  folders: Folders;
  log: Logger;
  /** Off in tests; Telegram's rate limits only matter on the real server */
  throttle?: boolean;
  draftIntervalMs?: number;
  keepAliveMs?: number;
  /** How long to wait for the rest of an album of photos or files */
  albumWaitMs?: number;
  /** Longest wait for running answers when the bot stops */
  shutdownWaitMs?: number;
}

/** A model name as Claude Code takes it: an alias like opus, or a full name */
const MODEL_NAME = /^[A-Za-z0-9][\w.:/[\]-]{0,99}$/;

/** Files the user sent together, as one album; the caption, if any, is the message. */
interface Album {
  chatId: number;
  files: Promise<string | undefined>[];
  caption?: string;
  messageId: number;
  timer?: NodeJS.Timeout;
}

/**
 * The Telegram bot: private chats with the users in TELEGRAM_ALLOWED_USERS, each one a
 * conversation with Claude Code. Everyone else is ignored without an answer.
 */
export class App {
  readonly bot: Bot;
  private readonly texts: Texts;
  private readonly allowed: Set<number>;
  /** Users who were ignored, so the log names each one once */
  private readonly ignored = new Set<number>();
  private readonly conversations = new Map<number, Conversation>();
  private readonly albums = new Map<string, Album>();
  private polling: Promise<void> | undefined;

  constructor(private readonly opts: AppOptions) {
    const { config } = opts;
    this.texts = textsFor(config.language);
    this.allowed = new Set(config.allowedUsers);
    this.bot = new Bot(config.botToken, { client: { apiRoot: config.telegramApiRoot } });
    this.bot.api.config.use(autoRetry({ maxRetryAttempts: 3, maxDelaySeconds: 60 }));
    if (opts.throttle !== false) this.bot.api.config.use(apiThrottler());
    this.setup();
  }

  /** Connects to Telegram and starts taking messages. */
  async start(): Promise<void> {
    await this.bot.init();
    await this.bot.api
      .setMyCommands(
        Object.entries(this.texts.commands).map(([command, description]) => ({
          command,
          description,
        })),
      )
      .catch((error: unknown) =>
        this.opts.log.warn('could not set the command menu', { error: String(error) }),
      );
    let started!: () => void;
    const ready = new Promise<void>((resolve) => (started = resolve));
    this.polling = this.bot.start({
      allowed_updates: ['message', 'stopped_message_generation'],
      onStart: () => started(),
    });
    // polling that fails before it starts (e.g. a revoked token) fails start() too
    await Promise.race([ready, this.polling]);
    void this.greet();
  }

  /** Resolves when polling ends; rejects when Telegram refuses it, e.g. for a revoked token. */
  get done(): Promise<void> {
    return this.polling ?? Promise.resolve();
  }

  /** Stops taking messages, stops the running answers and waits for their last words. */
  async stop(): Promise<void> {
    await this.bot.stop().catch(() => undefined);
    const busy = [...this.conversations.values()].filter((c) => c.busy);
    for (const conversation of busy) conversation.stop(this.texts.restarting);
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.all(busy.map((c) => c.idle)),
      new Promise((resolve) => (timer = setTimeout(resolve, this.opts.shutdownWaitMs ?? 25_000))),
    ]);
    clearTimeout(timer);
  }

  /** The welcome message, once, for every user; it tells them the setup worked. */
  private async greet(): Promise<void> {
    const { store, log } = this.opts;
    for (const userId of this.allowed) {
      if (store.greeted(userId)) continue;
      try {
        await this.send(userId, this.texts.welcome);
        await store.markGreeted(userId);
      } catch (error) {
        // the user has not opened the chat with the bot yet; /start works too
        log.warn('could not send the welcome message', { userId, error: String(error) });
      }
    }
  }

  private conversation(chatId: number): Conversation {
    let conversation = this.conversations.get(chatId);
    if (!conversation) {
      const { config, driver, store, folders, log, draftIntervalMs, keepAliveMs } = this.opts;
      conversation = new Conversation({
        api: this.bot.api,
        chatId,
        driver,
        store,
        folders,
        texts: this.texts,
        language: config.language,
        log,
        defaultModel: config.model,
        ...(draftIntervalMs ? { draftIntervalMs } : {}),
        ...(keepAliveMs ? { keepAliveMs } : {}),
      });
      this.conversations.set(chatId, conversation);
    }
    return conversation;
  }

  private setup(): void {
    const { bot, texts } = this;
    const { log, store, config, driver } = this.opts;

    bot.catch((error) => log.error('handling a message failed', { error: String(error.error) }));

    bot.use(async (ctx, next) => {
      if (ctx.chat && ctx.chat.type !== 'private') return;
      const userId = ctx.from?.id ?? ctx.update.stopped_message_generation?.chat.id;
      if (userId === undefined) return;
      if (!this.allowed.has(userId)) {
        if (!this.ignored.has(userId)) {
          this.ignored.add(userId);
          log.info('ignored a user who is not in TELEGRAM_ALLOWED_USERS', { userId });
        }
        return;
      }
      await next();
    });

    // the stop button on the draft
    bot.use(async (ctx, next) => {
      const stopped = ctx.update.stopped_message_generation;
      if (!stopped) {
        await next();
        return;
      }
      const conversation = this.conversations.get(stopped.chat.id);
      if (conversation?.draftId === stopped.draft_id) conversation.stop();
    });

    bot.command('start', async (ctx) => {
      await this.reply(ctx, texts.welcome);
      await store.markGreeted(ctx.chat.id);
    });
    bot.command('help', (ctx) => this.reply(ctx, texts.help));
    bot.command('files', (ctx) => this.reply(ctx, texts.files));

    bot.command('new', async (ctx) => {
      await this.conversation(ctx.chat.id).newSession();
      await this.reply(ctx, texts.newSession);
    });

    bot.command('stop', (ctx) =>
      this.reply(ctx, this.conversation(ctx.chat.id).stop() ? texts.stopping : texts.nothingToStop),
    );

    bot.command('status', async (ctx) => {
      const status = await driver.status();
      const chat = store.chat(ctx.chat.id);
      await this.reply(
        ctx,
        texts.status({
          ...status,
          model: chat.model ?? config.model,
          session: chat.sessionId,
          busy: this.conversation(ctx.chat.id).busy,
        }),
      );
    });

    // Claude Code's own /model lasts one run only; this one is kept for the chat.
    bot.command('model', async (ctx) => {
      const asked = ctx.match.trim();
      if (!asked) {
        await this.reply(ctx, texts.modelHow(store.chat(ctx.chat.id).model ?? config.model));
        return;
      }
      const model = asked.toLowerCase() === 'default' ? undefined : asked;
      if (model !== undefined && !MODEL_NAME.test(model)) {
        await this.reply(ctx, texts.modelInvalid);
        return;
      }
      await store.update(ctx.chat.id, { model });
      await this.reply(ctx, model ? texts.modelSet(model) : texts.modelCleared);
    });

    // everything else, Claude Code's own commands too, goes to Claude
    bot.on('message:text', (ctx) =>
      this.conversation(ctx.chat.id).submit(ctx.message.text, ctx.message.message_id),
    );

    bot.on(
      [
        'message:document',
        'message:photo',
        'message:video',
        'message:audio',
        'message:animation',
        'message:video_note',
      ],
      (ctx) => this.receiveFile(ctx.chat.id, ctx.message),
    );
    bot.on('message:voice', (ctx) => this.reply(ctx, texts.voiceNotSupported));
    bot.on('message', (ctx) => this.reply(ctx, texts.unsupported));
  }

  /**
   * Saves a file in inbox/ and attaches it to the next message. Polling does not wait for the
   * download. Files of one album are collected first; the album's caption is the message.
   */
  private receiveFile(chatId: number, message: Message): void {
    const { config, folders, log } = this.opts;
    const file = fileOf(message);
    if (!file) return;
    if ((file.size ?? 0) > RECEIVE_LIMIT) {
      void this.send(
        chatId,
        this.texts.fileTooLarge(size(RECEIVE_LIMIT, config.language)),
        message.message_id,
      ).catch(() => undefined);
      return;
    }
    const saving = saveIncoming(
      this.bot.api,
      config.telegramApiRoot,
      config.botToken,
      folders,
      file.id,
      file.name,
    ).catch((error: unknown) => {
      log.error('could not save a file', { error: String(error) });
      return undefined;
    });

    const key = message.media_group_id ? `${chatId}:${message.media_group_id}` : undefined;
    let album = key ? this.albums.get(key) : undefined;
    if (!album) {
      album = { chatId, files: [], messageId: message.message_id };
      if (key) this.albums.set(key, album);
    }
    album.files.push(saving);
    const caption = message.caption?.trim();
    if (caption) {
      album.caption = caption;
      album.messageId = message.message_id;
    }
    clearTimeout(album.timer);
    const ready = album;
    ready.timer = setTimeout(
      () => {
        if (key) this.albums.delete(key);
        void this.filesArrived(ready).catch((error: unknown) =>
          log.error('could not take the files', { error: String(error) }),
        );
      },
      key ? (this.opts.albumWaitMs ?? 1500) : 0,
    );
  }

  private async filesArrived(album: Album): Promise<void> {
    const paths = (await Promise.all(album.files)).filter((p): p is string => p !== undefined);
    if (paths.length < album.files.length) {
      await this.send(album.chatId, this.texts.fileFailed, album.messageId);
    }
    if (paths.length === 0) return;
    const conversation = this.conversation(album.chatId);
    for (const path of paths) conversation.attach(path);
    if (album.caption) await conversation.submit(album.caption, album.messageId);
    else await this.send(album.chatId, this.texts.fileReceived(paths), album.messageId);
  }

  private async reply(ctx: Context, html: string): Promise<void> {
    await ctx.reply(html, { parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
  }

  private async send(chatId: number, html: string, replyTo?: number): Promise<void> {
    await this.bot.api.sendMessage(chatId, html, {
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...(replyTo
        ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } }
        : {}),
    });
  }
}

/** The file in a message, with a name for inbox/ */
export function fileOf(
  message: Message,
): { id: string; name: string; size: number | undefined } | undefined {
  const n = message.message_id;
  if (message.photo) {
    // the largest size is last
    const photo = message.photo.at(-1);
    return photo && { id: photo.file_id, name: `photo-${n}.jpg`, size: photo.file_size };
  }
  const media =
    message.document ?? message.video ?? message.audio ?? message.animation ?? message.video_note;
  if (!media) return undefined;
  const fallback = message.video_note
    ? `video-note-${n}.mp4`
    : message.audio
      ? `audio-${n}.mp3`
      : message.video || message.animation
        ? `video-${n}.mp4`
        : `file-${n}`;
  const name = 'file_name' in media && media.file_name ? media.file_name : fallback;
  return { id: media.file_id, name, size: media.file_size };
}
