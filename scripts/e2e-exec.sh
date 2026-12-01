#!/usr/bin/env bash
# Runs the end-to-end suite (e2e/) with a browser whose bytes were checked.
# The `e2e` script of e2e/package.json calls this, so `yarn e2e`,
# `yarn turbo run e2e` and CI all go through the same checks.
#
#   1. scripts/check-browser-pin.mjs: e2e/browsers.sha256 pins the zips of
#      the playwright-core in node_modules and yarn.lock (else exit 1, with
#      what to change).
#   2. Browsers in e2e/.browsers (PLAYWRIGHT_BROWSERS_PATH, git-ignored, never
#      the ~/.cache/ms-playwright other projects share). Reused when the stamp
#      e2e/.browsers/.e2e-exec-stamp names the same pinned zips and the
#      SHA-256 of the installed files, computed again now, is the stamp's.
#      The stamp catches accidental drift (an interrupted install, a file
#      edited or deleted, another tool writing there), not an adversary: whoever
#      can write e2e/.browsers can write the stamp too.
#      Otherwise installed again, the only way this script installs:
#        a. download each zip (headless shell, ffmpeg) with curl into a new
#           temporary directory, from its first source that answers (for the
#           headless shell, the Chrome for Testing bucket);
#        b. check its SHA-256 against e2e/browsers.sha256 BEFORE anything
#           extracts it. A mismatch stops here (no other source is tried: a
#           different file is not an outage), and e2e/.browsers is not
#           touched. For the headless shell, also download the SLSA
#           provenance the bucket publishes next to the zip and fail unless
#           it names exactly one subject, the pinned SHA-256, with the
#           builder and signing key id pinned in e2e/browsers.sha256 (its
#           DSSE signature is not verified, see there); another bucket
#           object generation than the pinned one is only a warning. Only on
#           a download: reusing an unchanged install needs no network;
#        c. serve the checked zips on 127.0.0.1, on a port the system picks
#           (scripts/e2e-zip-server.mjs), and run `playwright install
#           chromium --only-shell` with PLAYWRIGHT_DOWNLOAD_HOST and
#           PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST pointing at it. The installer
#           extracts what it gets from there; the server's log must show it
#           asked only for the checked zips, and got each of them;
#        d. launch the headless shell once: Playwright checks the host's
#           shared libraries at launch and fails if one is missing (the
#           check at install time is only a warning). Never `--with-deps`
#           (sudo apt-get) and never PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS;
#        e. write the stamp.
#   3. scripts/compose-pages.sh, bddgen, then `playwright test` with the
#      arguments given to this script.
#
# Parallel runs: e2e/.browsers.lock (outside e2e/.browsers, git-ignored) is
# held shared while a run checks or uses the browsers, and exclusive only
# while one installs them. The shared lock stays on the descriptor that
# `playwright test` inherits, so a second run cannot replace the browsers
# under a test that is using them.
#   - Nothing this script starts while it holds the lock gets that
#     descriptor (9>&-: curl, the hashing, the zip server, the installer,
#     the test launch), and the zip server, the installer and the test launch get
#     SIGKILL if this script dies (setpriv --pdeathsig; the installer's
#     download child exits when its parent goes). So if this script is
#     killed mid-install (SIGKILL, OOM), the lock goes with it and the next
#     run reinstalls at once. Only its temporary download directory
#     ($TMPDIR/e2e-browsers.*, up to ~140 MB) stays behind: no trap runs on
#     SIGKILL.
#   - What `playwright test` starts inherits the descriptor, and cannot be
#     kept from it: bash cannot exec with the descriptor open for one process
#     only, and Node cannot mark an inherited descriptor close-on-exec. So the
#     headless shell and the `vite preview` web server hold the shared lock
#     too. The headless shell exits when Playwright closes its pipe. If
#     `playwright test` itself is killed and leaves `vite preview` running,
#     that orphan keeps a shared lock: other runs still start (and fail on
#     port 4173, as without this script), and a reinstall waits for it; stop
#     the orphan (`fuser -v e2e/.browsers.lock` lists the holders).
#
# Environment. Every node, curl and bash this runs gets `env -i` and only:
#   PATH, HOME                     always (PATH without node_modules/.bin and
#                                  yarn's shim directory, see below);
#   PLAYWRIGHT_BROWSERS_PATH       e2e/.browsers, set here;
#   PLAYWRIGHT_DOWNLOAD_HOST,      the local zip server, set here and only
#   PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST   for `playwright install`;
#   CI and every E2E_* variable    only for `playwright test`, if set.
# Nothing else reaches Playwright: not a PLAYWRIGHT_* override of the caller
# (a download host, PLAYWRIGHT_HOST_PLATFORM_OVERRIDE, which changes the
# build downloaded, PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS), not the
# npm_config_playwright_* copies that yarn makes of .npmrc/.yarnrc settings
# (Playwright reads those too), not NODE_OPTIONS. The script warns when the
# caller has any of them. The PLAYWRIGHT_* variables are set here, never
# passed through turbo: turbo 2 (strict env mode) drops them before the task
# runs, which is what keeps a caller's download host out. Under turbo, only
# CI (one of turbo's built-in pass-throughs) and E2E_* (passThroughEnv of
# the e2e task in turbo.json) reach this script; never add PLAYWRIGHT_* or
# NODE_OPTIONS there. The names (not the values) of what goes on to
# `playwright test` are printed before the run.
#
# PATH. Under yarn and turbo, PATH starts with node_modules/.bin, where any
# installed package can put a bin named curl, flock, sed or anything else.
# This script drops those entries (and yarn's temporary shim directory and
# any relative entry) before it looks up a single command, and hashes in
# Node (scripts/e2e-verify.mjs) rather than with sha256sum.
#
# Only linux x64 is pinned. Needs node, curl, flock and setpriv (util-linux).
#
# Usage: scripts/e2e-exec.sh [playwright test arguments...]
set -euo pipefail
unset CDPATH

die() {
  echo "e2e-exec: error: $*" >&2
  exit 1
}

clean_path=""
IFS=: read -r -a path_entries <<< "$PATH"
for entry in "${path_entries[@]}"; do
  case "$entry" in
    /*/node_modules/.bin | /*/node_modules/.bin/ | /tmp/yarn--* | "${TMPDIR:-/tmp}"/yarn--*) continue ;;
    /*) clean_path="${clean_path:+$clean_path:}$entry" ;;
    *) continue ;;
  esac
done
PATH="$clean_path"
export PATH

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." >/dev/null && pwd)"
e2e_dir="$repo_root/e2e"
browsers_dir="$e2e_dir/.browsers"
lock_file="$e2e_dir/.browsers.lock"
stamp_name=".e2e-exec-stamp"
stamp="$browsers_dir/$stamp_name"
verify="$repo_root/scripts/e2e-verify.mjs"

[ "$(uname -s) $(uname -m)" = "Linux x86_64" ] \
  || die "e2e/browsers.sha256 pins the linux x64 builds only; this is $(uname -s) $(uname -m)."
node_bin="$(command -v node)" || die "node is not on PATH (outside node_modules/.bin)."
curl_bin="$(command -v curl)" || die "curl is not on PATH."
flock_bin="$(command -v flock)" || die "flock (util-linux) is not on PATH."
bash_bin="$(command -v bash)" || die "bash is not on PATH."
setpriv_bin="$(command -v setpriv)" || die "setpriv (util-linux) is not on PATH."
# Prefix for what must not outlive this script: SIGKILL when it exits.
die_with_me=("$setpriv_bin" --pdeathsig KILL --)

# What the caller set that this script will not pass on.
for name in $(compgen -e); do
  case "${name,,}" in
    playwright_* | npm_config_playwright_* | npm_package_config_playwright_* | node_options)
      echo "e2e-exec: warning: ignoring $name from the environment (Playwright gets only what this script sets)." >&2 ;;
  esac
done

base_env=(env -i "PATH=$PATH" "HOME=$HOME")
echo "node $("${base_env[@]}" "$node_bin" --version) ($node_bin)"

# 1. Pin check. Its last lines say what to install and with which CLI.
pin_rc=0
pin_out="$("${base_env[@]}" "$node_bin" "$repo_root/scripts/check-browser-pin.mjs" --entries)" || pin_rc=$?
if [ "$pin_rc" -ne 0 ]; then
  printf '%s\n' "$pin_out"
  if [ "$pin_rc" -eq 1 ]; then
    die "e2e/browsers.sha256 does not pin the browser zips of this playwright-core (above). Nothing was downloaded."
  fi
  die "could not run the browser pin check (exit $pin_rc, above); if node_modules is missing, run yarn install:all. Nothing was downloaded."
fi
zips=()
provenance=()
generations=()
while IFS= read -r line; do
  case "$line" in
    "VERSION "*) core_version="${line#VERSION }" ;;
    "BROWSER_VERSION "*) browser_version="${line#BROWSER_VERSION }" ;;
    "CLI playwright "*) playwright_cli="${line#CLI playwright }" ;;
    "CLI bddgen "*) bddgen_cli="${line#CLI bddgen }" ;;
    "CORE "*) core_index="${line#CORE }" ;;
    "ZIP "*) zips+=("${line#ZIP }") ;;
    "PROVENANCE "*) provenance+=("${line#PROVENANCE }") ;;
    "GENERATION "*) generations+=("${line#GENERATION }") ;;
    *) printf '%s\n' "$line" ;;
  esac
done <<< "$pin_out"
if [ -z "${core_version:-}" ] || [ -z "${browser_version:-}" ] || [ -z "${playwright_cli:-}" ] \
  || [ -z "${bddgen_cli:-}" ] || [ -z "${core_index:-}" ] || [ "${#zips[@]}" -eq 0 ]; then
  die "scripts/check-browser-pin.mjs --entries printed an incomplete list."
fi

# "playwright-core X", then "zip <sha256> <path> <dir>" per zip: what the
# stamp must name to be reused.
pin_state="playwright-core $core_version"
install_dirs=()
zip_paths=()
for z in "${zips[@]}"; do
  read -r sha zpath zdir _ <<< "$z"
  pin_state+=$'\n'"zip $sha $zpath $zdir"
  install_dirs+=("$zdir")
  zip_paths+=("$zpath")
done

tree_digest() {
  "${base_env[@]}" "$node_bin" "$verify" tree "$browsers_dir" "${install_dirs[@]}" 9>&-
}

# The install is reused only if e2e/.browsers holds exactly the install
# directories, Playwright's .links and the stamp, the stamp names the pinned
# zips, and the files are still the ones it hashed.
installed_and_verified() {
  [ -d "$browsers_dir" ] && [ ! -L "$browsers_dir" ] && [ -f "$stamp" ] || return 1
  local entry d
  for entry in "$browsers_dir"/* "$browsers_dir"/.[!.]*; do
    [ -e "$entry" ] || [ -L "$entry" ] || continue
    case "${entry##*/}" in
      "$stamp_name" | .links) continue ;;
    esac
    local known=0
    for d in "${install_dirs[@]}"; do
      [ "${entry##*/}" = "$d" ] && known=1
    done
    [ "$known" -eq 1 ] || { echo "e2e-exec: e2e/.browsers has ${entry##*/}, which this script did not install." >&2; return 1; }
  done
  for d in "${install_dirs[@]}"; do
    [ -f "$browsers_dir/$d/INSTALLATION_COMPLETE" ] || return 1
  done
  [ "$(sed '$d' "$stamp")" = "$pin_state" ] || { echo "e2e-exec: the stamp names other zips than e2e/browsers.sha256." >&2; return 1; }
  local want have
  want="$(sed -n '$s/^tree //p' "$stamp")"
  have="$(tree_digest)" || return 1
  if [ -z "$want" ] || [ "$want" != "$have" ]; then
    echo "e2e-exec: the installed browser files changed since they were installed (tree $have, stamp ${want:-none})." >&2
    return 1
  fi
  echo "browsers: installed from the checked zips, files unchanged (tree sha256 $have); not downloaded."
}

work=""
server_pid=""
# Stops the zip server (if this script started it) and removes the
# temporary directory, on any exit.
stop_server() {
  [ -n "$server_pid" ] || return 0
  # It may have exited already; then there is nothing to signal.
  kill "$server_pid" 2>/dev/null || true
  local rc=0
  wait "$server_pid" || rc=$?
  server_pid=""
  # 0: it handled SIGTERM; 143: SIGTERM before its handler was set.
  [ "$rc" -eq 0 ] || [ "$rc" -eq 143 ]
}
cleanup() {
  stop_server || echo "e2e-exec: warning: the local zip server exited with an error." >&2
  if [ -n "$work" ]; then rm -rf -- "$work"; fi
}
trap cleanup EXIT

# Downloads $2 to $1 from the first URL that answers ($3...). Prints
# "<http code> <bytes> <seconds> <final url> [<x-goog-generation>]" on
# success.
download() {
  local out="$1" what="$2" url got
  shift 2
  for url in "$@"; do
    echo "download: $url" >&2
    if got="$("${base_env[@]}" "$curl_bin" -q --fail --silent --show-error --location \
          --proto '=https' --proto-redir '=https' --tlsv1.2 \
          --retry 3 --connect-timeout 30 --max-time 900 \
          --write-out '%{http_code} %{size_download} %{time_total} %{url_effective} %header{x-goog-generation}' \
          --output "$out" "$url" 9>&-)"; then
      printf '%s\n' "$got"
      return 0
    fi
    echo "e2e-exec: warning: could not download $url; trying the next source." >&2
  done
  die "could not download $what from any source ($*). Nothing was extracted."
}

install_browsers() {
  work="$(mktemp -d "${TMPDIR:-/tmp}/e2e-browsers.XXXXXX")"
  mkdir -p "$work/zips" "$work/provenance"
  "$curl_bin" --version | sed -n '1p'

  # a + b. Download and check each zip; nothing extracts anything yet.
  local z p sha zpath zdir urls part got actual http_code size seconds final_url generation purl pfile ppath builder keyid gpath want_gen
  for z in "${zips[@]}"; do
    read -r sha zpath zdir urls <<< "$z"
    mkdir -p "$work/zips/${zpath%/*}"
    part="$work/zips/$zpath.part"
    # shellcheck disable=SC2086 # $urls is a space-separated list
    got="$(download "$part" "$zpath" $urls)"
    read -r http_code size seconds final_url generation <<< "$got"
    echo "  HTTP $http_code, $size bytes in ${seconds}s from $final_url${generation:+ (object generation $generation)}"
    actual="$("${base_env[@]}" "$node_bin" "$verify" sha256 "$part" 9>&-)"
    echo "  sha256 $actual"
    [ "$actual" = "$sha" ] \
      || die "SHA-256 mismatch for $zpath downloaded from $final_url: got $actual, e2e/browsers.sha256 pins $sha. Nothing was extracted and e2e/.browsers was not touched."
    echo "  OK: matches e2e/browsers.sha256"
    for p in "${generations[@]}"; do
      read -r gpath want_gen <<< "$p"
      [ "$gpath" = "$zpath" ] || continue
      [ "$generation" = "$want_gen" ] \
        || echo "e2e-exec: warning: $zpath is object generation ${generation:-unknown}, e2e/browsers.sha256 recorded $want_gen; same SHA-256, so the bytes are the pinned ones (the bucket rewrote the object)." >&2
    done
    for p in "${provenance[@]}"; do
      read -r ppath purl builder keyid <<< "$p"
      [ "$ppath" = "$zpath" ] || continue
      pfile="$work/provenance/${zpath##*/}.intoto.jsonl"
      got="$(download "$pfile" "the provenance of $zpath" "$purl")"
      read -r http_code size seconds final_url generation <<< "$got"
      echo "  HTTP $http_code, $size bytes in ${seconds}s from $final_url"
      "${base_env[@]}" "$node_bin" "$verify" provenance "$pfile" "$sha" "$builder" "$keyid" 9>&- \
        | sed 's/^/  /' \
        || die "the SLSA provenance of $zpath ($purl) does not match e2e/browsers.sha256 (above). Nothing was extracted and e2e/.browsers was not touched."
    done
    mv -f -- "$part" "$work/zips/$zpath"
  done

  # c. Only now the old install goes and the installer runs.
  [ ! -L "$browsers_dir" ] || die "e2e/.browsers is a symlink; remove it."
  rm -rf -- "$browsers_dir"
  mkdir -p "$browsers_dir"

  "${base_env[@]}" "${die_with_me[@]}" "$node_bin" "$repo_root/scripts/e2e-zip-server.mjs" \
    "$work/zips" "$work/port" "$work/server.log" "${zip_paths[@]}" 9>&- &
  server_pid=$!
  local _
  for _ in $(seq 1 100); do
    [ -s "$work/port" ] && break
    [ -d "/proc/$server_pid" ] || die "the local zip server exited before listening."
    sleep 0.1
  done
  [ -s "$work/port" ] || die "the local zip server did not start listening within 10 s."
  local port host
  port="$(cat "$work/port")"
  host="http://127.0.0.1:$port"
  echo "zip server: $host (serves only the checked zips)"

  "${base_env[@]}" "PLAYWRIGHT_BROWSERS_PATH=$browsers_dir" \
    "PLAYWRIGHT_DOWNLOAD_HOST=$host" "PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST=$host" \
    "${die_with_me[@]}" "$node_bin" "$playwright_cli" install chromium --only-shell 9>&- \
    || die "playwright install failed (above)."

  stop_server || die "the local zip server exited with an error."
  echo "zip server log:"
  sed 's/^/  /' "$work/server.log"
  # Every request was for a checked zip, and each zip was sent whole at
  # least once: the installer took what was checked and nothing else. A zip
  # sent more than once (the installer retries after a failed or partial
  # download) is the same checked file each time.
  local line complete
  while IFS= read -r line; do
    case "$line" in
      "listening on "*) continue ;;
    esac
    local ok=0
    for zpath in "${zip_paths[@]}"; do
      case "$line" in
        "GET /$zpath 200 $(stat -c %s -- "$work/zips/$zpath") bytes" | "GET /$zpath aborted") ok=1 ;;
      esac
    done
    [ "$ok" -eq 1 ] || die "the installer asked the local server for something other than a checked zip: $line"
  done < "$work/server.log"
  for zpath in "${zip_paths[@]}"; do
    complete="$(grep -c -F -x "GET /$zpath 200 $(stat -c %s -- "$work/zips/$zpath") bytes" "$work/server.log")" \
      || die "the installer never downloaded $zpath whole from the local server (log above)."
    [ "$complete" -eq 1 ] || echo "e2e-exec: note: $zpath was sent whole $complete times (the installer retried); every copy was the checked file."
  done

  for zdir in "${install_dirs[@]}"; do
    [ -f "$browsers_dir/$zdir/INSTALLATION_COMPLETE" ] || die "playwright install did not complete $zdir."
  done

  # d. One launch: fails if the host lacks a shared library the headless
  # shell needs, and confirms the version.
  # shellcheck disable=SC2016 # JavaScript in single quotes: ${version} is a template literal
  "${base_env[@]}" "PLAYWRIGHT_BROWSERS_PATH=$browsers_dir" \
    "${die_with_me[@]}" "$node_bin" --input-type=module -e '
      const [core, want] = process.argv.slice(1);
      const { chromium } = await import(core);
      const browser = await chromium.launch();
      const version = browser.version();
      await browser.close();
      console.log(`launched: headless shell ${version}`);
      if (version !== want) {
        console.error(`e2e-exec: error: the headless shell is ${version}, the pin is for ${want}.`);
        process.exit(1);
      }' "$core_index" "$browser_version" 9>&- \
    || die "the installed headless shell does not start on this host (above). Install the missing system libraries with the package manager; this script never runs --with-deps."

  # e. Stamp, written whole and then renamed.
  local digest
  digest="$(tree_digest)"
  printf '%s\ntree %s\n' "$pin_state" "$digest" > "$stamp.tmp"
  mv -f -- "$stamp.tmp" "$stamp"
  echo "browsers: installed from the checked zips (tree sha256 $digest)."
}

# Takes the lock on fd 9 in mode $1 (-s or -x), saying so if it has to wait.
lock() {
  if ! "$flock_bin" -n "$1" 9; then
    echo "e2e-exec: waiting for another e2e run (lock $lock_file; fuser -v lists who holds it)..."
    "$flock_bin" -w 1800 "$1" 9 || die "gave up waiting 30 min for $lock_file."
  fi
}

# 2. Check under the shared lock; install, if needed, under the exclusive
# one (checking again: another run may have installed meanwhile); go on
# with the shared lock, which `playwright test` inherits.
exec 9>> "$lock_file"
lock -s
if ! installed_and_verified; then
  lock -x
  if ! installed_and_verified; then
    install_browsers
  fi
  lock -s
fi
# The test run below replaces this shell (exec), so the EXIT trap would not
# run: clean up now.
cleanup
work=""
trap - EXIT

# 3. The suite, with the same clean environment plus CI and E2E_*.
test_env=("${base_env[@]}" "PLAYWRIGHT_BROWSERS_PATH=$browsers_dir")
[ -z "${CI+set}" ] || test_env+=("CI=$CI")
passed=()
[ -z "${CI+set}" ] || passed+=(CI)
for name in $(compgen -e); do
  case "$name" in
    E2E_*) test_env+=("$name=${!name}"); passed+=("$name") ;;
  esac
done
echo "playwright test gets, besides PATH, HOME and PLAYWRIGHT_BROWSERS_PATH: ${passed[*]:-nothing else}"

(cd -- "$repo_root" && "${base_env[@]}" "$bash_bin" scripts/compose-pages.sh)
cd -- "$e2e_dir"
"${test_env[@]}" "$node_bin" "$bddgen_cli"
exec "${test_env[@]}" "$node_bin" "$playwright_cli" test "$@"
