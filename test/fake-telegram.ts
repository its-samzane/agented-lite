import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface User {
  id: number;
  first_name: string;
  username?: string;
}

export interface Call {
  method: string;
  params: Record<string, unknown>;
}

/**
 * A fake Bot API for tests: real HTTP, getUpdates with long polling, and every call kept for
 * assertions. Only the methods the bot uses exist.
 */
export class FakeTelegram {
  readonly calls: Call[] = [];
  /** Methods that answer with an error, e.g. to test a fallback */
  readonly failures = new Map<string, { code: number; description: string }>();
  url = '';
  private readonly server: Server;
  private readonly updates: Record<string, unknown>[] = [];
  private waiter: (() => void) | undefined;
  private readonly files = new Map<string, { path: string; size: number; content?: Buffer }>();
  private nextUpdateId = 1;
  private nextMessageId = 1000;

  constructor(
    readonly token: string,
    private readonly bot = { id: 42, username: 'lite_test_bot' },
  ) {
    this.server = createServer((req, res) => {
      if (req.url?.startsWith('/file/bot')) {
        this.download(req.url, res);
        return;
      }
      void this.handle(req).then(
        (body) => {
          res.writeHead(body.ok ? 200 : (body.error_code as number), {
            'content-type': 'application/json',
          });
          res.end(JSON.stringify(body));
        },
        (error: unknown) => {
          res.writeHead(500);
          res.end(String(error));
        },
      );
    });
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  async close(): Promise<void> {
    this.waiter?.();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** A file on Telegram's servers, downloaded from /file/bot<token>/<path> */
  addFile(fileId: string, path: string, content: Buffer): void {
    this.files.set(fileId, { path, size: content.length, content });
  }

  push(update: Record<string, unknown>): number {
    const updateId = this.nextUpdateId++;
    this.updates.push({ update_id: updateId, ...update });
    this.waiter?.();
    return updateId;
  }

  message(from: User, fields: Record<string, unknown>, chat?: Record<string, unknown>): number {
    const messageId = this.nextMessageId++;
    this.push({
      message: {
        message_id: messageId,
        date: Math.floor(Date.now() / 1000),
        chat: chat ?? { id: from.id, type: 'private', first_name: from.first_name },
        from: { is_bot: false, ...from },
        ...fields,
      },
    });
    return messageId;
  }

  text(from: User, text: string): number {
    const entities = text.startsWith('/')
      ? [{ type: 'bot_command', offset: 0, length: text.split(/\s/)[0]!.length }]
      : undefined;
    return this.message(from, { text, ...(entities ? { entities } : {}) });
  }

  stop(chatId: number, draftId: number): void {
    this.push({
      stopped_message_generation: { chat: { id: chatId, type: 'private' }, draft_id: draftId },
    });
  }

  callsOf(method: string): Record<string, unknown>[] {
    return this.calls.filter((c) => c.method === method).map((c) => c.params);
  }

  /** Waits for the first call of this method that matches. */
  async waitFor(
    method: string,
    match: (params: Record<string, unknown>) => boolean = () => true,
    timeoutMs = 4000,
  ): Promise<Record<string, unknown>> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const call = this.calls.find((c) => c.method === method && match(c.params));
      if (call) return call.params;
      if (Date.now() > deadline) {
        const seen = this.calls.map((c) => c.method).join(', ');
        throw new Error(`no ${method} call in time; saw: ${seen}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  private async handle(req: IncomingMessage): Promise<Record<string, unknown>> {
    const match = /^\/bot([^/]+)\/(\w+)/.exec(req.url ?? '');
    if (!match) return { ok: false, error_code: 404, description: 'Not Found' };
    const [, token, method] = match as unknown as [string, string, string];
    if (token !== this.token) return { ok: false, error_code: 401, description: 'Unauthorized' };
    const params = await parse(req);
    if (method !== 'getUpdates') this.calls.push({ method, params });

    const failure = this.failures.get(method);
    if (failure) return { ok: false, error_code: failure.code, description: failure.description };

    const message = (extra: Record<string, unknown> = {}) => ({
      ok: true,
      result: {
        message_id: this.nextMessageId++,
        date: Math.floor(Date.now() / 1000),
        chat: { id: Number(params.chat_id), type: 'private' },
        ...extra,
      },
    });

    switch (method) {
      case 'getMe':
        return {
          ok: true,
          result: {
            id: this.bot.id,
            is_bot: true,
            first_name: 'Lite',
            username: this.bot.username,
          },
        };
      case 'getUpdates':
        return { ok: true, result: await this.getUpdates(params) };
      case 'deleteWebhook':
      case 'setMyCommands':
      case 'sendRichMessageDraft':
      case 'sendChatAction':
        return { ok: true, result: true };
      case 'sendMessage':
        return message({ text: params.text });
      case 'sendRichMessage':
        return message({ text: '' });
      case 'sendDocument':
        return message({ document: { file_id: 'sent', file_unique_id: 'sent' } });
      case 'getFile': {
        const file = this.files.get(String(params.file_id));
        if (!file)
          return { ok: false, error_code: 400, description: 'Bad Request: invalid file_id' };
        return {
          ok: true,
          result: {
            file_id: params.file_id,
            file_unique_id: 'u',
            file_size: file.size,
            file_path: file.path,
          },
        };
      }
      default:
        return { ok: false, error_code: 404, description: `Not Found: method ${method} not found` };
    }
  }

  private download(url: string, res: ServerResponse): void {
    const match = /^\/file\/bot([^/]+)\/(.+)$/.exec(url);
    const file = match
      ? [...this.files.values()].find((f) => f.path === decodeURIComponent(match[2]!))
      : undefined;
    if (!match || match[1] !== this.token || !file?.content) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-length': file.content.length });
    res.end(file.content);
  }

  private async getUpdates(params: Record<string, unknown>): Promise<unknown[]> {
    const offset = Number(params.offset ?? 0);
    // like Telegram: an offset confirms every update before it
    while (this.updates.length && Number(this.updates[0]!.update_id) < offset) this.updates.shift();
    if (this.updates.length === 0) {
      const timeout = Math.min(Number(params.timeout ?? 0), 1) * 1000;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timeout);
        this.waiter = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.waiter = undefined;
    }
    const limit = Number(params.limit ?? 100);
    return this.updates.filter((u) => Number(u.update_id) >= offset).slice(0, limit);
  }
}

/** JSON or multipart (for files); files come back as { name, content }. */
async function parse(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks);
  const type = req.headers['content-type'] ?? '';
  const boundary = /boundary=("?)([^";]+)\1/.exec(type)?.[2];
  if (!type.startsWith('multipart/form-data') || !boundary) {
    return body.length ? (JSON.parse(body.toString('utf8')) as Record<string, unknown>) : {};
  }
  const params: Record<string, unknown> = {};
  for (const part of multipartParts(body, boundary)) {
    params[part.name] =
      part.filename === undefined
        ? tryJson(part.content.toString('utf8'))
        : { name: part.filename, content: part.content };
  }
  // like Telegram: "attach://x" means the file is in part x
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string' && value.startsWith('attach://')) {
      params[key] = params[value.slice('attach://'.length)];
    }
  }
  return params;
}

/** multipart/form-data. grammY writes file names unquoted and in UTF-8, as Telegram accepts. */
function* multipartParts(body: Buffer, boundary: string) {
  const delimiter = Buffer.from(`--${boundary}`);
  let start = body.indexOf(delimiter);
  while (start !== -1) {
    const headerStart = start + delimiter.length;
    if (body.subarray(headerStart, headerStart + 2).toString() === '--') return;
    const headerEnd = body.indexOf('\r\n\r\n', headerStart);
    const next = body.indexOf(delimiter, headerEnd);
    if (headerEnd === -1 || next === -1) return;
    const headers = body.subarray(headerStart, headerEnd).toString('utf8');
    const disposition = /content-disposition:\s*form-data;([^\r\n]*)/i.exec(headers)?.[1] ?? '';
    const name = /name="([^"]*)"/.exec(disposition)?.[1] ?? '';
    const filename = /filename=(?:"([^"]*)"|([^;\r\n]*))/.exec(disposition);
    yield {
      name,
      filename: filename ? (filename[1] ?? filename[2] ?? '').trim() : undefined,
      // the body is between the headers and the \r\n before the next delimiter
      content: body.subarray(headerEnd + 4, next - 2),
    };
    start = next;
  }
}

function tryJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}
