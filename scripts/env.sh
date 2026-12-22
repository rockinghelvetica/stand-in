# Source this (bash or zsh) before working: source scripts/env.sh
. .venv/bin/activate
if [ "$(uname)" = Darwin ]; then
  export DRJIT_LIBLLVM_PATH="${DRJIT_LIBLLVM_PATH:-$(brew --prefix llvm)/lib/libLLVM.dylib}"
fi
