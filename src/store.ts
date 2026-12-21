import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface ChatState {
  /** Claude Code session that the next message continues */
  sessionId?: string | undefined;
  /** Model chosen with /model; empty means the default */
  model?: string | undefined;
}

interface State {
  chats: Record<string, ChatState>;
  /** Users who got the welcome message after setup */
  greeted: number[];
}

/**
 * The bot's only state, in one small JSON file: the session and model of each chat, and who
 * was welcomed. The conversations themselves stay with Claude Code, in its own folder.
 */
export class Store {
  private state: State = { chats: {}, greeted: [] };
  private writing: Promise<void> = Promise.resolve();

  constructor(private readonly file: string) {}

  async load(): Promise<void> {
    try {
      const parsed = JSON.parse(await readFile(this.file, 'utf8')) as Partial<State>;
      this.state = { chats: parsed.chats ?? {}, greeted: parsed.greeted ?? [] };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  chat(chatId: number): ChatState {
    return { ...this.state.chats[String(chatId)] };
  }

  /** Changes a chat and writes the file. */
  update(chatId: number, patch: ChatState): Promise<void> {
    const key = String(chatId);
    const next: ChatState = { ...this.state.chats[key], ...patch };
    for (const field of Object.keys(next) as (keyof ChatState)[]) {
      if (next[field] === undefined) delete next[field];
    }
    this.state.chats[key] = next;
    return this.save();
  }

  greeted(userId: number): boolean {
    return this.state.greeted.includes(userId);
  }

  markGreeted(userId: number): Promise<void> {
    if (!this.greeted(userId)) this.state.greeted.push(userId);
    return this.save();
  }

  /** Writes happen one at a time, and each one replaces the file whole. */
  private save(): Promise<void> {
    const snapshot = JSON.stringify(this.state, null, 2);
    const next = this.writing.then(() => this.write(snapshot));
    this.writing = next.catch(() => undefined);
    return next;
  }

  private async write(content: string): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    await writeFile(temp, content, { mode: 0o600 });
    await rename(temp, this.file);
  }
}
