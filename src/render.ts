import MarkdownIt from 'markdown-it';

/**
 * Claude answers in Markdown. It is turned into the HTML of Telegram's rich messages here,
 * not sent with Telegram's own Markdown mode: that mode treats $…$ as formulas, ==…== as
 * highlights and ||…|| as spoilers, and breaks text like "a || b" or "$HOME". Raw HTML from
 * the model is shown as text.
 */
const md = new MarkdownIt({ html: false, breaks: true, linkify: false, typographer: false });

// Rich messages take pictures only as separate blocks from http(s); inline ones become links.
md.renderer.rules.image = (tokens, index) => {
  const token = tokens[index]!;
  const src = String(token.attrGet('src') ?? '');
  const label = escapeHtml(token.content || src);
  return /^https?:\/\//i.test(src) ? `<a href="${escapeHtml(src)}">${label}</a>` : label;
};
// Rich messages have no thead or tbody.
for (const rule of ['thead_open', 'thead_close', 'tbody_open', 'tbody_close'] as const) {
  md.renderer.rules[rule] = () => '';
}

/** Text limit of one rich message, a little under Telegram's 32,768 characters */
export const RICH_MESSAGE_LIMIT = 30_000;

export function markdownToRichHtml(markdown: string): string {
  return md.render(taskMarks(markdown)).trim();
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** Like dir="auto": the first "strong" letter outside code decides the direction. */
export function isRtl(markdown: string): boolean {
  const prose = markdown.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');
  const match = /[\p{L}]/u.exec(prose);
  return match ? /[֐-ࣿיִ-﷿ﹰ-﻿]/.test(match[0]) : false;
}

/**
 * Splits text into pieces of at most `max` characters: at paragraph boundaries, never inside
 * a code block. A code block that is itself too long becomes several blocks in the same
 * language.
 */
export function splitMarkdown(text: string, max: number): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const block of blocksOf(text)) {
    for (const piece of block.length > max ? splitBlock(block, max) : [block]) {
      if (current && current.length + 2 + piece.length > max) {
        chunks.push(current);
        current = '';
      }
      current = current ? `${current}\n\n${piece}` : piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/** Paragraphs and code blocks, in order */
function blocksOf(text: string): string[] {
  const blocks: string[] = [];
  let lines: string[] = [];
  let fence: string | undefined;
  const end = () => {
    const block = lines.join('\n').trim();
    if (block) blocks.push(block);
    lines = [];
  };
  for (const line of text.replaceAll('\r\n', '\n').split('\n')) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      lines.push(line);
      if (marker && marker[0] === fence[0] && marker.length >= fence.length) {
        fence = undefined;
        end();
      }
    } else if (marker) {
      end();
      fence = marker;
      lines.push(line);
    } else if (line.trim() === '') {
      end();
    } else {
      lines.push(line);
    }
  }
  end();
  return blocks;
}

function splitBlock(block: string, max: number): string[] {
  const lines = block.split('\n');
  const fence = /^\s*(`{3,}|~{3,})/.exec(lines[0]!)?.[1];
  if (fence) {
    const open = lines[0]!;
    const body =
      /^\s*(`{3,}|~{3,})\s*$/.test(lines.at(-1)!) && lines.length > 1
        ? lines.slice(1, -1)
        : lines.slice(1);
    const room = Math.max(1, max - open.length - fence.length - 2);
    return groupLines(body, room).map((group) => `${open}\n${group}\n${fence}`);
  }
  return groupLines(lines, max);
}

function groupLines(lines: string[], max: number): string[] {
  const groups: string[] = [];
  let current = '';
  for (const line of lines) {
    for (let start = 0; start === 0 || start < line.length; start += max) {
      const part = line.slice(start, start + max);
      if (current && current.length + 1 + part.length > max) {
        groups.push(current);
        current = '';
      }
      current =
        current === '' && groups.length === 0 && part === ''
          ? ''
          : current
            ? `${current}\n${part}`
            : part;
      if (line.length === 0) break;
    }
  }
  if (current) groups.push(current);
  return groups;
}

/** "- [ ]" and "- [x]" are not task lists in Telegram; they are shown with marks. */
function taskMarks(markdown: string): string {
  let fence: string | undefined;
  return markdown
    .split('\n')
    .map((line) => {
      const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
      if (marker) {
        if (!fence) fence = marker;
        else if (marker[0] === fence[0] && marker.length >= fence.length) fence = undefined;
        return line;
      }
      if (fence) return line;
      return line.replace(
        /^(\s*[-*+]\s+)\[([ xX])\]\s/,
        (_, bullet: string, mark: string) => `${bullet}${mark === ' ' ? '☐' : '☑'} `,
      );
    })
    .join('\n');
}

/** An icon for each tool in the list of actions; tool names are as the CLI reports them. */
export function toolIcon(tool: string): string {
  const name = tool.toLowerCase();
  if (name.startsWith('mcp__')) return '🔌';
  if (['bash', 'shell'].includes(name)) return '⚙️';
  if (['read', 'notebookread'].includes(name)) return '📖';
  if (['edit', 'multiedit', 'write', 'notebookedit'].includes(name)) return '✏️';
  if (['grep', 'glob', 'ls'].includes(name)) return '🔎';
  if (name.startsWith('web') || name.includes('fetch') || name.includes('search')) return '🌐';
  if (name === 'task' || name === 'agent') return '🤖';
  if (name.startsWith('todo')) return '📝';
  return '🔧';
}

/** At most `max` characters, with "…" when cut */
export function truncate(text: string, max: number): string {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`;
}

/** Plain text of rich-message HTML, for when Telegram refuses the HTML */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[1-6]|li|pre|blockquote|tr|details|summary|footer)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
