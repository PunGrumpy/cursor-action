# Plan 007: The workflow file catches up: script-free install, the bundle check in CI, two stale comments

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat a659233..HEAD -- .github/workflows/ci.yml action.yml README.md docs/content/behaviour.mdx` If any in-scope file changed since this plan was refreshed, compare the "Current state" excerpts against the live code before proceeding. On a mismatch, treat it as a STOP condition. Expected differences that are not a mismatch: other plans of the third run change the `exit-code` description in `action.yml`, the reference table and the "Work on the documentation site" section of `README.md`, and list item 5 and the end of `docs/content/behaviour.mdx`. None touches a line this plan edits.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: `plans/005-drive-built-action-in-ci.md` (Step 3 runs its `check.mjs`). Steps 1 and 2 depend on nothing.
- **Category**: dx
- **Planned at**: commit `4b603c1`, 2026-11-29. Refreshed at commit `a659233`, 2026-12-18: every excerpt and line number below was checked against that commit and still holds.
- **Unblocked**: the plan waited for a token with the `workflow` scope. `gh auth status` on 2026-12-18 lists `workflow` among the token's scopes.

## Why this matters

Three small changes were cut out of Plans 003, 004 and 005 because each one edits the workflow file. They are collected here so one credential fix unblocks all of them.

1. The action runs `npm ci --omit=dev`, which also runs this package's own `prepare` script. Every consumer's step log therefore shows `sh: husky: command not found`, and dependency lifecycle scripts stay enabled in the consumer's job although no dependency in the lockfile has one. `--ignore-scripts` removes both. The `Integration` CI job mirrors the action's install line so that CI proves the tree consumers get. The two lines must change together.
2. Plan 005 added `check.mjs`, which drives the built bundle with a scripted stand-in for the SDK and asserts the outputs, the log and the exit code. Nothing runs it automatically. Running it in the `Integration` job covers Ubuntu, Windows and macOS, and is the first proof that the driver works on Windows.
3. Two comments in `ci.yml` say the jobs stay out of the checkout so the repository's `.cursor/` config and hooks cannot influence the run. The action loads no Cursor settings (see `docs/content/behaviour.mdx`, "Isolation"), so the comments describe a risk that does not exist.

## Current state

- `action.yml:95-100`:

  ```yaml
  - name: Install action dependencies
    shell: bash
    run: |
      set -euo pipefail
      cd "$GITHUB_ACTION_PATH"
      npm ci --omit=dev --no-audit --no-fund
  ```

- `.github/workflows/ci.yml`, the `integration` job:

  Lines 117-118:

  ```yaml
  - name: Install runtime dependencies
    run: npm ci --omit=dev --no-audit --no-fund
  ```

  Lines 125-127:

  ```yaml
  # Stay out of the checkout so this repo's own .cursor/ config and
  # hooks cannot influence the run.
  "INPUT_WORKING-DIRECTORY": ${{ runner.temp }}
  ```

  The job's last step is `Reach the Cursor API with an invalid key` (ends at line 144). The job sets up Node.js 24 and installs no Bun.

- `.github/workflows/ci.yml`, the `smoke-test` job, lines 173-175:

  ```yaml
  # Run outside the checkout so this repo's own .cursor/ config and
  # hooks cannot influence the headless run.
  working-directory: ${{ runner.temp }}
  ```

- `docs/content/behaviour.mdx`, under "Why it installs instead of shipping one file", contains ``runs `npm ci --omit=dev` inside its own action directory``.

- `README.md:111`, under "CI and release notes":

  ```
  - The `Integration` jobs install the action's runtime dependencies and run it with an invalid key on Ubuntu, Windows, and macOS. Being rejected at authentication is the pass condition: it proves the dependency tree resolves and the SDK reaches Cursor, without spending an agent run.
  ```

- No entry in `package-lock.json` has `"hasInstallScript": true`. Check before you start: `grep -c '"hasInstallScript": true' package-lock.json` → `0`.

- After Plan 005, `.agents/skills/verify-cursor-action/scripts/check.mjs` exists, runs with `node` alone, prints one `ok` or `FAIL` line per scenario, and exits `1` on any `FAIL`.

Repo rules that apply (from `AGENTS.md`):

- "Run `bun run docs:reference` after any change to `action.yml`." This plan changes no input or output, so it must report no drift.
- "Add a changeset with `bun run changeset` for any change consumers can see." Write the file by hand as shown below. The CLI is interactive. `.github/`-only changes need none.
- Workflow comments explain why a line exists, in one or two lines, wrapped at about 80 columns.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Lint | `bun run lint` | exit 0 |
| Tests | `bun run test` | all pass |
| Build | `bun run build` | exit 0, `dist/` unchanged |
| Reference drift | `bun run docs:reference && git status --porcelain README.md docs/content/reference.mdx` | only this plan's own `README.md` edit |
| Docs install / typecheck / build | `bun install --cwd docs --frozen-lockfile`, `bun run docs:typecheck`, `bun run docs:build` | exit 0 |
| Bundle check | `node .agents/skills/verify-cursor-action/scripts/check.mjs` | one `ok` line per scenario, exit 0 |

## Scope

**In scope** (the only files you should modify):

- `.github/workflows/ci.yml`
- `action.yml` (the `npm ci` line)
- `docs/content/behaviour.mdx` (one phrase)
- `README.md` (one sentence)
- `.changeset/script-free-install.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `.github/workflows/release.yml`. Its `cancel-in-progress` setting is a separate finding in `plans/README.md`.
- The `build` job's `permissions` block. Also a separate finding.
- `package.json`, the lockfiles, `src/`, `dist/`, and the scripts under `.agents/`.
- The `prepare` script. Developers need it to install the git hooks.

## Git workflow

- Branch: `ci/workflow-catch-up`
- Three commits, in this order, in the repo's conventional-commit style (for example `ci: run integration without waiting for build`):
  1. `fix: install the action's dependencies without lifecycle scripts`. Files: `action.yml`, `docs/content/behaviour.mdx`, `.changeset/script-free-install.md`, and the install line of `.github/workflows/ci.yml`.
  2. `ci: drive the built action with a stubbed SDK on every OS`. Files: the new step in `.github/workflows/ci.yml`, `README.md`.
  3. `ci: say why the probe and the smoke test run in an empty directory`. Files: the two comments in `.github/workflows/ci.yml`.
- If your tooling needs each file in exactly one commit, fold the three `ci.yml` edits into one commit, `ci: mirror the script-free install, drive the built action, and fix two comments`, after the `fix:` commit.
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Skip lifecycle scripts at install time

In `action.yml`, change the install line to:

```yaml
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
```

In `.github/workflows/ci.yml`, `integration` job, change the "Install runtime dependencies" step to the same command:

```yaml
run: npm ci --omit=dev --ignore-scripts --no-audit --no-fund
```

In `docs/content/behaviour.mdx`, replace ``runs `npm ci --omit=dev` inside its own action directory`` with ``runs `npm ci --omit=dev --ignore-scripts` inside its own action directory``.

Create `.changeset/script-free-install.md` with exactly:

```md
---
"@pungrumpy/cursor-action": patch
---

The action installs its dependencies without running package scripts. The step log no longer shows `husky: command not found`, and nothing a dependency ships runs during the install.
```

**Verify**:

- `grep -c -- "--ignore-scripts" action.yml .github/workflows/ci.yml docs/content/behaviour.mdx` → each file reports `1`.
- The tree consumers get, in a scratch directory:

  ```sh
  SCRATCH="$(mktemp -d)"
  cp package.json package-lock.json "$SCRATCH/"
  mkdir "$SCRATCH/dist" && cp dist/index.mjs "$SCRATCH/dist/"
  ( cd "$SCRATCH" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund 2>&1 | tee install.log )
  grep -c "husky" "$SCRATCH/install.log"
  ( cd "$SCRATCH" && env "INPUT_API-KEY=invalid-key-used-to-probe-the-transport" \
      "INPUT_PROMPT=Say nothing." "INPUT_TIMEOUT=60" \
      "INPUT_WORKING-DIRECTORY=$(mktemp -d)" \
      "GITHUB_OUTPUT=$(mktemp)" "GITHUB_STEP_SUMMARY=$(mktemp)" \
      node dist/index.mjs 2>&1 | tee probe.log; true )
  grep -c "Invalid User API Key" "$SCRATCH/probe.log"
  grep -c -E "Cannot find module|ERR_MODULE_NOT_FOUND" "$SCRATCH/probe.log"
  ```

  → `npm ci` exits 0, and the three `grep -c` lines print `0`, `1` or more, `0`. The probe makes one request to Cursor's API with a key that cannot be valid. It is the same probe the `Integration` job runs.

- `bun run docs:reference && git status --porcelain README.md docs/content/reference.mdx` → no output.

### Step 2: Run the bundle check in CI

In `.github/workflows/ci.yml`, add this as the last step of the `integration` job, after `Reach the Cursor API with an invalid key`, at the same indentation as the other steps:

```yaml
# The step above stops at authentication. This one runs the committed
# bundle to a result with a scripted stand-in for @cursor/sdk and checks
# the outputs, the log, and the exit code a workflow reads.
- name: Drive the built action with a stubbed SDK
  run: node .agents/skills/verify-cursor-action/scripts/check.mjs
```

In `README.md`, append one sentence to the `Integration` bullet under "CI and release notes":

```
They then drive the same bundle with a scripted stand-in for the SDK and check the outputs, the log, and the exit code of each scenario.
```

**Verify**: `bun -e 'const w = Bun.YAML.parse(await Bun.file(".github/workflows/ci.yml").text()); console.log(w.jobs.integration.steps.at(-1).name)'` → `Drive the built action with a stubbed SDK`. `node .agents/skills/verify-cursor-action/scripts/check.mjs; echo "exit=$?"` → every line `ok`, `exit=0`.

### Step 3: Correct the two comments

In the `integration` job, replace the two comment lines above `"INPUT_WORKING-DIRECTORY": ${{ runner.temp }}` with one line at the same indentation:

```yaml
# The probe needs no repository, so it runs in an empty directory.
```

In the `smoke-test` job, replace the two comment lines above `working-directory: ${{ runner.temp }}` with one line at the same indentation:

```yaml
# The prompt needs no repository, so the agent runs in an empty directory.
```

**Verify**: `grep -c "hooks cannot influence" .github/workflows/ci.yml` → `0`.

### Step 4: Run the gate, then let CI prove the rest

**Verify** locally, each must exit 0: `bun run lint`, `bun run test`, `bun run build` followed by `git status --porcelain dist/` printing nothing, `bun install --cwd docs --frozen-lockfile`, `bun run docs:typecheck`, `bun run docs:build`.

Once a pull request is open, the three `Integration` jobs must pass, including the new step. That run is the first time the driver executes on Windows and Linux.

## Test plan

- The install: the scratch install and probe in Step 1, then the `Integration` job on three operating systems.
- The check in CI: the new step itself. If it fails on one OS, read its log. The fix belongs in `.agents/skills/verify-cursor-action/scripts/drive.mjs` or `check.mjs`, which this plan otherwise leaves alone. See the STOP conditions for the limit.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `action.yml` and the `integration` job run the identical line `npm ci --omit=dev --ignore-scripts --no-audit --no-fund`
- [ ] A scratch `npm ci --omit=dev --ignore-scripts --no-audit --no-fund` prints no line containing `husky`, and the probe prints `Invalid User API Key`
- [ ] The last step of the `integration` job is `Drive the built action with a stubbed SDK`
- [ ] `grep -c "hooks cannot influence" .github/workflows/ci.yml` → `0`
- [ ] `bun run lint`, `bun run test`, `bun run build`, `bun run docs:typecheck`, `bun run docs:build` exit 0, and `dist/` is unchanged
- [ ] On the pull request, `Integration (ubuntu-latest)`, `Integration (windows-latest)` and `Integration (macos-latest)` pass
- [ ] `git status --porcelain` lists only files from the in-scope list
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- The push is rejected for the `workflow` scope. The credential fix in "Status" has not been made.
- `grep -c '"hasInstallScript": true' package-lock.json` is not `0`. A dependency needs a script and `--ignore-scripts` would break it for consumers.
- `.agents/skills/verify-cursor-action/scripts/check.mjs` does not exist. Plan 005 has not landed. Steps 1 and 3 can still be done. Leave Step 2 out and say so.
- The new CI step fails on one operating system after two fix attempts. Report the log. A reviewer may decide to skip that OS with an `if:` on the step. Do not add the skip yourself.

## Maintenance notes

- Keep the two `npm ci` lines identical. If a future dependency needs an install script, `--ignore-scripts` breaks it silently on consumers' runners, and the `Integration` job is the only guard.
- Every new stub scenario needs a `CASES` entry in `check.mjs`, or CI does not cover it.
- `hung-cancel` costs eleven seconds per OS in the new step, and `lingering-handle` five more after Plan 006.
