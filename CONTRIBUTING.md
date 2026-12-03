# Contributing

## Commits

This project follows [Conventional Commits](https://www.conventionalcommits.org/).

### Format

```
<type>(<scope>): <short description>

[optional body]

[optional footer]
```

### Types

| Type | When to use |
|---|---|
| `feat` | New feature or behavior |
| `fix` | Bug fix |
| `refactor` | Code restructure with no behavior change |
| `style` | CSS/SCSS/formatting changes only |
| `perf` | Performance improvement |
| `test` | Add or update tests |
| `docs` | Documentation only |
| `build` | Dockerfiles, Cargo dependencies, toolchain pins |
| `ci` | GitHub Actions workflows |
| `chore` | Tooling, config, lockfile, deps |

### Scopes

Scopes map to packages/apps in the monorepo:

| Scope | Path |
|---|---|
| `web` | `web/` |
| `kafka-viz` | `apps/kafka-viz/` |
| `angular-demo` | `archive/angular-demo/` (offline, not a workspace) |
| `doom64` | `apps/doom64-wasm/` |
| `ui` | `packages/ui/` |
| `config` | `packages/config/` |
| `bff-api` | `services/bff-api/` |
| `rust-api` | `services/rust-api/` |
| `edge-proxy` | `services/edge-proxy/` |
| `workspace` | Root monorepo config (`package.json`, `turbo.json`, `yarn.lock`) |
| `deps` / `deps-dev` | Dependency updates opened by Dependabot (see "Dependency updates" below) |

Omit scope only for cross-cutting changes that don't fit a single package.

### Examples

```
feat(kafka-viz): add a multi-broker scenario with partition replicas

fix(kafka-viz): rename unused broker param to _broker to satisfy strict TS

refactor(web): split Button styles into typed constants to fix TS2559

style(ui): reorder Button class names, no behavior change

ci: add BFF and Rust API deploy hooks for Render.com

chore(workspace): register apps/kafka-viz and apps/angular-demo as workspaces

docs(contributing): add commit conventions
```

### Rules

- **Subject line**: imperative mood, lowercase, no trailing period, max 72 chars
- **Body**: use when the *why* isn't obvious from the subject; wrap at 72 chars
- **Breaking changes**: add `BREAKING CHANGE:` in the footer (or `!` after scope)
- **Atomic commits**: one logical change per commit — avoid mixing unrelated scopes
- **Do not commit**:
  - Build artifacts (`dist/`, `target/`, `*.tsbuildinfo`, `*.timestamp-*.mjs`)
  - Secrets or `.env` files
  - Generated lock file changes unless deps actually changed
- **Do not put claude signature**: The `Co-Authored-By: Claude Sonnet 4.6 noreply@anthropic.com` part is unecessary.

### Releases

Tags follow semver with a pre-release label: `v1.0.0-beta.1`, `v1.0.0-beta.2`, `v1.0.0`.

Tags only mark a release; they do not trigger a deploy. The GitHub Pages deploy
(`.github/workflows/pages.yml`) runs on every push to `main`.

```bash
git tag v1.0.0-beta.2
git push origin v1.0.0-beta.2
```

## Workspaces and the registry

yarn 1 links a workspace only when its version satisfies the range a sibling
asks for. Otherwise it fetches that name from the npm registry, without a
warning, and installs whatever is published there. A prerelease is enough to
trigger it: `"*"` does not match `1.0.0-beta.1`, so while the `e2e` workspace
was being added, `"web": "*"` installed an unrelated `web` package from npm.
`workspace:*` is no way out: yarn 1.22 treats it as a version with no match.

Rules:

- **Internal names never resolve outside this repository.** `.npmrc` sends
  the `@jpfig` scope to a closed local port over https, so any `@jpfig/*`
  lookup fails before any header (a token included) is sent, instead of
  reaching npm. `strict-ssl false` anywhere turns that off. The unscoped
  names (`web`, `bff-api`, `edge-proxy`, `rust-api`) are taken on npm by
  others or free to claim; for them the guard is `scripts/check-lockfile-sync.mjs`, which fails on a
  workspace range the local version does not satisfy and on any `yarn.lock`
  entry named like a workspace or the root package, or aliased to one
  (`web@*`, `@jpfig/config@^1.0.0`, `foo@npm:web@^0.0.2`).
- **A workspace range matches the workspace's version.** `"*"` only works
  for a plain version (`0.1.0`). A prerelease needs an explicit range that
  contains it, such as `"web": "^1.0.0-beta.1"`, never `"*"`. The PR that
  bumps a workspace version updates the ranges of its dependents.
- **No lifecycle scripts.** `.yarnrc` sets `ignore-scripts true` (and
  `.npmrc` sets `ignore-scripts=true` for npm and npx): `yarn install` runs
  no `preinstall`, `install` or `postinstall` of any package (dependencies,
  workspaces and the root) and no implicit `node-gyp rebuild`, on your
  machine as in CI and the deploys. `yarn run` and `yarn <script>` are not
  affected, and every `yarn run` from the root exports
  `npm_config_ignore_scripts=true` to its children, so a script that calls
  `npm ci` or `npx` installs without scripts too. This only stops code from running at install time: a
  dependency's code still runs when you build or test, and a `bin` it ships
  runs when called.
- **Install and add from the repository root.** There, this repository's
  `.npmrc` and `.yarnrc` win over the ones in your home directory. In a
  subdirectory or a workspace (`cd web && yarn add ...`, and also
  `yarn workspace web add ...`), `~/.npmrc` and `~/.yarnrc` win: an
  `ignore-scripts false` or a `@jpfig:registry` there takes effect. To add
  a dependency to a workspace, edit its `package.json` and run
  `yarn install:all` from the root, or check first with
  `yarn config get ignore-scripts` (and `yarn config get @jpfig:registry`)
  in the folder you run from.

Packages in `yarn.lock` that declare install scripts today, and why nothing
needs them:

| Package | Script | Without it |
|---|---|---|
| `esbuild` (vite, wrangler) | `postinstall: node install.js` | The native binary comes from the optional dependency `@esbuild/<platform>`; the script only checks it and replaces the JS launcher with the binary. |
| `workerd` (wrangler) | `postinstall: node install.js` | Same, with `@cloudflare/workerd-<platform>`. |
| `@parcel/watcher` (sass) | `install: node scripts/build-from-source.js` | Builds only with `npm_config_build_from_source=true`; the prebuilt `@parcel/watcher-<platform>` is used. |

The Playwright packages declare no install script; browsers are downloaded
by `scripts/e2e-exec.sh` (the `e2e` script), which checks them against
`e2e/browsers.sha256` (see "Playwright upgrades"), never by `yarn install`.
Do not run `playwright install` by hand for this repository. If a new
dependency really needs its script, run that one step explicitly and write it
here (for example `node node_modules/esbuild/install.js`); do not turn
`ignore-scripts` off.

Installing locally:

```bash
yarn install:all   # node scripts/check-lockfile-sync.mjs, then yarn install
```

yarn 1 does not run the root `preinstall` either when `ignore-scripts` is on,
so the guard cannot hook into a bare `yarn install`. Use `yarn install:all`,
or run `node scripts/check-lockfile-sync.mjs` before `yarn install`, and
again before committing a `yarn.lock` that changed.

Adding a workspace:

1. Name it `@jpfig/<name>`, so `.npmrc` covers it. An unscoped name needs a
   reason in the PR.
2. Give it `"private": true` and a version. If no glob in the root
   `workspaces` covers its folder, add the folder there.
3. Dependents ask for it with a range its version satisfies (see above).
4. Run `yarn install:all`. `yarn -s workspaces info` lists it with an empty
   `mismatchedWorkspaceDependencies`, and the `yarn.lock` diff has no entry
   with its name.
5. Add `<name>` as a commit scope in the "Scopes" table above.

## Dependency updates (Dependabot)

Configuration: `.github/dependabot.yml`. Every Monday Dependabot opens pull
requests against `develop` (the default branch) for npm (yarn 1, root and
workspaces), Cargo (`services/rust-api`), the base images in
`services/rust-api/Dockerfile` and the GitHub Actions in `.github/workflows/`.
Minor and patch updates are grouped; each major update is its own PR.

Cooldown: Dependabot waits 7 days after a release before proposing it, but
only for the dependency the PR is about. Transitive versions pulled into
`yarn.lock` with it, and Cargo lockfile-only updates, can be hours old.
Security updates skip the cooldown on purpose. PR CI closes that gap: the
lockfile entry age gate fails any PR that adds a version younger than 7 days
(see "Lockfile entry age" below).

Nothing is merged automatically. A Dependabot PR gets the same review as any
other PR, plus the checks below.

```bash
gh pr view <n> --json author,headRefName,isCrossRepository
git fetch origin develop "+pull/<n>/head:dependabot-<n>"
git diff --stat origin/develop...dependabot-<n>
# Gate code from develop (never the PR branch's), with the scripts/lib/
# modules both gates import (lockfile grammar, output escaping).
gate="$(mktemp -d)"; mkdir "$gate/lib"
for f in advisory-gate.mjs lock-entry-ages.mjs lib/lockfile-grammar.mjs lib/gate-report.mjs; do
  git show "origin/develop:scripts/$f" > "$gate/$f"
done
node "$gate/lock-entry-ages.mjs" --base origin/develop --head dependabot-<n>
```

1. **Author.** `author.login` is `app/dependabot`, `headRefName` starts with
   `dependabot/` and `isCrossRepository` is `false`. A PR from a fork that
   copies a Dependabot title is an ordinary external PR.
2. **Scope.** The diff only touches what the title says: `package.json` files
   and `yarn.lock`; `Cargo.toml`/`Cargo.lock`; a `FROM` line of the
   Dockerfile; or `uses:` lines in workflows. Anything else: close the PR.
3. **Lockfile.**
   - `yarn.lock`: every new `resolved` URL points to `registry.yarnpkg.com` or
     `registry.npmjs.org`, and every changed version has a new `integrity`.
     New packages (not only new versions) must be explained by the update.
     Look for duplicate versions with `yarn why <package>`.
   - `Cargo.lock`: every `source` is
     `registry+https://github.com/rust-lang/crates.io-index` and every changed
     version has a new `checksum`. Look for duplicates with
     `cargo tree -d --locked` in `services/rust-api`.
   - Dockerfile: the new digest is what the registry serves for that tag (the
     command is in the Dockerfile header). Dependabot does not edit the
     `# image:tag (read <date>)` comment above the `FROM`; refresh it in a
     follow-up PR.
   - Workflows: the new SHA is the commit of the tag in the comment, it
     descends from the old SHA, and it is on the action's default branch:

     ```bash
     gh api repos/<owner>/<action>/commits/<tag> --jq .sha        # = new SHA
     gh api repos/<owner>/<action>/compare/<old-sha>...<new-sha> --jq .status
     # -> ahead
     gh api repos/<owner>/<action>/compare/<new-sha>...<default-branch> --jq .status
     # -> ahead or identical
     ```

4. **Age.** Automatic: the "Lockfile entry age" step of `node-checks` fails
   if any new version in `yarn.lock` or `Cargo.lock`, direct or transitive,
   is younger than 7 days or could not be looked up. To see the table
   locally, run develop's copy as above (not the PR branch's: a PR can edit
   the script). For actions, which the gate does not cover, use
   `gh release view <tag> -R <owner>/<action> --json publishedAt`. A security
   update can be younger: read the advisory linked in the PR, and if it cannot
   wait, add an exception (see "Lockfile entry age").
5. **Provenance (npm).** For each package the PR updates directly:
   `node scripts/npm-release-facts.mjs <package> <old-version> <new-version>`.
   It reads `https://registry.npmjs.org/<package>/<version>` (`_npmUser`,
   `dist.attestations.url`, `scripts`, `maintainers`) and the provenance
   attestation (source repository, ref and workflow), and flags lost
   provenance, a different source repository, new install scripts and a
   different publisher or maintainer list. For crates, check `published_by`
   at `https://crates.io/api/v1/crates/<name>/<version>`; for images,
   `docker buildx imagetools inspect <image>@<digest> --format
   '{{json .Provenance}}'` when the publisher attaches provenance.
6. **Changelog.** Read the release notes in the PR body. For a major update,
   read the migration notes and check the code that uses the package; if code
   must change, close the PR and do the upgrade in a `feature/*` branch.
7. **Not covered by PR CI.** These run only in deploy workflows (push to
   `main`, with deploy permissions or secrets), so a green PR says nothing
   about them: `actions/upload-pages-artifact` and `actions/deploy-pages`
   (`pages.yml`) and `wrangler` (`edge-proxy.yml`). For these, read the full
   diff between the old and new SHA or version, including the built `dist/`
   of an action, before merging. `actions/upload-artifact` does run on pull
   requests (the `e2e` job of `ci.yml` on every PR, and `links.yml` on PRs
   that touch a seed or the link verifier), with a read-only token and no
   secrets, so a green PR shows it still uploads; read its diff all the same.
   The `e2e` job also runs the end-to-end suite with a freshly downloaded
   browser on every PR. It is not a required check yet: look at its
   conclusion before merging (see "End-to-end results and artifacts" below).
8. **CI.** `node-checks` and `rust-checks` are green, `rust-checks` actually
   built Rust for Cargo and Docker PRs, the advisory gate reports no new
   advisories (see "Dependency advisories" below) and the lockfile entry age
   gate passed without a new exception you did not approve. Dependabot PRs run CI with a read-only token and no
   secrets, like a pull request from a fork. To try the branch locally, never
   run lifecycle scripts: `yarn install --ignore-scripts`, as CI does.
9. **Merge.** Squash into `develop`, by hand. To refresh a Dependabot branch,
   comment `@dependabot rebase` on the PR.

### Rust toolchain upgrades

The Rust version is pinned in three places: the `rust` image tag in
`services/rust-api/Dockerfile`, `expected="X.Y.Z"` in the Dockerfile's rustc
check, and `RUSTUP_TOOLCHAIN` in `.github/workflows/ci.yml`. Dependabot
proposes new minor and patch `rust` tags (majors are ignored) but only edits
the first. Its PR therefore fails on purpose: the "Rust version agrees" step
of `rust-checks` (`scripts/check-rust-toolchain.sh`) annotates the Dockerfile
with the values to change. The same PR must set all three to the new version:
add the two edits to the Dependabot branch, or close it and open a
`feature/*` PR with the tag, digest and both edits.

### Playwright upgrades

`playwright-core` (pinned by `yarn.lock`) decides which browser builds
`playwright install` downloads: its `browsers.json` names the Chrome headless
shell version and the ffmpeg revision. The installer checks only the HTTP
status and the size of what it downloads, so `e2e/browsers.sha256` pins the
SHA-256 of both zips, and `scripts/e2e-exec.sh` (the `e2e` script, locally
and in CI) checks them before anything is extracted, then serves the checked
zips to the installer from `127.0.0.1`. For the headless shell it also
checks that the SLSA provenance published next to the zip names the pinned
SHA-256. Browsers go to `e2e/.browsers/` (git-ignored), never to
`~/.cache/ms-playwright`; a stamp there skips the download while the
installed files are unchanged (it catches accidental drift, not someone who
can write to that directory).

A PR that updates Playwright (Dependabot's `playwright` group, or by hand)
changes `yarn.lock` but not the pin, so it fails on purpose: the "Browser pin
agrees" step of `node-checks` (`scripts/check-browser-pin.mjs`) annotates
`e2e/browsers.sha256` with the new version and the zip paths and URLs to
check. The same PR must update the pin:

1. Install the PR's dependencies (`yarn install:all`) and run
   `node scripts/check-browser-pin.mjs`. Its error lists, for the new
   `playwright-core`, the path of each zip and where to download it.
2. Find the headless shell in the Chrome for Testing version endpoint, which
   gives the bucket URL:

   ```bash
   v=<headless shell version, from the error>
   curl -fsS "https://googlechromelabs.github.io/chrome-for-testing/$v.json" \
     | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8"));
       console.log(d.downloads["chrome-headless-shell"].find((x) => x.platform === "linux64").url)'
   ```

3. Pin the headless shell as its publisher serves it. What the pin proves:
   these are the bytes Google's Chrome for Testing bucket served, over TLS,
   on that day, and a code owner reviewed the change. The Playwright CDN URL
   is not a second witness: on 2026-11-28 it was a 307 redirect to the same
   bucket object. Into a new, empty directory, without extracting or running
   anything:

   ```bash
   dir="$(mktemp -d)"
   bucket="https://storage.googleapis.com/chrome-for-testing-public/$v/linux64/chrome-headless-shell-linux64.zip"
   # The zip and its SLSA provenance, from the bucket.
   curl -fsS --proto '=https' -D "$dir/zip.headers" -o "$dir/shell.zip" "$bucket"
   curl -fsS --proto '=https' -D "$dir/prov.headers" -o "$dir/shell.zip.intoto.jsonl" "$bucket.intoto.jsonl"
   node scripts/e2e-verify.mjs sha256 "$dir/shell.zip"
   sha256sum "$dir/shell.zip.intoto.jsonl"
   grep -i -E '^(etag|x-goog-generation|content-length|last-modified):' "$dir"/*.headers
   # The provenance must name that SHA-256 as its one subject, signed with
   # the same key id and built by the same builder as the current
   # "provenance" line of e2e/browsers.sha256 (a different one is a finding:
   # stop and ask).
   node scripts/e2e-verify.mjs provenance "$dir/shell.zip.intoto.jsonl" "<sha256 printed above>" \
     "<builder from the provenance line>" "<keyid from the provenance line>"
   # The Playwright URL must redirect to the same object (same generation).
   curl -sSI --proto '=https' "https://cdn.playwright.dev/builds/cft/$v/linux64/chrome-headless-shell-linux64.zip" \
     | grep -i -E '^(HTTP|location):'
   curl -sSI --proto '=https' "$bucket" | grep -i -E '^(etag|x-goog-generation):'
   ```

   If the provenance does not name the zip's SHA-256, or the Playwright URL
   serves a different object (another ETag or generation, or a 200 of its
   own with other bytes), stop: do not pin, do not switch to another way of
   getting the browser, and open an issue with what you saw; the Playwright
   update waits for that decision. The provenance's
   DSSE signature cannot be verified: it names a Google Cloud KMS key whose
   public key is not published outside the bucket. So the provenance is the
   publisher's claim, not a second proof; record what it says.

   Another observer, when there is one: nixpkgs pins the NAR hash of the
   same build in `pkgs/development/web/playwright/chromium-headless-shell.nix`
   (`x86_64-linux`). If nixpkgs has this version, compare it with the
   installed tree after step 6 (as for ffmpeg below,
   `node scripts/e2e-verify.mjs nar e2e/.browsers/chromium_headless_shell-<revision> INSTALLATION_COMPLETE DEPENDENCIES_VALIDATED`).
   If it does not, say so in `e2e/browsers.sha256`. Either way, record in
   the pin's comment the run of the `e2e` job of this PR that downloaded the
   new zip on a GitHub-hosted runner (run id, size, generation): another
   network and another date, but the same script, so not a second observer.
4. ffmpeg has one publisher (the three Playwright mirrors are all
   Microsoft's). Download it from two mirrors listed in the error and check
   that the hashes agree. Then look for the same revision in nixpkgs
   (`pkgs/development/web/playwright/ffmpeg.nix`, `x86_64-linux`, a NAR hash
   of the zip's contents, as `fetchzip` pins it) and, after step 6, compare:

   ```bash
   node scripts/e2e-verify.mjs nar e2e/.browsers/ffmpeg-<revision> INSTALLATION_COMPLETE DEPENDENCIES_VALIDATED
   # must print the sha256-... of ffmpeg.nix
   ```

   Record the nixpkgs commit and hash in `e2e/browsers.sha256`, or that
   there is none yet (then the ffmpeg hash is trust on first use).
5. Edit `e2e/browsers.sha256`: the `playwright-core` line, both
   `<sha256>  <path>` lines, the `provenance <path> <builder> <keyid>` and
   `generation <path> <x-goog-generation>` lines of the headless shell, and
   the comments (versions, URLs, date, sizes, the provenance's SHA-256 and
   generation, the witnesses). `scripts/e2e-exec.sh` checks the provenance
   again each time it downloads the zip (not when it reuses an unchanged
   install, which needs no network): missing or unreadable provenance,
   another subject, builder or key id fail; another object generation with
   the same SHA-256 is only a warning.
6. Run `node scripts/check-browser-pin.mjs` (must print `Result: PASS`),
   `yarn why playwright-core` (one version only) and
   `yarn turbo run e2e`, which downloads the zips again, checks
   them against the new pin and installs them.

Push the edits to the Dependabot branch, or close it and open a `feature/*`
PR with the update and the pin. `e2e/browsers.sha256` and `e2e/package.json`
need a code owner's review.

### End-to-end results and artifacts

The `e2e` job of `ci.yml` uploads `e2e-summary-attempt-<n>` on every run
and `e2e-traces-attempt-<n>` (traces, videos, screenshots, the HTML report)
when a test failed, timed out or passed only on its retry. Anyone signed in
to GitHub can download them.

- **What to trust.** Both artifacts are written by the pull request's own
  code, so they are that PR's claim. The fact is the job's conclusion as
  GitHub records it (the check on the PR, or the jobs API).
- **Opening a trace from a PR you did not write** (a fork, Dependabot, or
  any PR you have not read): open the `trace.zip` in
  https://trace.playwright.dev, or with `yarn playwright show-trace <file>`
  from a checkout of `develop` (installed with `yarn install
  --ignore-scripts`). Never run `show-report` or `show-trace` in the PR's
  checkout: that runs the PR's `node_modules` and config. Do not open the
  artifact's `report/html/index.html` directly either: it is a page the
  PR's code wrote.
- **Measuring the job** (for example, before making `e2e` a required
  check): take conclusions, durations and attempts from the GitHub jobs
  API, leave out runs from forks, and read `summary.json` only for detail,
  never as the result.

## Dependency advisories

`scripts/advisory-gate.mjs` checks every version in `yarn.lock` and
`services/rust-api/Cargo.lock` against [OSV](https://osv.dev) (GitHub
Advisory Database and RustSec, the data behind the Dependabot alerts). It
needs no token and installs nothing.

- **PR CI** (`node-checks`, ratchet mode): fails if the PR adds an advisory
  that the base branch does not have, for the same package and workspace,
  unless the allowlist accepts it. Any severity counts. Moving a vulnerable
  package from `devDependencies` to `dependencies` also counts as new. The
  gate code comes from the base branch, so a PR that edits the script is
  judged by the old version. Allowlist entries the PR adds or edits show up
  as warnings: they already apply in that run, so the reviewer approves them.
- **Weekly** (`.github/workflows/advisories.yml`, absolute mode on
  `develop`): fails on every advisory the allowlist does not accept, so the
  existing ones stay visible until they are fixed.
- **Bootstrap (`release`/`main`):** while the base branch has no
  `scripts/advisory-gate.mjs`, CI fetches `develop` and requires the PR's
  gate files (`scripts/advisory-gate.mjs`, `scripts/lib/*.mjs` that CI copies)
  to be develop's, same mode and blob; then develop's copy runs. Any
  difference, a missing file included, or a failed fetch is exit 2. Until
  `release`/`main` receive the gate through a promotion, PRs to them pass
  only when their gate files are byte-identical to develop's (a hotfix
  branched from `main` does not have them and fails): promote `develop`
  first.
- **How CI runs both gates** (the weekly run does the same for the advisory
  gate): with a clean environment (`env -i` with only `PATH`, `HOME` and
  `GITHUB_STEP_SUMMARY`, so `NODE_OPTIONS`, TLS, CA and proxy variables of
  the job never reach them), and exit 0 counts as a pass
  only if the output has exactly one line `Result: PASS`. An exit 0 without
  it (e.g. a CLI guard that did not start the gate) is exit 2.
- Both fail if an allowlist entry is invalid, expired, or further away than
  its severity allows (exit 1), and fail closed (exit 2, nothing checked) if
  OSV cannot be queried or a lockfile does not validate. The lockfiles are
  read with a closed grammar: only the lines yarn 1 and Cargo write (known
  field names, unquoted, once each, exact indentation; `resolved` a plain
  `https://` registry URL), so the gate cannot read a different version than
  the one yarn or Cargo installs. `version` must be SemVer and, in
  `yarn.lock`, match the `resolved` tarball name (`<name>-<version>.tgz`),
  with every key naming the same package. A hand-edited lockfile that yarn
  would still accept can fail here: regenerate it with `yarn install`.

Run it locally the way a reviewer should, with the `develop` copy of the
script against the PR branch:

```bash
git fetch origin develop "+pull/<n>/head:pr-<n>"
# "$gate": develop's copy of the gate code, as in "Dependency updates (Dependabot)".
node "$gate/advisory-gate.mjs" --mode ratchet --base origin/develop --head pr-<n>
node "$gate/advisory-gate.mjs" --mode absolute --head origin/develop   # all debt
```

A lockfile that the base does not have (e.g. `Cargo.lock` in a promotion
PR into a branch that predates it) counts as empty: every advisory of the
head in it is new. Missing in the head is exit 2.

### Accepting an advisory (`security/advisory-allowlist.json`)

Upgrading is the default. An entry is a decision that the advisory does not
affect this project, in VEX terms, with a date to look at it again:

```json
{
  "id": "GHSA-xxxx-xxxx-xxxx",
  "ecosystem": "npm",
  "package": "react-router",
  "version": "6.30.6",
  "paths": ["web"],
  "reason": "Why the vulnerable code cannot be reached here, in one or two sentences.",
  "justification": "vulnerable_code_not_in_execute_path",
  "reviewBy": "2027-02-17"
}
```

- `id`: GHSA, RUSTSEC or CVE id; aliases match (one entry for
  GHSA-m665-v7pm-7grj also covers its RUSTSEC id).
- `ecosystem`: `npm` or `crates.io`. `version` (exact) or `range`
  (`>=6.0.0 <7.0.0`; comparators `>= > <= < =`), not both.
- `paths`: the workspaces the decision covers (`web`, `apps/ohara/front`,
  `services/rust-api`, `.` for the root). A new workspace that pulls in the
  same package is a new finding.
- `justification`: one of `component_not_present`,
  `vulnerable_code_not_present`, `vulnerable_code_not_in_execute_path`,
  `vulnerable_code_cannot_be_controlled_by_adversary`,
  `inline_mitigations_already_exist`.
- `reviewBy`: at most 30 days ahead for critical, high or unknown severity,
  90 days for the rest; for this limit the severity is the highest of
  GitHub's label and the CVSS v3 score. The gate warns 14 days before and
  fails the day after. An entry that no longer matches anything (e.g. after
  the upgrade) does not fail: it gets a warning to remove it.

Severity comes from the OSV record: GitHub's label (`database_specific.severity`)
when there is one, else the CVSS v3 base score, else `info` for RustSec
informational advisories (unmaintained, unsound), else `unknown`.

## Lockfile entry age

`scripts/lock-entry-ages.mjs` runs in PR CI (`node-checks`, every PR, not
only Dependabot's). It compares the PR's `yarn.lock` and
`services/rust-api/Cargo.lock` with the base branch's and fails if a
`name@version` the PR adds, direct or transitive, was published less than
7 days ago (npm registry `time`, crates.io `created_at`). Exactly 7 days
passes. Removed versions do not count, and neither does a change of only
`resolved`, `integrity` or `checksum` for the same `name@version`.

- Exit 1: a version too young and not accepted, an exception that is
  invalid or expired, or `security/lock-age-allowlist.json` deleted.
- Exit 2, not checked: a registry lookup failed (network, HTTP error, version
  missing or unpublished), or a lockfile entry is outside the closed grammar
  of the advisory gate. Git, tarball, `file:` and other-registry sources fail
  here with no exception possible: there is no registry publish date. Cargo
  path dependencies and workspace members (no `source`) are skipped.
- A lockfile the base does not have counts as empty: every entry of the
  head is new and checked (promotion PRs into `release`/`main`, which
  predate `Cargo.lock`). Missing in the head is exit 2.
- Like the advisory gate, CI runs the base branch's copy of the script and
  of the `scripts/lib/` modules it imports, so a PR that edits them is
  judged by the old version. The base copy is used once the base has
  `security/lock-age-allowlist.json`. Before that (PRs to `release`/`main`
  until they receive the gate through a promotion), CI fetches `develop` and
  requires the PR's `scripts/lock-entry-ages.mjs`,
  `scripts/lib/lockfile-grammar.mjs` and `scripts/lib/gate-report.mjs` to be
  develop's, same mode and blob; then develop's copy runs, with a warning.
  Any difference, a missing file included, or a failed fetch is exit 2:
  until then, PRs to `release`/`main` pass only when their gate files are
  byte-identical to develop's; promote `develop` first. Reviewers run
  develop's copy the same way (commands in
  "Dependency updates (Dependabot)").
- Same clean environment and positive proof as the advisory gate: `env -i`
  with only `PATH`, `HOME` and `GITHUB_STEP_SUMMARY`; exit 0 counts only
  with exactly one `Result: PASS` line.

The usual fix is to wait, or to keep the previous version (in `yarn.lock`,
pin the range to the older entry; in Cargo, `cargo update -p <crate>
--precise <older>`).

### Asking for an exception (`security/lock-age-allowlist.json`)

Only when the version cannot wait, typically a security fix. Add an entry in
the same PR and explain it in the PR description; the gate lists it as a
warning, and `security/` changes need the owner's review:

```json
{
  "ecosystem": "npm",
  "package": "example-package",
  "version": "1.2.3",
  "ghsa": "GHSA-xxxx-xxxx-xxxx",
  "reason": "Why this version cannot wait 7 days, in one or two sentences.",
  "reviewBy": "2026-12-01"
}
```

- `ecosystem`: `npm` or `crates.io`; `package` is the exact package name
  (the real one, not an alias) and `version` one exact SemVer version: no
  ranges, `*` or dist-tags. One entry per version.
- Do not delete the file, even when it is empty: its presence in the base
  branch is what makes CI run the base's copy of the gate. A PR that deletes
  it fails the gate (exit 1).
- `ghsa`: the advisory the young version is needed for.
- `reviewBy`: at most 30 days ahead. The day after, the entry fails every PR
  until it is removed (by then the version is old enough).
- An exception accepts the age only: the registry lookup must still succeed.
