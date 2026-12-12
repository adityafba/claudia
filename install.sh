#!/usr/bin/env bash
# =============================================================================
#  Claudia installer — Mac mini (Apple Silicon)
#
#  curl -fsSL https://raw.githubusercontent.com/<org>/claudia/main/install.sh | bash
#
#  Idempoten: aman dijalankan ulang. Setiap langkah dicek dulu sebelum dikerjakan.
#  Log lengkap: ~/claudia/logs/install.log
#
#  Variabel opsional:
#    CLAUDIA_REPO   URL git repo Claudia   (default: https://github.com/claudia-dev/claudia.git)
#    CLAUDIA_REF    branch/tag             (default: main)
#    CLAUDIA_HOME   folder data            (default: ~/claudia)
#    CLAUDIA_SKIP_PMSET=1   jangan ubah pengaturan tidur Mac
#    CLAUDIA_NONINTERACTIVE=1  jangan menunggu langkah manual (untuk uji otomatis)
# =============================================================================
set -Eeuo pipefail

CLAUDIA_REPO="${CLAUDIA_REPO:-https://github.com/claudia-dev/claudia.git}"
CLAUDIA_REF="${CLAUDIA_REF:-main}"
CLAUDIA_HOME="${CLAUDIA_HOME:-$HOME/claudia}"
APP="$CLAUDIA_HOME/app"
LOG_DIR="$CLAUDIA_HOME/logs"
LOG="$LOG_DIR/install.log"
NODE_MAJOR=22
STARTED=$(date +%s)

mkdir -p "$LOG_DIR"
exec > >(tee -a "$LOG") 2>&1

bold() { printf "\033[1m%s\033[0m\n" "$*"; }
ok()   { printf "\033[32m✔\033[0m %s\n" "$*"; }
info() { printf "\033[36m→\033[0m %s\n" "$*"; }
warn() { printf "\033[33m!\033[0m %s\n" "$*"; }
fail() { printf "\033[31m✖ %s\033[0m\n" "$*"; exit 1; }
trap 'fail "Gagal di baris $LINENO. Lihat $LOG lalu jalankan installer lagi (aman diulang)."' ERR

pause_for() {
  # Langkah manual: tunggu pemilik menekan Enter (kecuali mode non-interaktif).
  if [[ "${CLAUDIA_NONINTERACTIVE:-0}" == "1" || ! -t 0 && ! -e /dev/tty ]]; then
    warn "Langkah manual dilewati (non-interaktif): $1"
    return 0
  fi
  printf "\n\033[1;33m[LANGKAH MANUAL]\033[0m %s\nTekan Enter setelah selesai… " "$1"
  read -r _ < /dev/tty || true
}

step() { echo; bold "[$1/12] $2"; echo "$(date '+%F %T') langkah $1: $2" >> "$LOG"; }

# -----------------------------------------------------------------------------
step 1 "Cek sistem"
[[ "$(uname -s)" == "Darwin" ]] || fail "Installer ini untuk macOS. (Di Linux: lihat README bagian pengembangan.)"
ARCH="$(uname -m)"
[[ "$ARCH" == "arm64" ]] || warn "Arsitektur $ARCH. Claudia diuji di Apple Silicon (arm64)."
MACOS="$(sw_vers -productVersion)"
[[ "${MACOS%%.*}" -ge 14 ]] || fail "macOS $MACOS terlalu lama. Minimal macOS 14 Sonoma."
FREE_GB=$(df -g "$HOME" | awk 'NR==2 {print $4}')
[[ "$FREE_GB" -ge 20 ]] || fail "Ruang disk kosong ${FREE_GB} GB. Butuh minimal 20 GB."
curl -fsS --max-time 10 https://registry.npmjs.org/ > /dev/null || fail "Tidak ada koneksi internet ke registry npm."
ok "macOS $MACOS, $ARCH, ${FREE_GB} GB kosong, internet tersedia"

# -----------------------------------------------------------------------------
step 2 "Fondasi: Xcode CLT, Homebrew, Node, pnpm, git, Chrome"
if ! xcode-select -p >/dev/null 2>&1; then
  info "Memasang Xcode Command Line Tools (jendela pemasangan akan muncul)…"
  xcode-select --install || true
  pause_for "Selesaikan pemasangan Command Line Tools di jendela yang muncul."
  xcode-select -p >/dev/null 2>&1 || fail "Command Line Tools belum terpasang."
fi
ok "Xcode Command Line Tools"

if ! command -v brew >/dev/null 2>&1; then
  info "Memasang Homebrew…"
  NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
fi
eval "$(/opt/homebrew/bin/brew shellenv 2>/dev/null || /usr/local/bin/brew shellenv)"
grep -q 'brew shellenv' "$HOME/.zprofile" 2>/dev/null || echo 'eval "$(/opt/homebrew/bin/brew shellenv)"' >> "$HOME/.zprofile"
ok "Homebrew $(brew --version | head -1 | awk '{print $2}')"

brew list git >/dev/null 2>&1 || brew install git
brew list fnm >/dev/null 2>&1 || brew install fnm
brew list poppler >/dev/null 2>&1 || brew install poppler   # pdftotext untuk knowledge
eval "$(fnm env --shell bash)"
grep -q 'fnm env' "$HOME/.zprofile" 2>/dev/null || echo 'eval "$(fnm env --use-on-cd --shell zsh)"' >> "$HOME/.zprofile"
fnm install "$NODE_MAJOR" >/dev/null
fnm default "$NODE_MAJOR"
fnm use "$NODE_MAJOR" >/dev/null
NODE_BIN="$(fnm exec --using="$NODE_MAJOR" which node)"
export PATH="$(dirname "$NODE_BIN"):$PATH"
ok "Node $(node -v)"

# pnpm dikunci ke versi di package.json ("packageManager"). Jangan memakai pnpm global apa adanya:
# versi lain bisa menolak atau menulis ulang pnpm-lock.yaml.
PNPM_VERSION="10.28.0"
pnpm_run() {
  if command -v corepack >/dev/null 2>&1; then
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 corepack pnpm "$@"
  else
    npx -y "pnpm@$PNPM_VERSION" "$@"
  fi
}
ok "pnpm siap (versi dikunci per proyek lewat corepack)"

if [[ ! -d "/Applications/Google Chrome.app" ]]; then
  brew install --cask google-chrome
fi
ok "Google Chrome"

# -----------------------------------------------------------------------------
step 3 "Claude Code"
export PATH="$HOME/.local/bin:$HOME/.claude/local:$PATH"
if ! command -v claude >/dev/null 2>&1; then
  info "Memasang Claude Code (installer resmi)…"
  curl -fsSL https://claude.ai/install.sh | bash
  export PATH="$HOME/.local/bin:$PATH"
fi
command -v claude >/dev/null || fail "Claude Code tidak ditemukan setelah dipasang."
ok "$(claude --version 2>/dev/null | head -1)"

# -----------------------------------------------------------------------------
step 4 "Login akun Claude (langganan Pro/Max)"
claude_logged_in() {
  [[ -f "$HOME/.claude/.credentials.json" ]] && return 0
  security find-generic-password -s "Claude Code-credentials" >/dev/null 2>&1
}
if claude_logged_in; then
  ok "Sudah login"
else
  info "Buka jendela Terminal BARU, jalankan:  claude"
  info "Pilih login dengan akun Claude (Pro/Max), selesaikan di browser, lalu ketik /exit."
  pause_for "Login Claude Code dengan akun langgananmu."
  claude_logged_in && ok "Login terdeteksi" || warn "Login belum terdeteksi. Bisa dilanjutkan nanti; doctor akan mengingatkan."
fi

# -----------------------------------------------------------------------------
step 5 "Kode Claudia"
mkdir -p "$CLAUDIA_HOME"
if [[ -d "$APP/.git" ]]; then
  info "Memperbarui kode yang ada…"
  git -C "$APP" fetch --quiet origin
  git -C "$APP" checkout --quiet "$CLAUDIA_REF"
  git -C "$APP" pull --ff-only --quiet || warn "Tidak bisa fast-forward; memakai versi yang ada."
elif [[ -n "${CLAUDIA_LOCAL_SRC:-}" ]]; then
  info "Menyalin dari $CLAUDIA_LOCAL_SRC…"
  rsync -a --exclude node_modules --exclude .next --exclude dist "$CLAUDIA_LOCAL_SRC/" "$APP/"
else
  git clone --quiet --branch "$CLAUDIA_REF" "$CLAUDIA_REPO" "$APP"
fi
cd "$APP"
PNPM_VERSION="$(node -p "(require('./package.json').packageManager||'pnpm@$PNPM_VERSION').split('@')[1]")"
pnpm_run install --frozen-lockfile
pnpm_run build
ok "Claudia $(node -p "require('./package.json').version") dibangun"

# Shim perintah `claudia` di PATH
mkdir -p "$HOME/.local/bin"
cat > "$HOME/.local/bin/claudia" <<SHIM
#!/bin/sh
export CLAUDIA_HOME="$CLAUDIA_HOME"
export CLAUDIA_APP_ROOT="$APP"
exec "$NODE_BIN" "$APP/apps/cli/dist/main.js" "\$@"
SHIM
chmod +x "$HOME/.local/bin/claudia"
grep -q '.local/bin' "$HOME/.zprofile" 2>/dev/null || echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.zprofile"
export CLAUDIA_APP_ROOT="$APP"
claudia init
ok "Perintah 'claudia' tersedia"

# -----------------------------------------------------------------------------
step 6 "Plugin Claude Code: claude-mem, Superpowers, Caveman"
claudia plugins || warn "Sebagian plugin gagal. Ulangi nanti: claudia plugins"

# -----------------------------------------------------------------------------
step 7 "Playwright MCP (browser untuk agent)"
npx -y @playwright/mcp@0.0.87 --help >/dev/null 2>&1 && ok "Playwright MCP siap (memakai Google Chrome)" || warn "Playwright MCP belum bisa diunduh; dicoba lagi saat run pertama."

# -----------------------------------------------------------------------------
step 8 "Mac sebagai server (tidak tidur, hidup lagi setelah listrik padam)"
if [[ "${CLAUDIA_SKIP_PMSET:-0}" != "1" ]]; then
  info "Butuh password admin Mac untuk pengaturan daya."
  sudo pmset -a sleep 0 disksleep 0 displaysleep 15 autorestart 1 womp 1 || warn "pmset gagal; atur manual di System Settings → Energy."
  ok "Pengaturan daya diterapkan"
fi
fdesetup status 2>/dev/null | grep -q "On" && ok "FileVault aktif" || warn "FileVault mati. Disarankan: System Settings → Privacy & Security → FileVault."

# -----------------------------------------------------------------------------
step 9 "Izin macOS (Accessibility, Screen Recording, Screen Sharing)"
info "Membuka System Settings…"
open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility" 2>/dev/null || true
cat <<'TXT'
  1. Privacy & Security → Accessibility: aktifkan untuk Terminal (dan aplikasi terminal lain yang dipakai).
  2. Privacy & Security → Screen & System Audio Recording: aktifkan untuk Terminal.
  3. General → Sharing → Screen Sharing: ON (untuk login situs dari jarak jauh).
TXT
pause_for "Berikan tiga izin di atas."

# -----------------------------------------------------------------------------
step 10 "Remote dengan Tailscale"
if [[ ! -d "/Applications/Tailscale.app" ]]; then
  brew install --cask tailscale
fi
open -a Tailscale 2>/dev/null || true
pause_for "Login di aplikasi Tailscale (ikon di menu bar)."
TS=/Applications/Tailscale.app/Contents/MacOS/Tailscale
if "$TS" status >/dev/null 2>&1; then
  "$TS" serve --bg --https=443 http://127.0.0.1:3737 >/dev/null 2>&1 || warn "tailscale serve gagal; web UI tetap bisa diakses di Mac mini."
  TS_NAME=$("$TS" status --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).Self.DNSName.replace(/\.$/,""))}catch{}})')
  ok "Tailscale aktif${TS_NAME:+ — https://$TS_NAME}"
else
  warn "Tailscale belum login. Ulangi installer setelah login, atau jalankan: tailscale serve --bg 3737"
fi

# -----------------------------------------------------------------------------
step 11 "Layanan latar belakang (launchd)"
claudia service install
sleep 3
curl -fsS --max-time 5 http://127.0.0.1:3738/api/health >/dev/null && ok "Daemon berjalan" || warn "Daemon belum merespons; lihat: claudia logs"

# -----------------------------------------------------------------------------
step 12 "Pemeriksaan akhir"
claudia doctor --quick || true
ELAPSED=$(( ($(date +%s) - STARTED) / 60 ))
echo
bold "Selesai dalam ${ELAPSED} menit."
echo "Buka web UI:  http://localhost:3737   ${TS_NAME:+(dari HP/laptop: https://$TS_NAME)}"
echo "Langkah berikutnya: buat PIN → atur kanal chat → mulai interview."
open "http://localhost:3737" 2>/dev/null || true
