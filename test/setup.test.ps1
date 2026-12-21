# Tests for the parts of setup.ps1 that need neither Docker nor Telegram. CI runs them with
# Windows PowerShell 5.1 and PowerShell 7.
$ErrorActionPreference = 'Stop'
$work = Join-Path ([IO.Path]::GetTempPath()) ('agented-lite-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $work | Out-Null
Copy-Item (Join-Path $PSScriptRoot '..\setup.ps1') $work
$env:AGENTED_LITE_SOURCE_ONLY = '1'
. (Join-Path $work 'setup.ps1')
$ErrorActionPreference = 'Stop'

$script:failures = 0
function Check($name, $expected, $actual) {
  if ("$expected" -ceq "$actual") {
    Write-Host "ok    $name"
  } else {
    Write-Host "FAIL  ${name}: expected [$expected], got [$actual]"
    $script:failures++
  }
}

Write-EnvFile @('# settings', 'TELEGRAM_BOT_TOKEN=123:abc', 'BOT_LANGUAGE=fa')
Add-EnvLine 'ANTHROPIC_API_KEY=sk-ant-x'
$bytes = [IO.File]::ReadAllBytes((Join-Path $work '.env'))
Check 'no byte order mark' 35 $bytes[0]
Check 'no CR in line ends' $false ([Text.Encoding]::UTF8.GetString($bytes).Contains("`r"))
Check 'token' '123:abc' (Get-EnvValue 'TELEGRAM_BOT_TOKEN')
Check 'language' 'fa' (Get-EnvValue 'BOT_LANGUAGE')
Check 'added line' 'sk-ant-x' (Get-EnvValue 'ANTHROPIC_API_KEY')
Check 'a missing value' '' (Get-EnvValue 'NOTHING')
Check 'default workspace' './workspace' (Get-WorkspacePath)

Set-Location $PSScriptRoot
Remove-Item -Recurse -Force $work
if ($script:failures -gt 0) { exit 1 }
