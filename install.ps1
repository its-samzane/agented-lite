# Downloads agented-lite into your user folder (agented-lite) and runs its setup:
#   irm https://raw.githubusercontent.com/its-samzane/agented-lite/main/install.ps1 | iex
# Set AGENTED_LITE_DIR to use another folder.
& {
  $ErrorActionPreference = 'Stop'
  [Net.ServicePointManager]::SecurityProtocol =
    [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $repo = 'its-samzane/agented-lite'
  $dir = $env:AGENTED_LITE_DIR
  if (-not $dir) { $dir = Join-Path $HOME 'agented-lite' }

  if (Test-Path (Join-Path $dir '.git')) {
    git -C $dir pull --ff-only
  } elseif (Test-Path (Join-Path $dir 'setup.ps1')) {
    Write-Host "Using the copy in $dir."
  } elseif (Get-Command git -ErrorAction SilentlyContinue) {
    git clone --depth 1 "https://github.com/$repo.git" $dir
  } else {
    $zip = Join-Path $env:TEMP 'agented-lite.zip'
    $unpacked = Join-Path $env:TEMP 'agented-lite-download'
    Invoke-WebRequest "https://codeload.github.com/$repo/zip/refs/heads/main" -OutFile $zip -UseBasicParsing
    if (Test-Path $unpacked) { Remove-Item -Recurse -Force $unpacked }
    Expand-Archive -Path $zip -DestinationPath $unpacked -Force
    Move-Item -Path (Get-ChildItem $unpacked | Select-Object -First 1).FullName -Destination $dir
  }

  $shell = (Get-Process -Id $PID).Path
  & $shell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $dir 'setup.ps1')
}
