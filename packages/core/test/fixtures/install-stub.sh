#!/usr/bin/env bash
# Stub serbaguna untuk uji installer dan uninstall. TIDAK PERNAH mengubah sistem sungguhan:
# setiap pemanggilan dicatat ke $STUB_LOG dan keadaan palsu disimpan di $STUB_STATE.
# Dipakai lewat symlink bernama perintah (brew, pmset, security, launchctl, sudo, ...).
set -u
cmd=$(basename "$0")
S="$STUB_STATE"
printf '%s %s\n' "$cmd" "$*" >> "$STUB_LOG"

has() { [[ -f "$S/$1" ]] && grep -qxF -- "$2" "$S/$1"; }
add() { has "$1" "$2" || printf '%s\n' "$2" >> "$S/$1"; }
del() { [[ -f "$S/$1" ]] || return 1; has "$1" "$2" || return 1; grep -vxF -- "$2" "$S/$1" > "$S/$1.tmp" || true; mv "$S/$1.tmp" "$S/$1"; }

case "$cmd" in
  uname) [[ "${1:-}" == "-m" ]] && echo arm64 || echo Darwin ;;
  sw_vers) echo 15.1 ;;
  df) printf 'Filesystem 1G-blocks Used Available Capacity\n/dev/disk3s1 460 200 250 45%%\n' ;;
  xcode-select) [[ "${1:-}" == "-p" ]] && echo /Library/Developer/CommandLineTools ;;
  fdesetup) echo "FileVault is On." ;;
  open|launchctl) exit 0 ;;
  sudo) exec "$@" ;;
  curl)
    for a in "$@"; do
      case "$a" in
        *claude.ai/install.sh)
          printf 'mkdir -p "$HOME/.local/bin" "$HOME/.local/share/claude/versions"\nln -sf %q "$HOME/.local/bin/claude"\n' "$STUB_SELF"
          exit 0 ;;
        *127.0.0.1*) exit 7 ;;
      esac
    done
    exit 0 ;;
  npx)
    if [[ "$*" == *@playwright/mcp* ]]; then
      model_dir="${npm_config_cache:-$HOME/.npm}/_npx/9f8e7d6c5b4a/node_modules/@playwright/mcp"
      mkdir -p "$model_dir"
      printf '{"version":"0.0.87"}\n' > "$model_dir/package.json"
    fi
    exit 0 ;;
  whisper-cli) has brew_formulae whisper-cpp || exit 1 ;;
  ffmpeg) has brew_formulae ffmpeg || exit 1 ;;
  pdftotext) has brew_formulae poppler || exit 1 ;;
  brew)
    case "${1:-}" in
      shellenv) echo 'export HOMEBREW_PREFIX="/opt/homebrew";' ;;
      --version) echo "Homebrew 4.4.9" ;;
      --prefix) echo /opt/homebrew ;;
      list)
        shift
        kind=brew_formulae; [[ "${1:-}" == "--cask" ]] && kind=brew_casks
        [[ "${1:-}" == --* ]] && shift
        if [[ "${1:-}" == "-1" || $# -eq 0 ]]; then cat "$S/$kind" 2>/dev/null; exit 0; fi
        has "$kind" "$1" || exit 1 ;;
      install)
        shift
        if [[ "${1:-}" == "--cask" ]]; then
          add brew_casks "$2"
          case "$2" in
            tailscale) mkdir -p "$STUB_APPS/Tailscale.app/Contents/MacOS"; ln -sf "$STUB_SELF" "$STUB_APPS/Tailscale.app/Contents/MacOS/Tailscale" ;;
            google-chrome) mkdir -p "$STUB_APPS/Google Chrome.app" ;;
          esac
        else
          add brew_formulae "$1"
          # poppler membawa dependensi baru (dan satu dependensi yang sudah ada)
          if [[ "$1" == "poppler" ]]; then add brew_formulae cairo; add brew_formulae glib; fi
        fi ;;
      uninstall)
        shift
        kind=brew_formulae
        while [[ "${1:-}" == --* ]]; do [[ "$1" == "--cask" ]] && kind=brew_casks; shift; done
        for f in "$@"; do
          if [[ "$f" == glib ]] && has brew_formulae owner-tool; then echo "Error: Refusing to uninstall glib because it is required by owner-tool" >&2; exit 1; fi
        done
        for f in "$@"; do del "$kind" "$f" || { echo "Error: No such keg: $f" >&2; exit 1; }; done
        for f in "$@"; do [[ "$f" == tailscale ]] && rm -rf "$STUB_APPS/Tailscale.app"; [[ "$f" == google-chrome ]] && rm -rf "$STUB_APPS/Google Chrome.app"; done
        exit 0 ;;
    esac ;;
  fnm)
    case "${1:-}" in
      env) mkdir -p "$HOME/.local/share/fnm"; echo "export FNM_DIR=\"$HOME/.local/share/fnm\"" ;;
      list|ls)
        def=$(cat "$S/fnm_default" 2>/dev/null)
        while read -r v; do [[ -n "$v" ]] && echo "* $v$([[ "$v" == "$def" ]] && echo " default")"; done < <(cat "$S/fnm_versions" 2>/dev/null)
        echo "* system" ;;
      install) add fnm_versions "v$2.11.0" ;;
      default) if [[ "$2" == v* ]]; then echo "$2" > "$S/fnm_default"; else echo "v$2.11.0" > "$S/fnm_default"; fi ;;
      uninstall) del fnm_versions "v$2.11.0" || exit 1 ;;
      use) exit 0 ;;
      exec) echo "$STUB_NODE" ;;
    esac ;;
  claude)
    case "${1:-} ${2:-}" in
      "--version ") echo "2.1.90 (Claude Code)" ;;
      "plugin list") echo "Installed plugins:"; sed 's/^/  ❯ /' "$S/claude_plugins" 2>/dev/null ;;
      "plugin marketplace")
        case "${3:-}" in
          list) echo "Configured marketplaces:"; sed 's/^/  ❯ /' "$S/claude_markets" 2>/dev/null ;;
          add) case "$4" in thedotmack/*) add claude_markets thedotmack ;; *) add claude_markets "${4##*/}" ;; esac ;;
          remove) del claude_markets "$4" || { echo "Marketplace not found" >&2; exit 1; } ;;
        esac ;;
      "plugin install") add claude_plugins "$3" ;;
      "plugin uninstall") del claude_plugins "$3" || { echo "Plugin not found" >&2; exit 1; } ;;
      "auth logout") exit 0 ;;
    esac ;;
  security)
    op=$1; shift; svc=""; acct=""
    while [[ $# -gt 0 ]]; do case "$1" in -s) svc=$2; shift 2 ;; -a) acct=$2; shift 2 ;; -w) shift; [[ "$op" == add-* ]] && shift ;; *) shift ;; esac; done
    match=$(awk -F'|' -v s="$svc" -v a="$acct" '$1==s && (a=="" || $2==a) {print; exit}' "$S/keychain" 2>/dev/null || true)
    case "$op" in
      find-generic-password) [[ -n "$match" ]] || exit 44 ;;
      add-generic-password) add keychain "$svc|$acct" ;;
      delete-generic-password)
        [[ -n "$match" ]] || { echo "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain." >&2; exit 44; }
        del keychain "$match"
        printf 'keychain: "/Users/x/Library/Keychains/login.keychain-db"\nattributes:\n    "acct"<blob>="%s"\n    "svce"<blob>="%s"\npassword has been deleted.\n' "${match#*|}" "${match%%|*}" ;;
    esac ;;
  pmset)
    if [[ "${1:-}" == "-g" ]]; then
      if [[ "${2:-}" == "custom" ]]; then
        for src in b c; do
          [[ $src == b ]] && echo "Battery Power:" || echo "AC Power:"
          grep "^$src " "$S/pmset" | while read -r _ k v; do printf ' %-20s %s\n' "$k" "$v"; done
        done
      else
        echo "System-wide power settings:"; echo "Currently in use:"
        grep "^c " "$S/pmset" | while read -r _ k v; do printf ' %-20s %s\n' "$k" "$v"; done
      fi
      exit 0
    fi
    flag=$1; shift
    case "$flag" in -a) srcs=$(cut -d' ' -f1 "$S/pmset" | sort -u) ;; -c) srcs=c ;; -b) srcs=b ;; *) exit 1 ;; esac
    while [[ $# -ge 2 ]]; do
      for src in $srcs; do
        grep -v "^$src $1 " "$S/pmset" > "$S/pmset.tmp" || true
        echo "$src $1 $2" >> "$S/pmset.tmp"; mv "$S/pmset.tmp" "$S/pmset"
      done
      shift 2
    done ;;
  Tailscale|tailscale)
    case "${1:-} ${2:-}" in
      "status ") exit 0 ;;
      "status --json") echo '{"Self":{"DNSName":"mini.tail1234.ts.net."}}' ;;
      "serve status") cat "$S/ts_serve" 2>/dev/null || echo '{}' ;;
      "serve reset") echo '{}' > "$S/ts_serve" ;;
      "serve --bg")
        cur=$(cat "$S/ts_serve" 2>/dev/null || echo '{}')
        if [[ "$cur" == "{}" || ( "$cur" == *127.0.0.1:3737* && "$cur" != *127.0.0.1:3000* ) ]]; then
          echo '{"TCP":{"443":{"HTTPS":true}},"Web":{"mini.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3737"}}}}}' > "$S/ts_serve"
        else
          echo '{"TCP":{"443":{"HTTPS":true}},"Web":{"mini.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3737"},"/grafana":{"Proxy":"http://127.0.0.1:3000"}}}}}' > "$S/ts_serve"
        fi ;;
    esac ;;
  *) echo "stub tidak dikenal: $cmd" >&2; exit 127 ;;
esac
exit 0
