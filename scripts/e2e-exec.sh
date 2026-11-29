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
#      Otherwise installed again, the only way this script installs:
#        a. download each zip (headless shell, ffmpeg) with curl into a new
#           temporary directory, from its first source that answers;
#        b. check its SHA-256 against e2e/browsers.sha256 BEFORE anything
#           extracts it. A mismatch stops here (no other source is tried: a
#           different file is not an outage), and e2e/.browsers is not
#           touched;
#        c. serve the checked zips on 127.0.0.1, on a port the system picks
#           (scripts/e2e-zip-server.mjs), and run `playwright install
#           chromium --only-shell` with PLAYWRIGHT_DOWNLOAD_HOST and
#           PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST pointing at it. The installer
#           extracts what it gets from there; the server's log must show it
#           asked for exactly the checked zips;
#        d. launch the headless shell once: Playwright checks the host's
#           shared libraries at launch and fails if one is missing (the
#           check at install time is only a warning). Never `--with-deps`
#           (sudo apt-get) and never PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS;
#        e. write the stamp.
#   3. scripts/compose-pages.sh, bddgen, then `playwright test` with the
#      arguments given to this script.
#
# Environment. Every node, curl and bash this runs gets `env -i` and only:
#   PATH, HOME                     always;
#   PLAYWRIGHT_BROWSERS_PATH       e2e/.browsers, set here;
#   PLAYWRIGHT_DOWNLOAD_HOST,      the local zip server, set here and only
#   PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST   for `playwright install`;
#   CI and every E2E_* variable    only for `playwright test`, if set.
# Nothing else reaches Playwright: not a PLAYWRIGHT_* override of the caller
# (a download host, PLAYWRIGHT_HOST_PLATFORM_OVERRIDE, which changes the
# build downloaded, PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS), not the
# npm_config_playwright_* copies that yarn makes of .npmrc/.yarnrc settings
# (Playwright reads those too), not NODE_OPTIONS. The script warns when the
# caller has any of them. The variables are set here, not passed through
# turbo: turbo 2 (strict env mode) drops PLAYWRIGHT_* before the task runs,
# which is what keeps a caller's download host out, and a passThroughEnv
# would let it back in.
#
# Only linux x64 is pinned. Needs node, curl, sha256sum and find (GNU).
#
# Usage: scripts/e2e-exec.sh [playwright test arguments...]
set -euo pipefail
unset CDPATH

die() {
  echo "e2e-exec: error: $*" >&2
  exit 1
}

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." >/dev/null && pwd)"
e2e_dir="$repo_root/e2e"
browsers_dir="$e2e_dir/.browsers"
stamp_name=".e2e-exec-stamp"
stamp="$browsers_dir/$stamp_name"

[ "$(uname -s) $(uname -m)" = "Linux x86_64" ] \
  || die "e2e/browsers.sha256 pins the linux x64 builds only; this is $(uname -s) $(uname -m)."
node_bin="$(command -v node)" || die "node is not on PATH."
for tool in curl sha256sum find; do
  command -v "$tool" >/dev/null || die "$tool is not on PATH."
done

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
pin_out="$("${base_env[@]}" "$node_bin" "$repo_root/scripts/check-browser-pin.mjs" --entries)" || {
  printf '%s\n' "$pin_out"
  die "the browser pin does not match playwright-core (above). Nothing was downloaded."
}
zips=()
while IFS= read -r line; do
  case "$line" in
    "VERSION "*) core_version="${line#VERSION }" ;;
    "BROWSER_VERSION "*) browser_version="${line#BROWSER_VERSION }" ;;
    "CLI playwright "*) playwright_cli="${line#CLI playwright }" ;;
    "CLI bddgen "*) bddgen_cli="${line#CLI bddgen }" ;;
    "CORE "*) core_index="${line#CORE }" ;;
    "ZIP "*) zips+=("${line#ZIP }") ;;
    *) printf '%s\n' "$line" ;;
  esac
done <<< "$pin_out"
[ -n "${core_version:-}" ] && [ -n "${browser_version:-}" ] && [ -n "${playwright_cli:-}" ] \
  && [ -n "${bddgen_cli:-}" ] && [ -n "${core_index:-}" ] && [ "${#zips[@]}" -gt 0 ] \
  || die "scripts/check-browser-pin.mjs --entries printed an incomplete list."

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

# SHA-256 of every installed file, symlink and mode in the install
# directories, except the two markers Playwright itself writes there
# (INSTALLATION_COMPLETE, and DEPENDENCIES_VALIDATED on the first launch).
tree_digest() {
  local excl=() d
  for d in "${install_dirs[@]}"; do
    excl+=(! -path "$d/INSTALLATION_COMPLETE" ! -path "$d/DEPENDENCIES_VALIDATED")
  done
  (
    cd -- "$browsers_dir"
    find "${install_dirs[@]}" "${excl[@]}" -printf '%y %#m %p\t%l\n' | LC_ALL=C sort
    find "${install_dirs[@]}" -type f "${excl[@]}" -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum --
  ) | sha256sum | cut -d' ' -f1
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
  have="$(tree_digest)"
  [ -n "$want" ] && [ "$want" = "$have" ] || { echo "e2e-exec: the installed browser files changed since they were installed (tree $have, stamp ${want:-none})." >&2; return 1; }
  echo "browsers: installed from the checked zips, files unchanged (tree sha256 $have); not downloaded."
}

work=""
server_pid=""
# Stops the zip server (if this script started it and it still runs) and
# removes the temporary directory, on any exit.
stop_server() {
  [ -n "$server_pid" ] || return 0
  if [ -d "/proc/$server_pid" ]; then kill "$server_pid"; fi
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

install_browsers() {
  work="$(mktemp -d "${TMPDIR:-/tmp}/e2e-browsers.XXXXXX")"
  mkdir -p "$work/zips"
  curl --version | sed -n '1p'

  # a + b. Download and check each zip; nothing extracts anything yet.
  local z sha zpath zdir urls url got part name
  for z in "${zips[@]}"; do
    read -r sha zpath zdir urls <<< "$z"
    name="${zpath##*/}"
    mkdir -p "$work/zips/${zpath%/*}"
    part="$work/zips/$zpath.part"
    got=""
    for url in $urls; do
      echo "download: $url"
      if got="$("${base_env[@]}" curl -q --fail --silent --show-error --location \
            --proto '=https' --proto-redir '=https' --tlsv1.2 \
            --retry 3 --connect-timeout 30 --max-time 900 \
            --write-out '%{http_code} %{size_download} %{time_total} %{url_effective}' \
            --output "$part" "$url")"; then
        break
      fi
      echo "e2e-exec: warning: could not download $url; trying the next source." >&2
      got=""
    done
    [ -n "$got" ] || die "could not download $zpath from any source ($urls). Nothing was extracted."
    read -r http_code size seconds final_url <<< "$got"
    echo "  HTTP $http_code, $size bytes in ${seconds}s from $final_url"
    actual="$(sha256sum -- "$part" | cut -d' ' -f1)"
    echo "  sha256 $actual"
    if ! (cd -- "${part%/*}" && printf '%s  %s\n' "$sha" "${part##*/}" | sha256sum --check --status --strict -); then
      die "SHA-256 mismatch for $zpath downloaded from $final_url: got $actual, e2e/browsers.sha256 pins $sha. Nothing was extracted and e2e/.browsers was not touched."
    fi
    echo "  OK: matches e2e/browsers.sha256 ($name)"
    mv -f -- "$part" "$work/zips/$zpath"
  done

  # c. Only now the old install goes and the installer runs.
  [ ! -L "$browsers_dir" ] || die "e2e/.browsers is a symlink; remove it."
  rm -rf -- "$browsers_dir"
  mkdir -p "$browsers_dir"

  "${base_env[@]}" "$node_bin" "$repo_root/scripts/e2e-zip-server.mjs" \
    "$work/zips" "$work/port" "$work/server.log" "${zip_paths[@]}" &
  server_pid=$!
  local i
  for i in $(seq 1 100); do
    [ -s "$work/port" ] && break
    kill -0 "$server_pid" 2>/dev/null || die "the local zip server exited before listening."
    sleep 0.1
  done
  [ -s "$work/port" ] || die "the local zip server did not start listening within 10 s."
  local port host
  port="$(cat "$work/port")"
  host="http://127.0.0.1:$port"
  echo "zip server: $host (serves only the checked zips)"

  "${base_env[@]}" "PLAYWRIGHT_BROWSERS_PATH=$browsers_dir" \
    "PLAYWRIGHT_DOWNLOAD_HOST=$host" "PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST=$host" \
    "$node_bin" "$playwright_cli" install chromium --only-shell \
    || die "playwright install failed (above)."

  stop_server || die "the local zip server exited with an error."
  echo "zip server log:"
  sed 's/^/  /' "$work/server.log"
  # Every request was a GET of a checked zip, answered 200, and each zip was
  # asked for: the installer took what was checked and nothing else.
  local requests expected
  requests="$(sed '1{/^listening on /d}' "$work/server.log" | LC_ALL=C sort)"
  expected="$(for zpath in "${zip_paths[@]}"; do echo "GET /$zpath 200 $(stat -c %s -- "$work/zips/$zpath") bytes"; done | LC_ALL=C sort)"
  [ "$requests" = "$expected" ] || die "the installer did not download exactly the checked zips from the local server (log above)."

  for zdir in "${install_dirs[@]}"; do
    [ -f "$browsers_dir/$zdir/INSTALLATION_COMPLETE" ] || die "playwright install did not complete $zdir."
  done

  # d. One launch: fails if the host lacks a shared library the headless
  # shell needs, and confirms the version.
  "${base_env[@]}" "PLAYWRIGHT_BROWSERS_PATH=$browsers_dir" \
    "$node_bin" --input-type=module -e '
      const [core, want] = process.argv.slice(1);
      const { chromium } = await import(core);
      const browser = await chromium.launch();
      const version = browser.version();
      await browser.close();
      console.log(`launched: headless shell ${version}`);
      if (version !== want) {
        console.error(`e2e-exec: error: the headless shell is ${version}, the pin is for ${want}.`);
        process.exit(1);
      }' "$core_index" "$browser_version" \
    || die "the installed headless shell does not start on this host (above). Install the missing system libraries with the package manager; this script never runs --with-deps."

  # e. Stamp, written whole and then renamed.
  local digest
  digest="$(tree_digest)"
  printf '%s\ntree %s\n' "$pin_state" "$digest" > "$stamp.tmp"
  mv -f -- "$stamp.tmp" "$stamp"
  echo "browsers: installed from the checked zips (tree sha256 $digest)."
}

# 2.
if ! installed_and_verified; then
  install_browsers
fi
# The test run below replaces this shell (exec), so the EXIT trap would not
# run: clean up now.
cleanup
work=""
trap - EXIT

# 3. The suite, with the same clean environment plus CI and E2E_*.
test_env=("${base_env[@]}" "PLAYWRIGHT_BROWSERS_PATH=$browsers_dir")
[ -z "${CI+set}" ] || test_env+=("CI=$CI")
for name in $(compgen -e); do
  case "$name" in
    E2E_*) test_env+=("$name=${!name}") ;;
  esac
done

(cd -- "$repo_root" && "${base_env[@]}" bash scripts/compose-pages.sh)
cd -- "$e2e_dir"
"${test_env[@]}" "$node_bin" "$bddgen_cli"
exec "${test_env[@]}" "$node_bin" "$playwright_cli" test "$@"
