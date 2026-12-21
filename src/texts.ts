import type { ErrorCode } from './claude.js';
import type { Language } from './config.js';
import { escapeHtml } from './render.js';

/** Everything the bot says, in English and Persian. Texts are Telegram HTML. */
export interface Texts {
  welcome: string;
  help: string;
  commands: Record<'new' | 'stop' | 'status' | 'model' | 'files' | 'help', string>;
  newSession: string;
  queued: string;
  stopping: string;
  nothingToStop: string;
  stopButton: string;
  thinking: string;
  interrupted: string;
  restarting: string;
  emptyAnswer: string;
  longAnswer: string;
  toolsDone(count: number): string;
  finishedIn(ms: number): string;
  error(code: ErrorCode): string;
  errorDetails: string;
  status(s: {
    version: string;
    installed: boolean;
    signedIn: boolean | undefined;
    authMethod: string;
    model: string | undefined;
    session: string | undefined;
    busy: boolean;
  }): string;
  modelHow(model: string | undefined): string;
  modelSet(model: string): string;
  modelCleared: string;
  modelInvalid: string;
  files: string;
  fileReceived(paths: string[]): string;
  fileFailed: string;
  fileTooLarge(limit: string): string;
  outboxTooLarge(name: string, size: string, limit: string): string;
  voiceNotSupported: string;
  unsupported: string;
}

const fa = (n: number) => n.toLocaleString('fa-IR');

function duration(ms: number, lang: Language): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  if (lang === 'fa') {
    if (m === 0) return `${fa(s)} ثانیه`;
    return s ? `${fa(m)} دقیقه و ${fa(s)} ثانیه` : `${fa(m)} دقیقه`;
  }
  if (m === 0) return `${s} s`;
  return s ? `${m} min ${s} s` : `${m} min`;
}

/** "20 MB", "1.5 GB" */
export function size(bytes: number, lang: Language): string {
  const mb = bytes / 1024 ** 2;
  const text =
    mb >= 1024
      ? `${(mb / 1024).toLocaleString(lang === 'fa' ? 'fa-IR' : 'en-US', { maximumFractionDigits: 1 })}`
      : `${Math.max(1, Math.round(mb)).toLocaleString(lang === 'fa' ? 'fa-IR' : 'en-US')}`;
  const unit = mb >= 1024 ? (lang === 'fa' ? 'گیگ' : 'GB') : lang === 'fa' ? 'مگ' : 'MB';
  return `${text} ${unit}`;
}

const en: Texts = {
  welcome: [
    'Hi! 👋',
    'This bot runs <b>Claude Code</b> on your own computer. Whatever you write goes to Claude Code, and the answer comes back here.',
    '',
    'Commands: /help',
  ].join('\n'),
  help: [
    '<b>Commands</b>',
    '/new — start a new conversation',
    '/stop — stop the current task',
    '/status — Claude Code version and sign-in',
    '/model — model of this chat, e.g. <code>/model opus</code>',
    '/files — sending and getting files',
    '',
    'Any other message goes straight to Claude Code. Its own commands, like <code>/compact</code>, work too.',
  ].join('\n'),
  commands: {
    new: 'Start a new conversation',
    stop: 'Stop the current task',
    status: 'Claude Code version and sign-in',
    model: 'Model of this chat',
    files: 'Sending and getting files',
    help: 'Help',
  },
  newSession: '✨ New conversation started.',
  queued: '⏳ Your message is in the queue. It starts when the current task ends.',
  stopping: '⏹ Stopping…',
  nothingToStop: 'Nothing is running right now.',
  stopButton: '⏹ Stop',
  thinking: 'Thinking…',
  interrupted: '⏹ Stopped.',
  restarting: '⏹ Stopped, because the bot is restarting. Send the message again in a minute.',
  emptyAnswer: '✅ Done.',
  longAnswer: 'The answer was long, so here it is as a file.',
  toolsDone: (n) => `🛠 ${n} ${n === 1 ? 'action' : 'actions'}`,
  finishedIn: (ms) => `⏱ ${duration(ms, 'en')}`,
  error(code) {
    switch (code) {
      case 'not_installed':
        return '⚠️ Claude Code is not installed in the container. Rebuild it with the setup script.';
      case 'signed_out':
        return '🔑 Claude Code is not signed in. On your computer, run <code>./setup.sh login</code> (Windows: <code>.\\setup.ps1 login</code>).';
      case 'rate_limited':
        return '⏳ Your Claude account reached its usage limit. Try again later.';
      case 'session_not_found':
        return '⚠️ This conversation was not found, so I started a new one. Please send your message again.';
      case 'timeout':
        return '⏱ This task took too long and was stopped.';
      case 'crashed':
        return '⚠️ Claude Code stopped in the middle of the task.';
      default:
        return '⚠️ Something went wrong while running this message. Try again.';
    }
  },
  errorDetails: 'Details',
  status(s) {
    const lines = [
      s.installed
        ? `🤖 Claude Code <code>${escapeHtml(s.version)}</code>`
        : '⚠️ Claude Code is not installed',
    ];
    if (s.installed)
      lines.push(
        s.signedIn === false
          ? '🔑 Not signed in. Run <code>./setup.sh login</code> on your computer.'
          : s.signedIn
            ? `✅ Signed in${s.authMethod ? ` (${escapeHtml(s.authMethod)})` : ''}`
            : '❔ Sign-in state unknown',
      );
    lines.push(`🧠 Model: ${s.model ? `<code>${escapeHtml(s.model)}</code>` : 'default'}`);
    lines.push(s.session ? '💬 Conversation: continuing' : '💬 Conversation: new');
    if (s.busy) lines.push('⚙️ Working on a task now');
    return lines.join('\n');
  },
  modelHow: (model) =>
    [
      `🧠 Model of this chat: ${model ? `<code>${escapeHtml(model)}</code>` : 'Claude Code default'}`,
      'To change it: <code>/model opus</code>, <code>/model sonnet</code> or <code>/model haiku</code> (a full model name works too).',
      'Back to the default: <code>/model default</code>',
    ].join('\n'),
  modelSet: (model) => `🧠 From now on: <code>${escapeHtml(model)}</code>.`,
  modelCleared: '🧠 From now on: Claude Code default model.',
  modelInvalid:
    'That is not a model name. Use letters, numbers, "-" and "." only, e.g. <code>/model opus</code>.',
  files: [
    '📎 <b>Files</b>',
    'Send a file (up to 20 MB) and it is saved in <code>inbox/</code>, then attached to your next message.',
    'Files that Claude puts in <code>outbox/</code> are sent to you here (up to 50 MB) after the task.',
  ].join('\n'),
  fileReceived: (paths) =>
    paths.length === 1
      ? `📎 Saved as <code>${escapeHtml(paths[0]!)}</code>. Now tell me what to do with it.`
      : `📎 Saved ${paths.length} files: ${paths.map((p) => `<code>${escapeHtml(p)}</code>`).join(', ')}. Now tell me what to do with them.`,
  fileFailed: 'I could not save this file. Please send it again.',
  fileTooLarge: (limit) =>
    `This file is larger than ${limit}; Telegram does not give bots bigger files.`,
  outboxTooLarge: (name, s, limit) =>
    `📎 <code>${escapeHtml(name)}</code> (${s}) is larger than ${limit}, Telegram's limit for bots, so I could not send it. It is in <code>outbox/too-large/</code> in your workspace folder.`,
  voiceNotSupported: '🎙 I cannot listen to voice messages yet. Please type your message.',
  unsupported: 'I can read text messages and files.',
};

const faTexts: Texts = {
  welcome: [
    'سلام! 👋',
    'این بات <b>Claude Code</b> را روی کامپیوتر خودت اجرا می‌کند. هر چه بنویسی به Claude Code می‌رسد و جوابش همین‌جا می‌آید.',
    '',
    'دستورها: /help',
  ].join('\n'),
  help: [
    '<b>دستورها</b>',
    '/new — گفتگوی تازه',
    '/stop — توقف کار در جریان',
    '/status — نسخه‌ی Claude Code و وضعیت ورود',
    '/model — مدل این چت، مثلاً <code>/model opus</code>',
    '/files — فرستادن و گرفتن فایل',
    '',
    'هر پیام دیگری مستقیم به Claude Code می‌رسد. دستورهای خودش، مثل <code>/compact</code>، هم کار می‌کنند.',
  ].join('\n'),
  commands: {
    new: 'گفتگوی تازه',
    stop: 'توقف کار در جریان',
    status: 'نسخه و وضعیت ورود',
    model: 'مدل این چت',
    files: 'فرستادن و گرفتن فایل',
    help: 'راهنما',
  },
  newSession: '✨ گفتگوی تازه شروع شد.',
  queued: '⏳ پیامت در صف است و بعد از کار فعلی شروع می‌شود.',
  stopping: '⏹ در حال توقف…',
  nothingToStop: 'الان کاری در جریان نیست.',
  stopButton: '⏹ توقف',
  thinking: 'در حال فکر کردن…',
  interrupted: '⏹ کار متوقف شد.',
  restarting:
    '⏹ کار متوقف شد، چون بات دارد دوباره راه می‌افتد. یک دقیقه‌ی دیگر پیامت را دوباره بفرست.',
  emptyAnswer: '✅ تمام شد.',
  longAnswer: 'جواب طولانی بود؛ کاملش در این فایل است.',
  toolsDone: (n) => `🛠 ${fa(n)} کار انجام شد`,
  finishedIn: (ms) => `⏱ ${duration(ms, 'fa')}`,
  error(code) {
    switch (code) {
      case 'not_installed':
        return '⚠️ Claude Code داخل container نصب نیست. با اسکریپت راه‌اندازی دوباره بسازش.';
      case 'signed_out':
        return '🔑 Claude Code وارد حساب نشده است. روی کامپیوترت <code>./setup.sh login</code> را اجرا کن (ویندوز: <code>.\\setup.ps1 login</code>).';
      case 'rate_limited':
        return '⏳ سقف استفاده‌ی حساب Claude پر شده است. کمی بعد دوباره امتحان کن.';
      case 'session_not_found':
        return '⚠️ این گفتگو پیدا نشد و گفتگوی تازه‌ای شروع کردم. پیامت را دوباره بفرست.';
      case 'timeout':
        return '⏱ این کار بیش از حد طول کشید و متوقف شد.';
      case 'crashed':
        return '⚠️ Claude Code وسط کار بسته شد.';
      default:
        return '⚠️ اجرای این پیام قطع شد. دوباره امتحان کن.';
    }
  },
  errorDetails: 'جزئیات',
  status(s) {
    const lines = [
      s.installed
        ? `🤖 Claude Code <code>${escapeHtml(s.version)}</code>`
        : '⚠️ Claude Code نصب نیست',
    ];
    if (s.installed)
      lines.push(
        s.signedIn === false
          ? '🔑 وارد حساب نشده؛ روی کامپیوترت <code>./setup.sh login</code> را اجرا کن.'
          : s.signedIn
            ? `✅ وارد حساب شده${s.authMethod ? ` (${escapeHtml(s.authMethod)})` : ''}`
            : '❔ وضعیت ورود معلوم نیست',
      );
    lines.push(`🧠 مدل: ${s.model ? `<code>${escapeHtml(s.model)}</code>` : 'پیش‌فرض'}`);
    lines.push(s.session ? '💬 گفتگو: در ادامه' : '💬 گفتگو: تازه');
    if (s.busy) lines.push('⚙️ الان سر یک کار است');
    return lines.join('\n');
  },
  modelHow: (model) =>
    [
      `🧠 مدل این چت: ${model ? `<code>${escapeHtml(model)}</code>` : 'پیش‌فرض Claude Code'}`,
      'برای عوض کردنش: <code>/model opus</code>، <code>/model sonnet</code> یا <code>/model haiku</code>؛ اسم کامل مدل هم می‌شود.',
      'برگشت به پیش‌فرض: <code>/model default</code>',
    ].join('\n'),
  modelSet: (model) => `🧠 از این به بعد با <code>${escapeHtml(model)}</code>.`,
  modelCleared: '🧠 از این به بعد با مدل پیش‌فرض Claude Code.',
  modelInvalid:
    'این اسم مدل درست نیست؛ فقط حرف و عدد انگلیسی و «-» و «.»، مثلاً <code>/model opus</code>.',
  files: [
    '📎 <b>فایل</b>',
    'فایلی که بفرستی، تا ۲۰ مگ، در <code>inbox/</code> ذخیره می‌شود و به پیام بعدی‌ات پیوست می‌شود.',
    'فایل‌هایی که Claude در <code>outbox/</code> بگذارد، تا ۵۰ مگ، بعد از کار همین‌جا برایت می‌آید.',
  ].join('\n'),
  fileReceived: (paths) =>
    paths.length === 1
      ? `📎 در <code>${escapeHtml(paths[0]!)}</code> ذخیره شد. حالا بگو با آن چه کنم.`
      : `📎 ${fa(paths.length)} فایل ذخیره شد: ${paths.map((p) => `<code>${escapeHtml(p)}</code>`).join('، ')}. حالا بگو با آن‌ها چه کنم.`,
  fileFailed: 'نشد این فایل را ذخیره کنم. دوباره بفرستش.',
  fileTooLarge: (limit) => `این فایل از ${limit} بزرگ‌تر است و تلگرام آن را به بات نمی‌دهد.`,
  outboxTooLarge: (name, s, limit) =>
    `📎 <code>${escapeHtml(name)}</code> (${s}) از ${limit}، سقف تلگرام برای بات‌ها، بزرگ‌تر است و نشد بفرستمش. در <code>outbox/too-large/</code> پوشه‌ی workspace است.`,
  voiceNotSupported: '🎙 هنوز نمی‌توانم پیام صوتی را بشنوم. لطفاً پیامت را تایپ کن.',
  unsupported: 'من پیام متنی و فایل را می‌خوانم.',
};

export function textsFor(language: Language): Texts {
  return language === 'fa' ? faTexts : en;
}
