# Plan 015: The npm package holds what the action runs and nothing else

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat a659233..HEAD -- package.json` If `package.json` changed since this plan was written, compare the "Current state" excerpt against the live file before proceeding. On a mismatch, treat it as a STOP condition. Expected difference that is not a mismatch: another plan changes the `@cursor/sdk` range and adds an `overrides` field.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: tech-debt
- **Planned at**: commit `a659233`, 2026-12-18

## Why this matters

The release workflow publishes this repository to npm as `@pungrumpy/cursor-action`. `package.json` has no `files` field, so the tarball holds everything git tracks: 107 files and 780 kB, including the documentation site (`docs/`), the tests, `plans/`, agent skills under `.agents/`, and editor settings for four editors. None of it is used by someone who installs the package.

Two more fields mislead tools. `"module": "src/index.ts"` points bundlers at TypeScript source that is not meant to be consumed. And nothing declares the Node.js version the code needs, although `@cursor/sdk` requires 22.13 and `action.yml` checks for exactly that.

## Current state

`package.json:21-27`:

```json
  "type": "module",
  "main": "dist/index.mjs",
  "module": "src/index.ts",
  "publishConfig": {
    "access": "public",
    "registry": "https://registry.npmjs.org/"
  },
```

There is no `files` field and no `engines` field.

What the tarball holds today: `npm pack --dry-run --json` reports 107 entries, 782 746 bytes unpacked, with these top-level names: `__tests__ .agents .changeset .claude .cursor .github .husky .vscode .zed AGENTS.md CHANGELOG.md LICENSE README.md SECURITY_MODEL.md action.yml bun.lock dist docs oxfmt.config.ts oxlint.config.ts package.json plans scripts src tsconfig.json tsdown.config.ts`.

npm always includes `package.json`, `README.md` and `LICENSE`, whatever `files` says. It never includes `package-lock.json`. `CHANGELOG.md` is not included on its own by npm 11 (checked with npm 11.21.3), so the allowlist names it.

How the action is actually consumed: workflows reference the git tag (`uses: PunGrumpy/cursor-action@v2`), and the runner checks out the repository at that tag. `files` has no effect on that path. `action.yml` then runs `npm ci --omit=dev` inside the checkout and `node dist/index.mjs`.

`action.yml:79-89` holds the version check that the new `engines` value must agree with:

```yaml
        if command -v node >/dev/null 2>&1 && node -e '
          const [major, minor] = process.versions.node.split(".").map(Number);
          process.exit(major > 22 || (major === 22 && minor >= 13) ? 0 : 1);
        '; then
```

`engines` only produces a warning during `npm ci` unless a user sets `engine-strict`. The action sets up Node.js 24 before its install when the runner's Node is older, so the warning cannot appear there.

Repo rules that apply (from `AGENTS.md`):

- "`action.yml` and the `Integration` job run `npm ci`, so `package-lock.json` must match `package.json`. ... Run `npm install --package-lock-only` after changing dependencies." `engines` is copied into the root entry of `package-lock.json`, so the lock must be regenerated.
- "Add a changeset ... for any change consumers can see." Write the file by hand. The CLI is interactive.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| List the tarball | `npm pack --dry-run --json --ignore-scripts` | JSON with `files` and `entryCount` |
| Regenerate the npm lock | `npm install --package-lock-only --ignore-scripts --no-audit --no-fund` | exit 0 |
| Lint | `bun run lint` | exit 0 |
| Tests | `bun run test` | all pass |
| Build | `bun run build` | exit 0, `dist/` unchanged |

## Scope

**In scope** (the only files you should modify):

- `package.json`
- `package-lock.json` (only through the npm command)
- `bun.lock` (only if `bun install` rewrites it; it should not)
- `.changeset/lean-npm-package.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `.npmignore`. Use `files`, one allowlist, not a second mechanism.
- `main`, `type`, `publishConfig`, `scripts`, and every dependency.
- `"@types/bun": "latest"` and other dev-dependency pins.
- The release workflow.

## Git workflow

- Branch: `chore/lean-npm-package`
- Two commits, conventional-commit style like the repo's history:
  1. `chore: publish only the files the action runs`. The `files` field, the removed `module` field, the changeset.
  2. `chore: declare the Node.js version the SDK needs`. The `engines` field and the regenerated `package-lock.json`.
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Record what is published today

**Verify**: `npm pack --dry-run --json --ignore-scripts | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s)[0];console.log(p.entryCount)})'` → a number between `100` and `110`.

### Step 2: Allow only what runs

In `package.json`, remove the line `"module": "src/index.ts",` and add a `files` field. The repo's formatter sorts the keys of `package.json`, so the field may end up in another position than shown. That is fine:

```json
  "main": "dist/index.mjs",
  "files": [
    "dist",
    "action.yml",
    "CHANGELOG.md"
  ],
```

Create `.changeset/lean-npm-package.md` with exactly:

```md
---
"@pungrumpy/cursor-action": patch
---

The npm package holds only `dist/`, `action.yml`, the README, the changelog and the licence. It used to ship the documentation site, the tests and editor settings. Using the action through `uses: PunGrumpy/cursor-action@v2` is unchanged.
```

**Verify**:

```sh
npm pack --dry-run --json --ignore-scripts | node -e '
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
  const p=JSON.parse(s)[0];
  console.log(p.files.map(f=>f.path).sort().join("\n"));
})'
```

→ exactly these six lines, in this order:

```
CHANGELOG.md
LICENSE
README.md
action.yml
dist/index.mjs
package.json
```

### Step 3: Declare the Node.js version

In `package.json`, add after `files`:

```json
  "engines": {
    "node": ">=22.13.0"
  },
```

Run the npm lock command from the table.

**Verify**: `git diff --stat package-lock.json` → a few changed lines. `git diff package-lock.json` shows only an `engines` block added to the root package entry (`"": { ... }`). No `node_modules/...` entry changes. `bun install --frozen-lockfile` → exit 0 and `git status --porcelain bun.lock` prints nothing.

### Step 4: Run the gate

**Verify**: `bun run lint`, `bun run test`, `bun run build` exit 0, and `git status --porcelain dist/` prints nothing. Then the install consumers get still works with the new manifest:

```sh
SCRATCH="$(mktemp -d)"
cp package.json package-lock.json "$SCRATCH/"
( cd "$SCRATCH" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund > npm-ci.log 2>&1; echo "exit=$?"; tail -2 npm-ci.log )
rm -rf "$SCRATCH"
```

→ `exit=0` and no `EBADENGINE` warning on Node.js 22.13 or newer.

## Test plan

No unit test. The tarball listing in Step 2 is the proof, and the pull request's `Integration` jobs prove `npm ci` still accepts the lockfile on three operating systems.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] The Step 2 listing prints exactly the six paths
- [ ] `grep -c '"module":' package.json` → `0`
- [ ] `node -p 'require("./package.json").engines.node'` → `>=22.13.0`
- [ ] `npm ci --ignore-scripts --no-audit --no-fund --dry-run` exits 0
- [ ] `bun install --frozen-lockfile` exits 0
- [ ] `bun run lint`, `bun run test`, `bun run build` exit 0 and `dist/` is unchanged
- [ ] `.changeset/lean-npm-package.md` exists
- [ ] `git status --porcelain` is empty and the branch's commits touch only in-scope files
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- The Step 2 listing holds a path other than the six, or lacks one of them.
- Regenerating `package-lock.json` changes any `node_modules/...` entry. A dependency moved, which is not this plan's job. Restore the lockfile with `git checkout package-lock.json` and report.
- Something in the repository imports the package by its `module` field (`grep -rn '"module"' --include=package.json . --exclude-dir=node_modules` shows a consumer other than the root manifest).

## Maintenance notes

- A new file the published package needs at runtime must be added to `files`. `dist`, `action.yml` and the changelog are enough today because `@actions/core` and `@cursor/sdk` are installed as dependencies.
- Keep `engines.node` equal to the check in `action.yml`. If the SDK raises its minimum, change both.
