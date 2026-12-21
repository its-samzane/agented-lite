<#
agented-lite setup, for Windows. On Linux and macOS, use setup.sh.

  .\setup.ps1             set everything up (safe to run again)
  .\setup.ps1 login       sign Claude Code in again
  .\setup.ps1 update      get the newest agented-lite and Claude Code
  .\setup.ps1 logs        see what the bot is doing
  .\setup.ps1 stop        stop the bot
  .\setup.ps1 start       start it again
  .\setup.ps1 uninstall   remove the bot, Claude Code's sign-in and its conversations

If Windows does not run the script, start it like this:
  powershell -ExecutionPolicy Bypass -File .\setup.ps1
#>
param([string]$Command = '')

# Docker writes progress to stderr; with 'Stop', Windows PowerShell would treat that as an error.
$ErrorActionPreference = 'Continue'
$Repo = 'its-samzane/agented-lite'
$EnvFile = Join-Path $PSScriptRoot '.env'
Set-Location -Path $PSScriptRoot
[Net.ServicePointManager]::SecurityProtocol =
  [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$script:Token = ''
$script:BotUsername = ''
$script:UserId = ''
$script:Language = 'en'

# ---------- output ----------

function Step($text) { Write-Host ''; Write-Host "==> $text" -ForegroundColor Cyan }
function Ok($text) { Write-Host "OK  $text" -ForegroundColor Green }
function Note($text) { Write-Host $text }
function Warn($text) { Write-Host "!   $text" -ForegroundColor Yellow }
function Fail($text) {
  Write-Host ''
  Write-Host "X   $text" -ForegroundColor Red
  exit 1
}

function Ask($question, $default = '') {
  $prompt = $question
  if ($default) { $prompt += " [$default]" }
  $answer = Read-Host $prompt
  if (-not $answer) { $answer = $default }
  return $answer
}

function Ask-Secret($question) {
  $secure = Read-Host $question -AsSecureString
  $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
  finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function Confirm-Choice($question, $default = 'y') {
  return (Ask "$question (y/n)" $default) -match '^[Yy]'
}

# ---------- .env ----------

# A value from .env, or ''
function Get-EnvValue($name) {
  $value = ''
  if (Test-Path $EnvFile) {
    foreach ($line in [IO.File]::ReadAllLines($EnvFile)) {
      if ($line.StartsWith("$name=")) { $value = $line.Substring($name.Length + 1).Trim() }
    }
  }
  return $value
}

# UTF-8 without a BOM and with LF line ends, as Docker Compose reads it
function Write-EnvFile($lines) {
  $text = (($lines -join "`n") + "`n")
  [IO.File]::WriteAllText($EnvFile, $text, (New-Object Text.UTF8Encoding $false))
}

function Add-EnvLine($line) {
  [IO.File]::AppendAllText($EnvFile, "`n$line`n", (New-Object Text.UTF8Encoding $false))
}

function Get-WorkspacePath {
  $folder = Get-EnvValue 'WORKSPACE_FOLDER'
  if (-not $folder) { $folder = './workspace' }
  return $folder
}

# ---------- Docker ----------

function Test-Docker {
  docker info *> $null
  return $LASTEXITCODE -eq 0
}

function Install-Docker {
  if ((Get-Command winget -ErrorAction SilentlyContinue) -and
      (Confirm-Choice 'Docker Desktop is not installed. Install it now with winget?')) {
    winget install --exact --id Docker.DockerDesktop --accept-package-agreements --accept-source-agreements
    Note ''
    Note 'Docker Desktop is installed. Start it from the Start menu (Windows may ask you to'
    Note 'restart first), wait until it is running, then run this script again.'
    exit 0
  }
  Note 'Install Docker Desktop from https://www.docker.com/products/docker-desktop/'
  Note 'Start it, wait until it is running, then run this script again.'
  exit 1
}

function Assert-Docker {
  Step 'Checking Docker'
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Install-Docker }
  if (-not (Test-Docker)) {
    $desktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (-not (Test-Path $desktop)) {
      Fail 'Docker is not running. Start Docker Desktop and run this script again.'
    }
    Note 'Starting Docker Desktop...'
    Start-Process $desktop
    $deadline = (Get-Date).AddMinutes(3)
    while (-not (Test-Docker)) {
      if ((Get-Date) -gt $deadline) {
        Fail 'Docker Desktop did not start. Open it, wait until it is running, and run this script again.'
      }
      Start-Sleep -Seconds 3
    }
  }
  docker compose version *> $null
  if ($LASTEXITCODE -ne 0) { Fail 'Docker Compose is missing. Update Docker Desktop.' }
  Ok 'Docker is ready.'
}

# ---------- Telegram ----------

# Calls the Bot API: the answer, Telegram's error, or $null when Telegram cannot be reached
function Invoke-Telegram($method, $query = '') {
  $url = "https://api.telegram.org/bot$($script:Token)/$method"
  if ($query) { $url += "?$query" }
  try {
    return Invoke-RestMethod -Uri $url -TimeoutSec 70 -UseBasicParsing -ErrorAction Stop
  } catch {
    $response = $_.Exception.Response
    if ($null -eq $response) { return $null }
    if ($_.ErrorDetails -and $_.ErrorDetails.Message) {
      try { return $_.ErrorDetails.Message | ConvertFrom-Json } catch { Write-Verbose 'the error is not JSON' }
    }
    return [pscustomobject]@{ ok = $false; error_code = [int]$response.StatusCode; description = '' }
  }
}

function Read-Token {
  Step 'Your Telegram bot'
  Note '1. In Telegram, open @BotFather and send /newbot.'
  Note '2. Give the bot a name, then a username that ends in "bot".'
  Note '3. BotFather answers with a token like 123456789:AAH4k... Copy it.'
  Note ''
  while ($true) {
    $script:Token = (Ask-Secret 'Paste the token here (it stays hidden)') -replace '\s', ''
    if ($script:Token -notmatch '^[0-9]{5,}:[A-Za-z0-9_-]{30,}$') {
      Warn 'That does not look like a bot token. Try again.'
      continue
    }
    $me = Invoke-Telegram 'getMe'
    if ($null -eq $me) { Fail 'Could not reach api.telegram.org. Check the internet connection.' }
    if ($me.ok) {
      $script:BotUsername = $me.result.username
      Ok "Found your bot: @$($script:BotUsername)"
      return
    }
    Warn 'Telegram does not accept this token. Copy it again from @BotFather.'
  }
}

function Find-User {
  Step 'Who may use the bot'
  $updates = Invoke-Telegram 'getUpdates' 'offset=-1&timeout=0'
  if ($updates -and -not $updates.ok -and $updates.error_code -eq 409) {
    if ("$($updates.description)" -match 'webhook') {
      Invoke-Telegram 'deleteWebhook' | Out-Null
    } else {
      Fail 'Another program is using this bot right now. Stop it, or make a new bot, and run this script again.'
    }
  }
  # only a message sent from now on counts
  $offset = 0
  if ($updates -and $updates.ok) {
    foreach ($update in @($updates.result)) { $offset = [int64]$update.update_id + 1 }
  }

  Note "Open https://t.me/$($script:BotUsername) in Telegram and press Start (or send /start)."
  Write-Host -NoNewline 'Waiting for your message'
  $deadline = (Get-Date).AddMinutes(10)
  while ((Get-Date) -lt $deadline) {
    $query = "offset=$offset&limit=1&timeout=30&allowed_updates=%5B%22message%22%5D"
    $updates = Invoke-Telegram 'getUpdates' $query
    $list = @()
    if ($updates -and $updates.ok) { $list = @($updates.result) }
    if ($list.Count -eq 0) {
      Write-Host -NoNewline '.'
      # a long poll that ends at once means Telegram could not be reached
      if (-not ($updates -and $updates.ok)) { Start-Sleep -Seconds 3 }
      continue
    }
    $update = $list[0]
    $offset = [int64]$update.update_id + 1
    $message = $update.message
    if (-not $message -or $message.chat.type -ne 'private') { continue }
    $who = ''
    if ($message.from.username) { $who = "@$($message.from.username), " }
    Write-Host ''
    if (Confirm-Choice "A message came from ${who}user ID $($message.from.id). Is that you?") {
      $script:UserId = "$($message.from.id)"
      break
    }
    Write-Host -NoNewline 'Waiting for your message'
  }
  if (-not $script:UserId) { Fail 'No message came in 10 minutes. Run this script again when you are ready.' }
  # mark it as read, so the bot does not answer this /start again
  Invoke-Telegram 'getUpdates' "offset=$offset&timeout=0" | Out-Null
  Ok "Only you (ID $($script:UserId)) can use the bot. Others are ignored."
}

function Read-Language {
  Step 'Language'
  Note '  1) English'
  Note '  2) Persian (Farsi)'
  $answer = Ask "Language of the bot's messages" '1'
  if ($answer -match '^(2|[Ff])') { $script:Language = 'fa' } else { $script:Language = 'en' }
}

function Write-Settings {
  Write-EnvFile @(
    '# agented-lite settings, written by setup.ps1. .env.example lists all of them.',
    "TELEGRAM_BOT_TOKEN=$($script:Token)",
    "TELEGRAM_ALLOWED_USERS=$($script:UserId)",
    "BOT_LANGUAGE=$($script:Language)"
  )
  Ok 'Saved the settings in .env'
}

# ---------- Claude Code ----------

function Test-SignedIn {
  docker compose run --rm --no-deps -T bot claude auth status *> $null
  return $LASTEXITCODE -eq 0
}

function Invoke-Login {
  Step 'Signing Claude Code in'
  if (Get-EnvValue 'ANTHROPIC_API_KEY') {
    Ok 'Claude Code uses the API key in .env.'
    Note 'To sign in with your Claude account instead, delete ANTHROPIC_API_KEY from .env and run .\setup.ps1 login.'
    return
  }
  Note '  1) With your Claude account: a Pro, Max, Team or Enterprise plan (recommended)'
  Note '  2) With an Anthropic API key: pay for what you use (console.anthropic.com)'
  if ((Ask 'How should Claude Code sign in?' '1') -eq '2') {
    $key = (Ask-Secret 'Paste the API key here (it stays hidden)') -replace '\s', ''
    if (-not $key) { Fail 'No key was given. Run .\setup.ps1 login to try again.' }
    if (-not $key.StartsWith('sk-ant-')) { Warn 'That does not look like an Anthropic API key; saved anyway.' }
    Add-EnvLine "ANTHROPIC_API_KEY=$key"
    Ok 'Saved the API key in .env'
    return
  }
  Note ''
  Note 'Claude Code shows a link. Open it in your browser, sign in, then paste the code'
  Note 'you get back here. If the link looks broken, make this window wider and run'
  Note '.\setup.ps1 login again.'
  Note ''
  docker compose run --rm -it bot claude auth login
  if (Test-SignedIn) { Ok 'Claude Code is signed in.' }
  else { Fail 'Claude Code is not signed in yet. Run .\setup.ps1 login to try again.' }
}

# ---------- the bot ----------

function Start-Bot {
  Step 'Starting the bot'
  $since = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
  docker compose up -d --remove-orphans
  if ($LASTEXITCODE -ne 0) { Fail 'Docker could not start the bot. See the messages above.' }
  $deadline = (Get-Date).AddMinutes(2)
  while ((Get-Date) -lt $deadline) {
    $logs = docker compose logs --no-color --since $since bot 2>&1 | Out-String
    if ($logs -match 'bot started') {
      Ok 'The bot is running.'
      return
    }
    Start-Sleep -Seconds 2
  }
  docker compose logs --no-color --since $since bot
  Fail 'The bot did not start; its log is above. Fix the problem and run .\setup.ps1 again.'
}

function Invoke-Setup {
  Write-Host ''
  Write-Host 'agented-lite - Claude Code from your Telegram' -ForegroundColor White
  Assert-Docker
  # a bot that is already running would take the messages this setup waits for
  if (Test-Path $EnvFile) { docker compose stop *> $null }

  if ((Get-EnvValue 'TELEGRAM_BOT_TOKEN') -and
      (Confirm-Choice 'Settings from an earlier setup are in .env. Keep them?')) {
    $script:Token = Get-EnvValue 'TELEGRAM_BOT_TOKEN'
    $me = Invoke-Telegram 'getMe'
    if ($me -and $me.ok) { $script:BotUsername = $me.result.username }
  } else {
    Read-Token
    Find-User
    Read-Language
    Write-Settings
  }
  New-Item -ItemType Directory -Force -Path (Get-WorkspacePath) | Out-Null

  Step 'Building the bot (the first time takes a few minutes)'
  docker compose build
  if ($LASTEXITCODE -ne 0) { Fail 'The build failed. See the messages above.' }
  if ((Get-EnvValue 'ANTHROPIC_API_KEY') -or (Test-SignedIn)) { Ok 'Claude Code is signed in.' }
  else { Invoke-Login }
  Start-Bot

  $bot = $script:BotUsername
  if (-not $bot) { $bot = 'your_bot' }
  Write-Host ''
  Write-Host 'All set!' -ForegroundColor Green
  Note "Open https://t.me/$bot and send your bot a task."
  Note "Claude works in this folder: $(Get-WorkspacePath)"
  Note ''
  Note '  .\setup.ps1 logs     see what the bot is doing'
  Note '  .\setup.ps1 update   get the newest agented-lite and Claude Code'
  Note '  .\setup.ps1 login    sign Claude Code in again'
  Note '  .\setup.ps1 stop     stop the bot (start: .\setup.ps1 start)'
}

function Invoke-Update {
  Step 'Getting the newest agented-lite'
  if ((Test-Path (Join-Path $PSScriptRoot '.git')) -and (Get-Command git -ErrorAction SilentlyContinue)) {
    git pull --ff-only
    if ($LASTEXITCODE -ne 0) { Warn 'git could not update this folder (local changes?). Keeping this version.' }
  } else {
    $zip = Join-Path $env:TEMP 'agented-lite.zip'
    $unpacked = Join-Path $env:TEMP 'agented-lite-update'
    try {
      $url = "https://codeload.github.com/$Repo/zip/refs/heads/main"
      Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing -ErrorAction Stop
      if (Test-Path $unpacked) { Remove-Item -Recurse -Force $unpacked -ErrorAction Stop }
      Expand-Archive -Path $zip -DestinationPath $unpacked -Force -ErrorAction Stop
      $source = Get-ChildItem $unpacked | Select-Object -First 1
      Copy-Item -Path (Join-Path $source.FullName '*') -Destination $PSScriptRoot -Recurse -Force -ErrorAction Stop
    } catch {
      Warn 'Could not download the new version. Keeping this one.'
    }
  }
  # the new script does the rest
  $shell = (Get-Process -Id $PID).Path
  & $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'setup.ps1') rebuild
  exit $LASTEXITCODE
}

function Invoke-Rebuild {
  Assert-Docker
  Step 'Building with the newest Claude Code'
  $refresh = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
  docker compose build --pull --build-arg "CLAUDE_CODE_REFRESH=$refresh"
  if ($LASTEXITCODE -ne 0) { Fail 'The build failed. See the messages above.' }
  Start-Bot
}

function Invoke-Uninstall {
  Assert-Docker
  if (-not (Confirm-Choice "Remove the bot, Claude Code's sign-in and its conversations? Your workspace folder and .env stay." 'n')) {
    exit 0
  }
  docker compose down --volumes --rmi local
  Ok "Removed. Your files are still in $(Get-WorkspacePath). Delete this folder to remove the rest."
}

function Show-Usage {
  $lines = Get-Content $PSCommandPath
  $lines[1..9] | ForEach-Object { Write-Host $_ }
}

# The tests load the functions only.
if ($env:AGENTED_LITE_SOURCE_ONLY) { return }

switch ($Command) {
  '' { Invoke-Setup }
  'login' {
    if (-not (Test-Path $EnvFile)) { Fail 'Run .\setup.ps1 first.' }
    Assert-Docker
    Invoke-Login
  }
  'update' { Invoke-Update }
  'rebuild' { Invoke-Rebuild }
  'logs' {
    Assert-Docker
    docker compose logs -f --tail 100 bot
  }
  'stop' {
    Assert-Docker
    docker compose stop
    Ok 'Stopped.'
  }
  'start' {
    Assert-Docker
    Start-Bot
  }
  'uninstall' { Invoke-Uninstall }
  { $_ -in 'help', '-h', '--help' } { Show-Usage }
  default {
    Show-Usage
    exit 1
  }
}
