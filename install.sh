#!/usr/bin/env bash
# Downloads agented-lite into ~/agented-lite and runs its setup:
#   curl -fsSL https://raw.githubusercontent.com/its-samzane/agented-lite/main/install.sh | bash
# Set AGENTED_LITE_DIR to use another folder.
set -euo pipefail

repo="its-samzane/agented-lite"
dir="${AGENTED_LITE_DIR:-$HOME/agented-lite}"

if [ -d "$dir/.git" ]; then
  git -C "$dir" pull --ff-only || echo "Could not update $dir with git; using it as it is."
elif [ -f "$dir/setup.sh" ]; then
  echo "Using the copy in $dir."
elif command -v git >/dev/null 2>&1; then
  git clone --depth 1 "https://github.com/$repo.git" "$dir"
else
  mkdir -p "$dir"
  curl -fsSL "https://codeload.github.com/$repo/tar.gz/refs/heads/main" |
    tar -xz --strip-components=1 -C "$dir"
fi

cd "$dir"
exec bash ./setup.sh </dev/tty
