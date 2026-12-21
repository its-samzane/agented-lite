import { describe, expect, it } from 'vitest';
import {
  htmlToText,
  isRtl,
  markdownToRichHtml,
  splitMarkdown,
  toolIcon,
  truncate,
} from '../src/render.js';

describe('markdownToRichHtml', () => {
  it('renders Markdown without Telegram-only surprises', () => {
    const html = markdownToRichHtml(
      'Some **bold** and `code`; $HOME and a || b and x == y\nline two',
    );
    expect(html).toBe(
      '<p>Some <strong>bold</strong> and <code>code</code>; $HOME and a || b and x == y<br>\nline two</p>',
    );
  });

  it('keeps the language of code blocks and turns raw HTML into text', () => {
    expect(markdownToRichHtml('```bash\nnpm test\n```')).toBe(
      '<pre><code class="language-bash">npm test\n</code></pre>',
    );
    expect(markdownToRichHtml('<script>alert(1)</script>')).toBe(
      '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>',
    );
  });

  it('writes tables without thead and tbody, and images as links', () => {
    const table = markdownToRichHtml('| a | b |\n|---|---|\n| 1 | 2 |');
    expect(table).not.toMatch(/thead|tbody/);
    expect(table).toContain('<th>a</th>');
    expect(markdownToRichHtml('![chart](https://x.y/a.png)')).toBe(
      '<p><a href="https://x.y/a.png">chart</a></p>',
    );
    expect(markdownToRichHtml('![x](file:///etc/passwd)')).not.toMatch(/href|<img/);
  });

  it('shows task lists with marks, but leaves code alone', () => {
    expect(markdownToRichHtml('- [ ] write tests\n- [x] fix the bug')).toBe(
      '<ul>\n<li>☐ write tests</li>\n<li>☑ fix the bug</li>\n</ul>',
    );
    expect(markdownToRichHtml('```\n- [ ] x\n```')).toContain('- [ ] x');
  });

  it('drops unsafe links', () => {
    expect(markdownToRichHtml('[click](javascript:alert(1))')).not.toContain('href');
  });
});

describe('isRtl', () => {
  it('follows the first strong letter outside code', () => {
    expect(isRtl('سلام، تست‌ها سبز شد')).toBe(true);
    expect(isRtl('`npm test` را اجرا کردم')).toBe(true);
    expect(isRtl('Tests pass. همه سبز است')).toBe(false);
    expect(isRtl('```\nconst x = 1\n```\nتمام شد')).toBe(true);
    expect(isRtl('123 ✅')).toBe(false);
    expect(isRtl('שלום')).toBe(true);
  });
});

describe('splitMarkdown', () => {
  it('keeps short text whole', () => {
    expect(splitMarkdown('one\n\ntwo', 100)).toEqual(['one\n\ntwo']);
  });

  it('splits at paragraph boundaries, never inside a code block', () => {
    const code = '```ts\n' + 'const x = 1;\n'.repeat(5) + '```';
    const parts = splitMarkdown(`First paragraph\n\n${code}\n\nLast paragraph`, 80);
    expect(parts.every((p) => p.length <= 80)).toBe(true);
    expect(parts).toContain(code);
    expect(parts.join('\n\n')).toBe(`First paragraph\n\n${code}\n\nLast paragraph`);
  });

  it('splits a huge code block into fenced pieces with the same language', () => {
    const body = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
    const parts = splitMarkdown('```python\n' + body + '\n```', 60);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(60);
      expect(part.startsWith('```python\n')).toBe(true);
      expect(part.endsWith('\n```')).toBe(true);
    }
    expect(parts.map((p) => p.slice(10, -4)).join('\n')).toBe(body);
  });

  it('cuts a single line that is longer than the limit', () => {
    const parts = splitMarkdown('x'.repeat(250), 100);
    expect(parts.map((p) => p.length)).toEqual([100, 100, 50]);
  });
});

describe('helpers', () => {
  it('gives each tool an icon', () => {
    expect(toolIcon('Bash')).toBe('⚙️');
    expect(toolIcon('Edit')).toBe('✏️');
    expect(toolIcon('Read')).toBe('📖');
    expect(toolIcon('Grep')).toBe('🔎');
    expect(toolIcon('WebFetch')).toBe('🌐');
    expect(toolIcon('Task')).toBe('🤖');
    expect(toolIcon('TodoWrite')).toBe('📝');
    expect(toolIcon('mcp__github__create_issue')).toBe('🔌');
    expect(toolIcon('Unknown')).toBe('🔧');
  });

  it('truncates by characters, not bytes', () => {
    expect(truncate('سلام دنیا', 5)).toBe('سلام…');
    expect(truncate('short', 10)).toBe('short');
  });

  it('turns rich-message HTML back into text', () => {
    expect(
      htmlToText('<p>a &lt; b</p>\n<ul><li>one</li><li>two</li></ul><footer>⏱ 1 s</footer>'),
    ).toBe('a < b\n\none\ntwo\n⏱ 1 s');
  });
});
