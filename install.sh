#!/usr/bin/env bash
# =============================================================================
#  Claudia installer — Mac mini (Apple Silicon)
#
#  curl -fsSL https://raw.githubusercontent.com/adityafba/claudia/main/install.sh | bash
#
#  Idempoten: aman dijalankan ulang. Setiap langkah dicek dulu sebelum dikerjakan.
#  Log lengkap: ~/claudia/logs/install.log
#
#  Variabel opsional:
#    CLAUDIA_REPO   URL git repo Claudia   (default: https://github.com/adityafba/claudia.git)
#    CLAUDIA_REF    branch/tag             (default: main)
#    CLAUDIA_HOME   folder data            (default: ~/claudia)
#    CLAUDIA_COBA=1         mode coba: jangan ubah pengaturan tidur Mac, jangan pasang plugin
#                           Claude Code global, jangan atur tailscale serve, jangan pasang
#                           Google Chrome/Tailscale (hanya peringatan). Cocok untuk mencoba di
#                           Mac yang dipakai sehari-hari.
#    CLAUDIA_SKIP_PMSET=1   jangan ubah pengaturan tidur Mac
#    CLAUDIA_SKIP_PLUGINS=1 jangan pasang plugin Claude Code global (claude-mem, superpowers, caveman)
#    CLAUDIA_SKIP_TAILSCALE=1  lewati langkah Tailscale (aplikasi dan tailscale serve)
#    CLAUDIA_NONINTERACTIVE=1  jangan menunggu langkah manual (untuk uji otomatis)
#    CLAUDIA_SKIP_BUILD=1   KHUSUS UJI: lewati pnpm install/build (scripts uji installer)
#    CLAUDIA_APPS_DIR       KHUSUS UJI: pengganti /Applications
#
#  Semua yang DITAMBAH atau DIUBAH installer dicatat di ~/claudia/.install-manifest.json
#  (beserta nilai sebelumnya). `claudia uninstall --bersih` memakainya untuk mengembalikan Mac
#  seperti semula tanpa menyentuh apa pun yang sudah ada sebelum Claudia.
# =============================================================================
set -Eeuo pipefail

CLAUDIA_REPO="${CLAUDIA_REPO:-https://github.com/adityafba/claudia.git}"
CLAUDIA_REF="${CLAUDIA_REF:-main}"
CLAUDIA_HOME="${CLAUDIA_HOME:-$HOME/claudia}"
APP="$CLAUDIA_HOME/app"
LOG_DIR="$CLAUDIA_HOME/logs"
LOG="$LOG_DIR/install.log"
NODE_MAJOR=22
STARTED=$(date +%s)
COBA="${CLAUDIA_COBA:-0}"
APPS_DIR="${CLAUDIA_APPS_DIR:-/Applications}"
MANIFEST="$CLAUDIA_HOME/.install-manifest.json"
ZPROFILE="$HOME/.zprofile"
# Jangan menaikkan versi paket Homebrew yang sudah ada dan jangan membersihkan cache milik pemilik.
export HOMEBREW_NO_INSTALL_UPGRADE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 HOMEBREW_NO_AUTOREMOVE=1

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
# Manifest instalasi (bash murni: dipakai sebelum Node terpasang). Satu entri JSON per baris;
# tata letaknya sama dengan packages/core/src/install-manifest.ts. Entri unik per (kind, value):
# entri pertama menang, jadi nilai "prev" asli tidak hilang saat installer diulang.
json_str() {
  local s=$1
  s=${s//\\/\\\\}; s=${s//\"/\\\"}; s=${s//$'\n'/\\n}; s=${s//$'\r'/\\r}; s=${s//$'\t'/\\t}
  if [[ "$s" =~ [[:cntrl:]] ]]; then s=$(printf '%s' "$s" | LC_ALL=C tr -d '\000-\010\013\014\016-\037'); fi
  printf '"%s"' "$s"
}
manifest_has() { [[ -f "$MANIFEST" ]] && grep -qF -- "{\"kind\":$(json_str "$1"),\"value\":$(json_str "$2")," "$MANIFEST"; }
manifest_add() { # manifest_add <kind> <value> [<kunci> <nilai>]...   (mis. prev <nilai sebelumnya>)
  local kind=$1 value=$2 entry tmp
  shift 2
  manifest_has "$kind" "$value" && return 0
  entry="{\"kind\":$(json_str "$kind"),\"value\":$(json_str "$value")"
  while [[ $# -ge 2 ]]; do entry+=",$(json_str "$1"):$(json_str "$2")"; shift 2; done
  entry+=",\"at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}"
  tmp="$MANIFEST.tmp.$$"
  if [[ -f "$MANIFEST" ]] && grep -q '"kind"' "$MANIFEST"; then
    sed '$d' "$MANIFEST" > "$tmp"
    printf ',%s\n]}\n' "$entry" >> "$tmp"
  else
    printf '{"version":1,"entries":[\n%s\n]}\n' "$entry" > "$tmp"
  fi
  chmod 600 "$tmp"
  mv "$tmp" "$MANIFEST"
}
# Catat path yang BELUM ada sebelum langkah yang membuatnya (folder induk yang belum ada dicatat
# lebih dulu sebagai new_dir: dihapus saat uninstall hanya jika kosong).
track_absent() { # track_absent <new_cache|new_file|new_dir> <path>
  local kind=$1 p=$2 parent
  [[ -e "$p" || -L "$p" ]] && return 0
  parent=$(dirname "$p")
  if [[ "$parent" == "$HOME"/* && ! -e "$parent" ]]; then track_absent new_dir "$parent"; fi
  manifest_add "$kind" "$p"
}
# Tambah satu baris ke ~/.zprofile bila pola belum ada; baris diberi penanda "# claudia".
zprofile_add() { # zprofile_add <pola grep> <baris>
  local line="$2 # claudia"
  grep -q -- "$1" "$ZPROFILE" 2>/dev/null && return 0
  track_absent new_file "$ZPROFILE"
  if [[ -s "$ZPROFILE" && -n "$(tail -c 1 "$ZPROFILE")" ]]; then
    printf '\n%s\n' "$line" >> "$ZPROFILE"
    manifest_add zprofile_line "$line" nl 1
  else
    printf '%s\n' "$line" >> "$ZPROFILE"
    manifest_add zprofile_line "$line"
  fi
}
# Pasang formula bila belum ada; catat formula + dependensi yang ikut terpasang.
brew_need() { # brew_need <formula>
  local before after f
  brew list --formula "$1" >/dev/null 2>&1 && return 0
  before=$(brew list --formula -1 2>/dev/null | sort || true)
  brew install "$1"
  after=$(brew list --formula -1 2>/dev/null | sort || true)
  for f in $(comm -13 <(printf '%s\n' "$before") <(printf '%s\n' "$after")); do
    if [[ "$f" != "$1" ]]; then manifest_add brew_formula "$f" dep_of "$1"; fi
  done
  manifest_add brew_formula "$1"
}
# Pasang aplikasi cask bila belum ada (mode coba: hanya peringatan).
cask_need() { # cask_need <cask> <Nama.app>
  if [[ -d "$APPS_DIR/$2" ]] || brew list --cask "$1" >/dev/null 2>&1; then ok "$2 sudah ada"; return 0; fi
  if [[ "$COBA" == "1" ]]; then warn "Mode coba: $2 tidak dipasang. Pasang sendiri bila perlu: brew install --cask $1"; return 0; fi
  brew install --cask "$1"
  manifest_add brew_cask "$1"
}
# Nilai pmset sebelum diubah, per sumber daya: "c:1 b:10" (c = listrik, b = baterai, u = UPS).
pmset_prev() { # pmset_prev <kunci>
  local v
  v=$(pmset -g custom 2>/dev/null | awk -v k="$1" '
    /^Battery Power:/ {s="b"} /^AC Power:/ {s="c"} /^UPS Power:/ {s="u"}
    $1==k && s!="" {printf "%s%s:%s", (n++ ? " " : ""), s, $2}' || true)
  [[ -n "$v" ]] || v=$(pmset -g 2>/dev/null | awk -v k="$1" '$1==k {print "a:" $2; exit}' || true)
  printf '%s' "$v"
}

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
  manifest_add xcode_clt clt
fi
ok "Xcode Command Line Tools"

BREW_NEW=0
if ! command -v brew >/dev/null 2>&1; then
  info "Memasang Homebrew…"
  NONINTERACTIVE=1 /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
  BREW_NEW=1
fi
if command -v brew >/dev/null 2>&1; then BREW=brew
elif [[ -x /opt/homebrew/bin/brew ]]; then BREW=/opt/homebrew/bin/brew
else BREW=/usr/local/bin/brew; fi
eval "$("$BREW" shellenv)"
if [[ "$BREW_NEW" == "1" ]]; then manifest_add homebrew "$(brew --prefix)"; fi
zprofile_add 'brew shellenv' 'eval "$(/opt/homebrew/bin/brew shellenv)"'
ok "Homebrew $(brew --version | head -1 | awk '{print $2}')"

brew_need git
FNM_NEW=0
brew list --formula fnm >/dev/null 2>&1 || FNM_NEW=1
if [[ "$FNM_NEW" == "1" ]]; then
  # folder data fnm yang muncul karena fnm baru dipasang Claudia (lokasi tergantung versi fnm)
  for d in "$HOME/.local/share/fnm" "$HOME/Library/Application Support/fnm" "$HOME/.fnm" "$HOME/Library/Caches/fnm_multishells"; do
    track_absent new_cache "$d"
  done
fi
brew_need fnm
brew_need poppler   # pdftotext untuk knowledge
eval "$(fnm env --shell bash)"
zprofile_add 'fnm env' 'eval "$(fnm env --use-on-cd --shell zsh)"'
if ! fnm list 2>/dev/null | grep "v${NODE_MAJOR}\." >/dev/null; then
  fnm install "$NODE_MAJOR" >/dev/null
  manifest_add fnm_node "$NODE_MAJOR"
fi
FNM_PREV_DEFAULT=$(fnm list 2>/dev/null | awk '/default/ {print $2; exit}' || true)
if [[ "$FNM_PREV_DEFAULT" != "v${NODE_MAJOR}."* ]]; then
  fnm default "$NODE_MAJOR"
  manifest_add fnm_default default prev "$FNM_PREV_DEFAULT"
fi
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

cask_need google-chrome "Google Chrome.app"

# -----------------------------------------------------------------------------
step 3 "Claude Code"
export PATH="$HOME/.local/bin:$HOME/.claude/local:$PATH"
if ! command -v claude >/dev/null 2>&1; then
  info "Memasang Claude Code (installer resmi)…"
  track_absent new_file "$HOME/.local/bin/claude"
  track_absent new_cache "$HOME/.local/share/claude"
  track_absent new_cache "$HOME/.claude"
  track_absent new_file "$HOME/.claude.json"
  curl -fsSL https://claude.ai/install.sh | bash
  export PATH="$HOME/.local/bin:$PATH"
  manifest_add claude_code native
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
  # tanpa build (khusus uji), hasil build sumber ikut disalin
  if [[ "${CLAUDIA_SKIP_BUILD:-0}" == "1" ]]; then
    rsync -a --exclude node_modules --exclude .next "$CLAUDIA_LOCAL_SRC/" "$APP/"
  else
    rsync -a --exclude node_modules --exclude .next --exclude dist "$CLAUDIA_LOCAL_SRC/" "$APP/"
  fi
else
  git clone --quiet --branch "$CLAUDIA_REF" "$CLAUDIA_REPO" "$APP"
fi
cd "$APP"
PNPM_VERSION="$(node -p "(require('./package.json').packageManager||'pnpm@$PNPM_VERSION').split('@')[1]")"
if [[ "${CLAUDIA_SKIP_BUILD:-0}" == "1" ]]; then
  warn "CLAUDIA_SKIP_BUILD=1: pnpm install/build dilewati (khusus uji installer)."
else
  # cache yang muncul karena pnpm/corepack/next dipakai pertama kali oleh Claudia
  track_absent new_cache "$HOME/.npm"
  track_absent new_cache "$HOME/.cache/node/corepack"
  track_absent new_cache "$HOME/Library/pnpm"
  track_absent new_cache "$HOME/Library/Caches/pnpm"
  track_absent new_cache "$HOME/Library/Caches/node-gyp"
  track_absent new_cache "$HOME/Library/Preferences/nextjs-nodejs"
  pnpm_run install --frozen-lockfile
  pnpm_run build
fi
ok "Claudia $(node -p "require('./package.json').version") dibangun"

# Shim perintah `claudia` di PATH
track_absent new_dir "$HOME/.local/bin"
mkdir -p "$HOME/.local/bin"
cat > "$HOME/.local/bin/claudia" <<SHIM
#!/bin/sh
export CLAUDIA_HOME="$CLAUDIA_HOME"
export CLAUDIA_APP_ROOT="$APP"
exec "$NODE_BIN" "$APP/apps/cli/dist/main.js" "\$@"
SHIM
chmod +x "$HOME/.local/bin/claudia"
manifest_add shim "$HOME/.local/bin/claudia"
zprofile_add '.local/bin' 'export PATH="$HOME/.local/bin:$PATH"'
export CLAUDIA_APP_ROOT="$APP"
claudia init
ok "Perintah 'claudia' tersedia"

# -----------------------------------------------------------------------------
step 6 "Plugin Claude Code: claude-mem, Superpowers, Caveman"
if [[ "$COBA" == "1" || "${CLAUDIA_SKIP_PLUGINS:-0}" == "1" ]]; then
  warn "Plugin global Claude Code dilewati (mode coba / CLAUDIA_SKIP_PLUGINS). Pasang nanti: claudia plugins"
else
  track_absent new_cache "$HOME/.claude"
  # `claudia plugins` mencatat sendiri plugin/marketplace yang benar-benar baru di manifest
  claudia plugins || warn "Sebagian plugin gagal. Ulangi nanti: claudia plugins"
fi

# -----------------------------------------------------------------------------
step 7 "Playwright MCP (browser untuk agent)"
NPX_BEFORE=""
if [[ -d "$HOME/.npm/_npx" ]]; then NPX_BEFORE=$(ls -1 "$HOME/.npm/_npx" 2>/dev/null || true); else track_absent new_cache "$HOME/.npm"; fi
npx -y @playwright/mcp@0.0.87 --help >/dev/null 2>&1 && ok "Playwright MCP siap (memakai Google Chrome)" || warn "Playwright MCP belum bisa diunduh; dicoba lagi saat run pertama."
# folder cache npx baru untuk Playwright MCP (bila ~/.npm sendiri baru, seluruhnya sudah tercatat)
if ! manifest_has new_cache "$HOME/.npm" && [[ -d "$HOME/.npm/_npx" ]]; then
  for d in $(ls -1 "$HOME/.npm/_npx" 2>/dev/null); do
    if ! grep -qxF -- "$d" <<<"$NPX_BEFORE" && [[ -d "$HOME/.npm/_npx/$d/node_modules/@playwright/mcp" ]]; then
      manifest_add new_cache "$HOME/.npm/_npx/$d"
    fi
  done
fi

# -----------------------------------------------------------------------------
step 8 "Mac sebagai server (tidak tidur, hidup lagi setelah listrik padam)"
if [[ "$COBA" == "1" || "${CLAUDIA_SKIP_PMSET:-0}" == "1" ]]; then
  warn "Pengaturan daya tidak diubah (mode coba / CLAUDIA_SKIP_PMSET). Mac bisa tidur dan menghentikan otomasi."
else
  info "Butuh password admin Mac untuk pengaturan daya."
  PMSET_KEYS=(sleep disksleep displaysleep autorestart womp)
  PMSET_PREV=()
  for k in "${PMSET_KEYS[@]}"; do PMSET_PREV+=("$(pmset_prev "$k")"); done
  if sudo pmset -a sleep 0 disksleep 0 displaysleep 15 autorestart 1 womp 1; then
    for i in "${!PMSET_KEYS[@]}"; do manifest_add pmset "${PMSET_KEYS[$i]}" prev "${PMSET_PREV[$i]}"; done
    ok "Pengaturan daya diterapkan (nilai lama dicatat untuk uninstall --bersih)"
  else
    warn "pmset gagal; atur manual di System Settings → Energy."
  fi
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
TS_NAME=""
if [[ "$COBA" == "1" || "${CLAUDIA_SKIP_TAILSCALE:-0}" == "1" ]]; then
  warn "Tailscale dilewati (mode coba / CLAUDIA_SKIP_TAILSCALE). Web UI hanya bisa dibuka di Mac ini."
else
  cask_need tailscale "Tailscale.app"
  open -a Tailscale 2>/dev/null || true
  pause_for "Login di aplikasi Tailscale (ikon di menu bar)."
  TS="$APPS_DIR/Tailscale.app/Contents/MacOS/Tailscale"
  if "$TS" status >/dev/null 2>&1; then
    TS_PREV=$("$TS" serve status --json 2>/dev/null || true)
    if "$TS" serve --bg --https=443 http://127.0.0.1:3737 >/dev/null 2>&1; then
      manifest_add tailscale_serve "https:443" prev "$TS_PREV" bin "$TS"
    else
      warn "tailscale serve gagal; web UI tetap bisa diakses di Mac mini."
    fi
    TS_NAME=$("$TS" status --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).Self.DNSName.replace(/\.$/,""))}catch{}})')
    ok "Tailscale aktif${TS_NAME:+ — https://$TS_NAME}"
  else
    warn "Tailscale belum login. Ulangi installer setelah login, atau jalankan: tailscale serve --bg 3737"
  fi
fi

# -----------------------------------------------------------------------------
step 11 "Layanan latar belakang (launchd)"
track_absent new_dir "$HOME/Library/LaunchAgents"
claudia service install
for l in dev.claudia.daemon dev.claudia.web; do
  if [[ -f "$HOME/Library/LaunchAgents/$l.plist" ]]; then manifest_add launch_agent "$l" file "$HOME/Library/LaunchAgents/$l.plist"; fi
done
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
