# Plan 008: CI installs exactly the lockfile, and a publish is never cancelled halfway

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat a659233..HEAD -- .github/workflows/ci.yml .github/workflows/release.yml` Plan 007 edits `ci.yml` before this plan runs: it changes the `npm ci` line of the `integration` job, adds a last step to that job, and replaces two comments. Those differences are expected. Any other difference: compare the "Current state" excerpts against the live files, and on a mismatch treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: `plans/007-workflow-file-changes.md` (both edit `.github/workflows/ci.yml`)
- **Category**: dx
- **Planned at**: commit `a659233`, 2026-12-18

## Why this matters

Four small faults in the two workflow files, each with a concrete cost.

1. Every `bun install` in CI and in the release job runs without `--frozen-lockfile`. When `package.json` and `bun.lock` disagree, Bun resolves a fresh tree, rewrites the lockfile in the runner, and exits 0. The job then tests a dependency tree nobody committed.
2. The release workflow sets `cancel-in-progress: true`. A second push to `main` cancels a run that has already published to npm but has not yet moved the `v2` tag. The next run finds nothing to publish, so `v2` stays behind and consumers on `@v2` do not get the release.
3. The `build` job asks for `actions: write` and no step uses it. A pull request from a branch of this repository gets a token that can cancel or re-run workflows.
4. A comment in the release workflow says consumers pin `@v1`. The major is `v2`.

## Current state

`.github/workflows/ci.yml`, `build` job, lines 16-21:

```yaml
build:
  name: Build & Test
  runs-on: ubuntu-latest
  permissions:
    contents: read
    actions: write
```

`.github/workflows/ci.yml`, `build` job, lines 39-40:

```yaml
- name: Install dependencies
  run: bun install
```

`.github/workflows/ci.yml`, `docs` job, lines 70-73:

```yaml
- name: Install dependencies
  run: |
    bun install
    bun install --cwd docs
```

`.github/workflows/release.yml`, lines 8-10:

```yaml
concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true
```

`.github/workflows/release.yml`, lines 43-44:

```yaml
- name: Install dependencies
  run: bun install
```

`.github/workflows/release.yml`, lines 58-59:

```yaml
# Consumers pin `uses: PunGrumpy/cursor-action@v1`, so the major tag has to
# follow every release. Changesets only creates the exact `vX.Y.Z` tag.
```

Both lockfiles are committed and in sync at the planned commit: `bun install --frozen-lockfile` and `bun install --cwd docs --frozen-lockfile` both exit 0.

Repo rules that apply (from `AGENTS.md`):

- "Docs-only, `.github/`, and tooling-only changes need none" (no changeset).
- Workflow comments explain why a line exists, in one or two lines, wrapped at about 80 columns.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Docs install | `bun install --cwd docs --frozen-lockfile` | exit 0 |
| Lint | `bun run lint` | exit 0 |
| Parse a workflow | `bun -e 'console.log(Object.keys(Bun.YAML.parse(await Bun.file(".github/workflows/ci.yml").text()).jobs).join(","))'` | `build,docs,integration,smoke-test` |

## Scope

**In scope** (the only files you should modify):

- `.github/workflows/ci.yml`
- `.github/workflows/release.yml`

**Out of scope** (do NOT touch, even though they look related):

- Making the release wait for CI (`workflow_run` or `needs`). It changes when a release happens and is the maintainer's call.
- The `issues: write` permission in `release.yml`, the `npm install -g npm@latest` step, and pinning actions by SHA. Policy choices recorded as not planned.
- A `bun-version` pin on `oven-sh/setup-bun`.
- `action.yml`, `package.json`, the lockfiles, `src/`, `dist/`.

## Git workflow

- Branch: `ci/frozen-installs-and-safe-release`
- Three commits, conventional-commit style like the repo's history (for example `ci: run integration without waiting for build`):
  1. `ci: install exactly what the lockfiles record`. The four `bun install` lines.
  2. `ci: let a release run finish instead of cancelling it`. The `cancel-in-progress` line and the comment fix in `release.yml`.
  3. `ci: drop the unused actions permission from the build job`.
- Each commit body says why in one or two plain sentences.
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Freeze the installs

Change the four install commands:

- `ci.yml`, `build` job: `run: bun install --frozen-lockfile`
- `ci.yml`, `docs` job:

  ```yaml
  run: |
    bun install --frozen-lockfile
    bun install --cwd docs --frozen-lockfile
  ```

- `release.yml`: `run: bun install --frozen-lockfile`

**Verify**: `grep -c -- "--frozen-lockfile" .github/workflows/ci.yml .github/workflows/release.yml` → `ci.yml:3` and `release.yml:1`. `grep -n "bun install" .github/workflows/*.yml` → every line holds `--frozen-lockfile`. `bun install --frozen-lockfile && bun install --cwd docs --frozen-lockfile` → exit 0.

### Step 2: Never cancel a release run

In `release.yml`, replace the `concurrency` block with:

```yaml
# A cancelled run can stop after `changeset publish` and before the major tag
# moves, and the next run then finds nothing to publish. Runs queue instead.
concurrency:
  group: ${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: false
```

In the same file, replace `` `uses: PunGrumpy/cursor-action@v1` `` in the comment above "Move major version tag" with `` the major tag, such as `uses: PunGrumpy/cursor-action@v2` ``, so the sentence reads:

```yaml
# Consumers pin the major tag, such as `uses: PunGrumpy/cursor-action@v2`,
# so it has to follow every release. Changesets only creates the exact
# `vX.Y.Z` tag.
```

**Verify**: `grep -c "cancel-in-progress: false" .github/workflows/release.yml` → `1`. `grep -c "cursor-action@v1" .github/workflows/release.yml` → `0`.

### Step 3: Drop the unused permission

In `ci.yml`, `build` job, delete the line `actions: write`. The block becomes:

```yaml
permissions:
  contents: read
```

**Verify**: `grep -c "actions: write" .github/workflows/ci.yml` → `0`.

### Step 4: Check both files still parse

**Verify**: the "Parse a workflow" command for `ci.yml` prints `build,docs,integration,smoke-test`. The same command with `release.yml` prints `release`. `bun run lint` exits 0.

## Test plan

There is no unit under test. The proof is the pull request's own CI run: `Build & Test`, `Docs` and the three `Integration` jobs must pass with the frozen installs. The release change cannot be exercised before merge. Its proof is the parsed value in Step 2.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -n "bun install" .github/workflows/*.yml` shows `--frozen-lockfile` on every line
- [ ] `grep -c "cancel-in-progress: false" .github/workflows/release.yml` → `1`
- [ ] `grep -c "actions: write" .github/workflows/ci.yml` → `0`
- [ ] `grep -c "cursor-action@v1" .github/workflows/release.yml` → `0`
- [ ] Both workflow files parse (Step 4)
- [ ] `git status --porcelain` lists only the two in-scope files
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- `bun install --frozen-lockfile` or the `docs` one fails locally. A lockfile is out of date and the fix belongs in a separate change.
- A step in the `build` job turns out to call the Actions API (cache deletion, artifact upload with a token, `gh run`). Then `actions: write` is used and Step 3 must be left out.
- `.github/workflows/ci.yml` no longer has the lines in "Current state" beyond the differences the drift check names.

## Maintenance notes

- With `cancel-in-progress: false`, two quick merges run two release jobs back to back. The second one sees an already published version and does nothing, which is the intended outcome.
- If a future change needs `bun install` to update a lockfile in CI on purpose, it must drop the flag in that one step and say why in a comment.
- Deferred: gating the release on a green CI run. Today a commit that fails `Integration` on Windows can still publish.
