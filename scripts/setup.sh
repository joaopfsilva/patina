#!/usr/bin/env bash
#
# Patina setup script
# --------------------
# Installs everything needed to run Patina from a fresh clone, then (optionally)
# starts the web app or builds the native macOS app.
#
#   ./scripts/setup.sh            # install deps, print next steps
#   ./scripts/setup.sh --run      # install deps, then start the web dev server
#   ./scripts/setup.sh --build    # install deps, then build the web bundle (-> dist/)
#   ./scripts/setup.sh --native   # also set up the native macOS toolchain (Rust + Xcode CLI tools)
#   ./scripts/setup.sh --native --build   # set up native toolchain, then build the .app/.dmg
#
# Flags can be combined. The script never installs Node for you (too many setups
# to do it safely) — it checks the version and points you at a fix if it's missing.

set -euo pipefail

# ---- pretty output --------------------------------------------------------
if [ -t 1 ]; then
  BOLD="$(printf '\033[1m')"; GREEN="$(printf '\033[32m')"
  YELLOW="$(printf '\033[33m')"; RED="$(printf '\033[31m')"; RESET="$(printf '\033[0m')"
else
  BOLD=""; GREEN=""; YELLOW=""; RED=""; RESET=""
fi
info()  { printf "%s==>%s %s\n" "$BOLD" "$RESET" "$*"; }
ok()    { printf "%s  ok%s %s\n" "$GREEN" "$RESET" "$*"; }
warn()  { printf "%swarn%s %s\n" "$YELLOW" "$RESET" "$*"; }
fail()  { printf "%s fail%s %s\n" "$RED" "$RESET" "$*" >&2; exit 1; }
have()  { command -v "$1" >/dev/null 2>&1; }

# ---- args -----------------------------------------------------------------
DO_RUN=0; DO_BUILD=0; DO_NATIVE=0
for arg in "$@"; do
  case "$arg" in
    --run)    DO_RUN=1 ;;
    --build)  DO_BUILD=1 ;;
    --native) DO_NATIVE=1 ;;
    -h|--help)
      cat <<'USAGE'
Patina setup script — install deps from a fresh clone, then optionally run/build.

Usage: ./scripts/setup.sh [options]

  (no flags)            install dependencies, then print next steps
  --run                 install, then start the web dev server (http://localhost:5173)
  --build               install, then build the static web bundle (-> dist/)
  --native              also set up the native macOS toolchain (Rust + Xcode CLI tools)
  --native --run        set up native, then open the native macOS window
  --native --build      set up native, then build the native .app / .dmg
  -h, --help            show this help

Flags can be combined. The script never installs Node for you — it checks the
version and points you at a fix (see .nvmrc) if it's missing or too old.
USAGE
      exit 0 ;;
    *) fail "unknown option: $arg (try --help)" ;;
  esac
done

# Run from the repo root regardless of where the script was invoked from.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR/.."

REQUIRED_NODE_MAJOR=20

# ---- 1. Node --------------------------------------------------------------
info "Checking Node.js (need ${REQUIRED_NODE_MAJOR}+)"
if ! have node; then
  fail "Node.js not found. Install Node ${REQUIRED_NODE_MAJOR}+ from https://nodejs.org
       (or use nvm: 'nvm install' picks up the version in .nvmrc), then re-run this script."
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt "$REQUIRED_NODE_MAJOR" ]; then
  fail "Node $(node -v) is too old. Please install Node ${REQUIRED_NODE_MAJOR}+ (see .nvmrc), then re-run."
fi
ok "Node $(node -v)"

# ---- 2. pnpm --------------------------------------------------------------
info "Checking pnpm"
if ! have pnpm; then
  if have corepack; then
    info "Enabling pnpm via corepack"
    corepack enable >/dev/null 2>&1 || warn "corepack enable needed elevated permissions; you may have to run 'sudo corepack enable'"
    corepack prepare pnpm@latest --activate >/dev/null 2>&1 || true
  fi
fi
if ! have pnpm; then
  fail "pnpm not found. Enable it with 'corepack enable' (ships with Node ${REQUIRED_NODE_MAJOR}+),
       or install it from https://pnpm.io/installation, then re-run."
fi
ok "pnpm $(pnpm -v)"

# ---- 3. JS dependencies ---------------------------------------------------
info "Installing JavaScript dependencies (pnpm install)"
pnpm install
ok "dependencies installed"

# ---- 4. Native toolchain (optional) --------------------------------------
if [ "$DO_NATIVE" -eq 1 ]; then
  OS="$(uname -s)"
  if [ "$OS" != "Darwin" ]; then
    warn "The native app currently targets macOS only (Tauri bundle = .app/.dmg)."
    warn "On $OS you can still run and build the web app; skipping native toolchain setup."
    DO_NATIVE=0
  else
    info "Setting up the native macOS toolchain"

    # Xcode command-line tools
    if xcode-select -p >/dev/null 2>&1; then
      ok "Xcode command-line tools present"
    else
      warn "Xcode command-line tools missing — launching the installer (a GUI window will open)."
      xcode-select --install || true
      fail "Finish the Xcode command-line tools install, then re-run: ./scripts/setup.sh --native"
    fi

    # Rust toolchain
    if have cargo; then
      ok "Rust $(rustc --version 2>/dev/null || echo present)"
    else
      warn "Rust not found. It's needed for the native build."
      printf "Install Rust now via rustup? [y/N] "
      read -r reply
      case "$reply" in
        [yY]*)
          curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
          # shellcheck disable=SC1091
          . "$HOME/.cargo/env"
          ok "Rust $(rustc --version 2>/dev/null || echo installed)" ;;
        *)
          fail "Rust is required for --native. Install from https://rustup.rs, then re-run." ;;
      esac
    fi
    ok "native toolchain ready"
  fi
fi

# ---- 5. Run / build -------------------------------------------------------
echo
if [ "$DO_NATIVE" -eq 1 ] && [ "$DO_BUILD" -eq 1 ]; then
  info "Building the native macOS app (pnpm tauri:build)"
  warn "The .dmg step needs a desktop session; if it fails, the .app is still under src-tauri/target/release/bundle/macos/"
  pnpm tauri:build
elif [ "$DO_NATIVE" -eq 1 ] && [ "$DO_RUN" -eq 1 ]; then
  info "Starting the native macOS window (pnpm tauri:dev)"
  pnpm tauri:dev
elif [ "$DO_BUILD" -eq 1 ]; then
  info "Building the web bundle (pnpm build -> dist/)"
  pnpm build
  ok "Web bundle built in ./dist — serve it with any static host (see deploy/README.md), or 'pnpm preview'."
elif [ "$DO_RUN" -eq 1 ]; then
  info "Starting the web dev server (pnpm dev -> http://localhost:5173)"
  pnpm dev
else
  info "Setup complete. Next steps:"
  printf "  %spnpm dev%s          start the web app at http://localhost:5173\n" "$BOLD" "$RESET"
  printf "  %spnpm build%s        build the static web bundle into ./dist\n" "$BOLD" "$RESET"
  if [ "$DO_NATIVE" -eq 1 ]; then
    printf "  %spnpm tauri:dev%s    open the native macOS window\n" "$BOLD" "$RESET"
    printf "  %spnpm tauri:build%s  build the native .app / .dmg\n" "$BOLD" "$RESET"
  else
    printf "  %s./scripts/setup.sh --native%s  set up the native macOS build (Rust + Xcode CLI tools)\n" "$BOLD" "$RESET"
  fi
fi
