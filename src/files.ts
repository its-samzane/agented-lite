import { createWriteStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { InputFile, type Api } from 'grammy';
import type { Logger } from './log.js';

/** Telegram's cloud Bot API gives bots files up to 20 MB and takes files up to 50 MB. */
export const RECEIVE_LIMIT = 20 * 1024 * 1024;
export const SEND_LIMIT = 50 * 1024 * 1024;

/** Folders inside the workspace: files from the user, and files for the user */
export class Folders {
  readonly inbox: string;
  readonly outbox: string;
  /** Files from outbox/ that were delivered */
  readonly sent: string;
  /** Files from outbox/ that are over Telegram's limit */
  readonly tooLarge: string;

  constructor(readonly workspace: string) {
    this.inbox = join(workspace, 'inbox');
    this.outbox = join(workspace, 'outbox');
    this.sent = join(this.outbox, 'sent');
    this.tooLarge = join(this.outbox, 'too-large');
  }

  async create(): Promise<void> {
    for (const dir of [this.workspace, this.inbox, this.outbox, this.sent]) {
      await mkdir(dir, { recursive: true });
    }
  }

  /**
   * Takes a free name in inbox/: report.pdf, or report-2.pdf when that name is taken. The
   * empty file is created at once, so two files with the same name never share it.
   */
  async reserveInboxName(name: string): Promise<string> {
    const cleaned = basename(name)
      .replace(/[\u0000-\u001f/\\]/g, '_')
      .slice(0, 200);
    const safe = /^\.*$/.test(cleaned) ? 'file' : cleaned;
    const extension = extname(safe);
    const stem = safe.slice(0, safe.length - extension.length) || 'file';
    // the user may have deleted the folder on their computer
    await mkdir(this.inbox, { recursive: true });
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? safe : `${stem}-${n}${extension}`;
      try {
        await (await open(join(this.inbox, candidate), 'wx', 0o644)).close();
        return candidate;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
  }
}

/**
 * Downloads a file the user sent into inbox/ and returns its path relative to the workspace.
 * Throws when Telegram or the disk fails.
 */
export async function saveIncoming(
  api: Api,
  apiRoot: string,
  token: string,
  folders: Folders,
  fileId: string,
  fileName: string,
): Promise<string> {
  const file = await api.getFile(fileId);
  if (!file.file_path) throw new Error('Telegram gave no file path');
  const name = await folders.reserveInboxName(fileName);
  const target = join(folders.inbox, name);
  try {
    // the URL holds the token, so it never goes into an error message
    const response = await fetch(`${apiRoot}/file/bot${token}/${file.file_path}`);
    if (!response.ok || !response.body) throw new Error(`download failed: ${response.status}`);
    await pipeline(
      Readable.fromWeb(response.body as WebReadableStream<Uint8Array>),
      createWriteStream(target),
    );
  } catch (error) {
    await rm(target, { force: true });
    throw error instanceof Error && error.message.startsWith('download failed')
      ? error
      : new Error('download failed');
  }
  return `inbox/${name}`;
}

export interface OutboxResult {
  sent: string[];
  tooLarge: { name: string; size: number }[];
}

/**
 * Sends every file in outbox/ to the chat and moves it to outbox/sent/. A file over the
 * Telegram limit is moved to outbox/too-large/ and reported once; a file that fails to send
 * stays for the next answer.
 */
export async function sendOutbox(
  api: Api,
  chatId: number,
  folders: Folders,
  log: Logger,
): Promise<OutboxResult> {
  const result: OutboxResult = { sent: [], tooLarge: [] };
  let entries;
  try {
    entries = await readdir(folders.outbox, { withFileTypes: true });
  } catch {
    return result;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    const path = join(folders.outbox, entry.name);
    try {
      const { size } = await stat(path);
      if (size > SEND_LIMIT) {
        await mkdir(folders.tooLarge, { recursive: true });
        await rename(path, join(folders.tooLarge, entry.name));
        result.tooLarge.push({ name: entry.name, size });
        continue;
      }
      await api.sendDocument(chatId, new InputFile(path, entry.name));
      await mkdir(folders.sent, { recursive: true });
      await rename(path, join(folders.sent, entry.name));
      result.sent.push(entry.name);
    } catch (error) {
      log.warn('could not send a file from outbox', { file: entry.name, error: String(error) });
    }
  }
  return result;
}

/** The prompt, with the paths of files the user sent before it */
export function promptWithFiles(prompt: string, paths: string[]): string {
  if (paths.length === 0) return prompt;
  return `${prompt}\n\nAttached files:\n${paths.map((p) => `- ${p}`).join('\n')}`;
}
