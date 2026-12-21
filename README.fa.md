<p align="center">
  <img src="docs/banner-fa.png" alt="agented-lite: Claude Code در تلگرام خودت" width="100%">
</p>

<p align="center">
  <a href="https://github.com/its-samzane/agented-lite/actions/workflows/ci.yml"><img src="https://github.com/its-samzane/agented-lite/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-8b5cf6" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/runs%20on-Linux%20%C2%B7%20macOS%20%C2%B7%20Windows-0ea5e9" alt="Runs on Linux, macOS and Windows">
</p>

<p align="center">
  <a href="README.md">English</a> · <b>فارسی</b>
</p>

<div dir="rtl">

**agented-lite** یک بات کوچک تلگرام است که [Claude Code](https://docs.anthropic.com/en/docs/claude-code) را روی کامپیوتر خودت اجرا می‌کند. از گوشی کاری برایش بفرست تا Claude Code آن را در پوشه‌ای روی کامپیوترت انجام دهد: فایل می‌خواند و می‌نویسد، دستور اجرا می‌کند و جوابت را در همان چت می‌دهد.

- **کامپیوتر خودت، حساب خودت.** همان Claude Code رسمی را با پلن Claude یا کلید API خودت اجرا می‌کند. هیچ چیز از سرور کس دیگری رد نمی‌شود.
- **جواب زنده.** جواب را همان وقتی که نوشته می‌شود می‌بینی، به‌همراه کاری که Claude در هر قدم می‌کند و دکمه‌ی توقف.
- **فایل در هر دو جهت.** فایل و عکس برای Claude بفرست و فایل‌هایی را که می‌سازد تحویل بگیر.
- **راه‌اندازی با یک اسکریپت.** اگر Docker نداشته باشی نصبش می‌کند، چند سؤال می‌پرسد و بات را روشن می‌کند. روی لینوکس، مک و ویندوز کار می‌کند.
- **کوچک و خوانا.** حدود ۲٬۰۰۰ خط TypeScript، بدون دیتابیس. به انگلیسی و فارسی.

<p align="center">
  <img src="docs/chats-fa.png" alt="بات وقتی کار می‌کند و وقتی کارش تمام شده" width="88%">
</p>

## شروع سریع

یک حساب تلگرام لازم داری، و یک پلن Claude (یعنی Pro، Max، Team یا Enterprise) یا یک کلید API از Anthropic.

**۱. یک بات بساز.** در تلگرام [@BotFather](https://t.me/BotFather) را باز کن و `/newbot` را بفرست. یک اسم به آن بده و یک نام کاربری که به `bot` ختم شود. BotFather یک **توکن** برایت می‌فرستد؛ آن را برای قدم بعد نگه دار.

**۲. اسکریپت راه‌اندازی را اجرا کن.** در لینوکس یا مک، در ترمینال:

<div dir="ltr">

```bash
curl -fsSL https://raw.githubusercontent.com/its-samzane/agented-lite/main/install.sh | bash
```

</div>

در ویندوز، در PowerShell:

<div dir="ltr">

```powershell
irm https://raw.githubusercontent.com/its-samzane/agented-lite/main/install.ps1 | iex
```

</div>

این دستور agented-lite را در پوشه‌ی `agented-lite` داخل پوشه‌ی خانگی‌ات می‌گذارد و راه‌اندازی را شروع می‌کند. راه‌اندازی:

1. Docker را بررسی می‌کند و اگر نصب نباشد، پیشنهاد نصبش را می‌دهد؛
2. توکن بات را می‌پرسد؛
3. از تو می‌خواهد به باتت `/start` بفرستی تا شناسه‌ی تلگرامت را بشناسد؛ بات فقط به تو جواب می‌دهد؛
4. بات را می‌سازد و Claude Code را وارد حسابت می‌کند: لینکی را که نشان می‌دهد باز کن، وارد شو و کدی را که می‌گیری همان‌جا بچسبان؛
5. بات را روشن می‌کند و بات در تلگرام به تو سلام می‌کند.

**۳. با باتت حرف بزن.** کاری برایش بفرست، مثلاً «یک سایت کوچک درباره‌ی گربه‌ها در پوشه‌ای به اسم cats بساز».

<details>
<summary>با git راحت‌تری؟</summary>

<div dir="ltr">

```bash
git clone https://github.com/its-samzane/agented-lite.git
cd agented-lite
./setup.sh
```

</div>

در ویندوز، به جای `./setup.sh` در همان پوشه این را اجرا کن: `powershell -ExecutionPolicy Bypass -File .\setup.ps1`

</details>

## کار با بات

هر پیامی که بفرستی به Claude Code می‌رسد. هر چت یک گفتگوی ادامه‌دار است: Claude حرف‌های قبلی را یادش هست، تا وقتی که با `/new` گفتگوی تازه‌ای شروع کنی. اگر وقتی Claude سرش گرم است پیام بفرستی، پیامت در نوبت می‌ماند.

| دستور     | کارش                                                                   |
| --------- | ---------------------------------------------------------------------- |
| `/new`    | شروع گفتگوی تازه                                                       |
| `/stop`   | توقف کار در جریان (دکمه‌ی توقف زیر جواب زنده هم همین کار را می‌کند)    |
| `/status` | نسخه‌ی Claude Code، وضعیت ورود به حساب، و مدل این چت                   |
| `/model`  | دیدن یا عوض کردن مدل: `/model opus`، `/model sonnet`، `/model default` |
| `/files`  | فایل‌ها چطور کار می‌کنند                                               |
| `/help`   | فهرست دستورها                                                          |

دستورهای خود Claude Code، مثل `/compact`، به خودش می‌رسند.

### فایل‌ها

Claude در پوشه‌ی **workspace** کار می‌کند، یعنی `agented-lite/workspace` روی کامپیوترت. می‌توانی پروژه‌های خودت را آن‌جا بگذاری و هر چه Claude می‌سازد را همان‌جا ببینی.

- **برای Claude:** سند، عکس، ویدیو یا فایل صوتی بفرست. فایل در `workspace/inbox/` ذخیره می‌شود و به پیام بعدی‌ات پیوست می‌شود. اگر کار را در کپشن همان فایل بنویسی، همه در یک قدم انجام می‌شود. تلگرام فایل تا ۲۰ مگابایت را به بات می‌دهد.
- **از Claude:** فایلی بخواه تا Claude آن را در `workspace/outbox/` بگذارد. بات بعد از جواب آن را برایت می‌فرستد و به `outbox/sent/` منتقلش می‌کند. تلگرام از بات فایل تا ۵۰ مگابایت می‌گیرد.

## مدیریت

این دستورها را در پوشه‌ی `agented-lite` اجرا کن. در ویندوز به جای `./setup.sh` بنویس `.\setup.ps1`.

| دستور                  | کارش                                                      |
| ---------------------- | --------------------------------------------------------- |
| `./setup.sh logs`      | نشان می‌دهد بات چه می‌کند                                 |
| `./setup.sh login`     | ورود دوباره‌ی Claude Code به حساب                         |
| `./setup.sh update`    | گرفتن تازه‌ترین نسخه‌ی agented-lite و Claude Code         |
| `./setup.sh stop`      | خاموش کردن بات                                            |
| `./setup.sh start`     | روشن کردن دوباره‌ی بات                                    |
| `./setup.sh`           | اجرای دوباره‌ی کل راه‌اندازی، مثلاً برای بات یا کاربر دیگر |
| `./setup.sh uninstall` | پاک کردن بات، ورود Claude Code و گفتگوها                  |

وقتی کامپیوتر دوباره روشن شود، بات هم خودش راه می‌افتد، به شرطی که Docker هم راه بیفتد. Docker Desktop در مک و ویندوز برای این کار یک تنظیم دارد.

### تنظیمات

اسکریپت راه‌اندازی تنظیماتت را در فایل `.env` در پوشه‌ی `agented-lite` می‌نویسد. برای عوض کردن هر کدام، فایل را ویرایش کن و `docker compose up -d` را اجرا کن.

| تنظیم                    | پیش‌فرض             | چیست                                                       |
| ------------------------ | ------------------- | ---------------------------------------------------------- |
| `TELEGRAM_BOT_TOKEN`     |                     | توکن باتت، از @BotFather                                   |
| `TELEGRAM_ALLOWED_USERS` |                     | شناسه‌ی کاربرانی که اجازه دارند، جدا شده با ویرگول انگلیسی |
| `BOT_LANGUAGE`           | `en`                | زبان پیام‌های بات: `en` یا `fa`                            |
| `WORKSPACE_FOLDER`       | `./workspace`       | پوشه‌ای روی کامپیوترت که Claude در آن کار می‌کند           |
| `CLAUDE_MODEL`           | پیش‌فرض Claude Code | مدل چت‌هایی که با `/model` مدلی انتخاب نکرده‌اند           |
| `TURN_TIMEOUT_MINUTES`   | `60`                | بیشترین زمانی که یک کار می‌تواند طول بکشد، به دقیقه        |
| `ANTHROPIC_API_KEY`      |                     | پرداخت به اندازه‌ی مصرف با کلید API، به جای پلن Claude     |
| `LOG_LEVEL`              | `info`              | یکی از `debug`، `info`، `warn` یا `error`                  |

## چطور کار می‌کند

<div dir="ltr">

```mermaid
flowchart LR
  you["📱 You, in Telegram"] <-->|Telegram Bot API| bot
  subgraph pc["🐳 Docker, on your computer"]
    bot["agented-lite"] -->|"claude -p, one run per message"| cc["Claude Code CLI"]
    cc <--> ws[("workspace/")]
  end
  cc <-->|"your Claude account"| anthropic["Anthropic"]
```

</div>

برای هر پیام، بات همان CLI رسمی `claude` را در حالت print اجرا می‌کند و با `--resume` جلسه‌ی همان چت را ادامه می‌دهد. خروجی `stream-json` آن را می‌خواند و به شکل پیش‌نویس زنده در تلگرام نشان می‌دهد، و بعد جواب نهایی را به‌همراه فهرست کارها و مدت کار می‌فرستد. بات فقط یک فایل JSON کوچک نگه می‌دارد: جلسه و مدل هر چت. خود گفتگوها در پوشه‌ی خود Claude Code، داخل یک volume داکر، می‌مانند.

## امنیت

- **فقط خودت.** بات فقط به کاربرانی که در `TELEGRAM_ALLOWED_USERS` هستند جواب می‌دهد. پیام بقیه، و پیام گروه‌ها، نادیده گرفته می‌شود.
- **Claude بدون اجازه گرفتن کار می‌کند.** کسی پای ترمینال نیست که به درخواست‌های اجازه جواب بدهد، برای همین این درخواست‌ها در Claude Code خاموش است. داخل container هر دستوری را می‌تواند اجرا کند، همه‌ی پوشه‌ی workspace را می‌تواند بخواند و تغییر دهد و به اینترنت دسترسی دارد. بقیه‌ی کامپیوترت را نمی‌بیند. در workspace فقط چیزی بگذار که از تغییرش توسط Claude نگران نیستی.
- **حساب‌هایت پیش خودت می‌ماند.** ورود Claude Code در یک volume داکر روی کامپیوتر خودت ذخیره می‌شود. بات فقط با تلگرام حرف می‌زند و Claude Code فقط با Anthropic. agented-lite هیچ چیزی جای دیگری نمی‌فرستد.
- **توکن مثل کلید است.** هر کس توکن باتت را داشته باشد، پیام‌هایی را که به بات فرستاده می‌شود می‌خواند. توکن در فایل `.env` است که فقط کاربر خودت می‌تواند بخواندش، و به Claude Code داده نمی‌شود. اگر لو رفت، به @BotFather پیام `/revoke` بده و دوباره `./setup.sh` را اجرا کن.

## پرسش‌ها

<details>
<summary><b>کامپیوترم باید روشن بماند؟</b></summary>

بله. بات روی کامپیوتر خودت اجرا می‌شود، پس فقط وقتی کامپیوتر روشن و بیدار است جواب می‌دهد. برای این‌که همیشه در دسترس باشد، آن را روی دستگاهی اجرا کن که همیشه روشن است، مثل یک سرور خانگی یا یک سرور ابری کوچک. راه‌اندازی روی سرور لینوکس هم همین است.

</details>

<details>
<summary><b>دیگران هم می‌توانند از باتم استفاده کنند؟</b></summary>

بله: شناسه‌ی تلگرامشان را با ویرگول انگلیسی در `TELEGRAM_ALLOWED_USERS` در فایل `.env` اضافه کن و `docker compose up -d` را اجرا کن. هر کس گفتگوی خودش را دارد، ولی همه از یک پوشه‌ی workspace و حساب Claude تو استفاده می‌کنند. وقتی کسی که اجازه ندارد به بات پیام بدهد، شناسه‌اش در لاگ می‌آید.

</details>

<details>
<summary><b>بات جواب نمی‌دهد.</b></summary>

خروجی `./setup.sh logs` را ببین:

- اگر نوشته «ignored a user who is not in TELEGRAM_ALLOWED_USERS»، شناسه‌ای را که در لاگ آمده در `TELEGRAM_ALLOWED_USERS` بگذار و `docker compose up -d` را اجرا کن.
- اگر نوشته «Another program is taking this bot's messages»، همین توکن جای دیگری هم استفاده می‌شود. آن برنامه را خاموش کن یا بات تازه‌ای بساز.
- اگر نوشته «Telegram does not accept the bot token»، توکن باطل شده یا اشتباه است. دوباره `./setup.sh` را اجرا کن.

</details>

<details>
<summary><b>بات می‌گوید Claude Code وارد حساب نیست، یا به سقف استفاده رسیده.</b></summary>

با `./setup.sh login` دوباره وارد شو. سقف استفاده مال پلن Claude توست: صبر کن تا دوباره باز شود، یا از کلید API استفاده کن.

</details>

<details>
<summary><b>لینک ورود کار نمی‌کند.</b></summary>

لینک بلند در ترمینال باریک ممکن است بشکند. پنجره را پهن‌تر کن و دوباره `./setup.sh login` را اجرا کن.

</details>

<details>
<summary><b>Docker در ویندوز روشن نمی‌شود.</b></summary>

Docker Desktop از WSL 2 استفاده می‌کند. یک بار Docker Desktop را باز کن و مراحلش را انجام بده؛ ممکن است ویندوز ری‌استارت بخواهد. بعد دوباره اسکریپت را اجرا کن.

</details>

<details>
<summary><b>Claude می‌تواند ابزار دیگری نصب کند؟</b></summary>

بله. داخل container می‌تواند از `sudo apt-get install` استفاده کند، ولی هر چه نصب کند با ساخته شدن دوباره‌ی container، مثلاً بعد از به‌روزرسانی، از بین می‌رود. برای ماندگار شدن یک ابزار، آن را به خط `apt-get install` در `Dockerfile` اضافه کن و `./setup.sh update` را اجرا کن.

</details>

## نقشه‌ی راه

- Codex و Gemini CLI در کنار Claude Code. کد همین حالا یک رابط کوچک `Driver` برایشان دارد.
- پیام صوتی.
- چند گفتگوی هم‌زمان، در تاپیک‌های تلگرام.

از ایده و pull request استقبال می‌کنیم؛ [CONTRIBUTING.md](CONTRIBUTING.md) را ببین.

## ایجنتد

agented-lite نسخه‌ی کوچک و متن‌باز **[ایجنتد](https://agented.ir)** است. ایجنتد همین نوع ایجنت را بدون این‌که خودت چیزی اجرا کنی در اختیارت می‌گذارد: یک سرور همیشه‌روشن مخصوص خودت با Claude Code، Codex و Gemini CLI، در تلگرام یا بله، با پیام صوتی و داشبورد وب.

## مجوز

[MIT](LICENSE)

</div>
