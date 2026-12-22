#!/usr/bin/env bash
# Sets up a local GNM: pinned clone in vendor/gnm, Python 3.12 env in .venv.
# Usage: scripts/setup.sh    (macOS or Linux; safe to re-run)
set -euo pipefail
cd "$(dirname "$0")/.."

# GNM is days old and moving daily, so pin it. Bump deliberately.
GNM_REF="${GNM_REF:-69a73d4}"

command -v uv >/dev/null || { echo "Missing uv: https://docs.astral.sh/uv/ (macOS: brew install uv)"; exit 1; }
command -v ffmpeg >/dev/null || echo "Warning: no ffmpeg; the video examples need it (macOS: brew install ffmpeg)"
if [ "$(uname)" = Darwin ] && [ ! -e "${DRJIT_LIBLLVM_PATH:-$(brew --prefix llvm 2>/dev/null)/lib/libLLVM.dylib}" ]; then
  echo "Warning: no LLVM; Mitsuba rendering needs it (brew install llvm)"
fi

[ -d vendor/gnm/.git ] || git clone https://github.com/google/GNM.git vendor/gnm
git -C vendor/gnm cat-file -e "$GNM_REF^{commit}" 2>/dev/null || git -C vendor/gnm fetch origin
git -C vendor/gnm checkout -q --detach "$GNM_REF"

[ -d .venv ] || uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -e "vendor/gnm[predict-all]" pytest

echo "Ready. Next: source scripts/env.sh"
