# Plan 004: The action no longer installs TypeScript at runtime

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat 8675298..HEAD -- package.json package-lock.json bun.lock` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding. On a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: perf
- **Planned at**: commit `8675298`, 2026-11-29. Narrowed the same day: the second half of the original plan (installing with `--ignore-scripts`) edits `.github/workflows/ci.yml`, which the token in use could not write. It moved to Plan 007.

## Why this matters

Every workflow that uses this action runs `npm ci --omit=dev` in the action's directory before the agent starts. Measured on the current lockfile, that install is 65 MB and 23 MB of it is `typescript`. TypeScript is listed under `peerDependencies`, a leftover from the `bun init` template, and npm installs peer dependencies even with `--omit=dev`. The action never loads it at runtime. After this plan the install is about 42 MB and one package smaller.

## Current state

- `package.json:45-60`:

  ```json
    "dependencies": {
      "@actions/core": "^3.0.0",
      "@cursor/sdk": "^1.3.1"
    },
    "devDependencies": {
      "@changesets/cli": "^2.30.0",
      "@types/bun": "latest",
      "husky": "^9.1.7",
      "oxfmt": "^0.63.0",
      "oxlint": "^1.78.0",
      "tsdown": "^0.22.0",
      "ultracite": "^7.10.5"
    },
    "peerDependencies": {
      "typescript": "^5"
    }
  ```

- `package-lock.json`, entry `node_modules/typescript`: version `5.9.3` with `"peer": true` and no `"dev": true`. That flag combination is why `--omit=dev` keeps it.

- `action.yml:100` runs the install consumers get. Do not change it:

  ```yaml
  npm ci --omit=dev --no-audit --no-fund
  ```

- Measured before this plan, in an empty directory holding only `package.json` and `package-lock.json`, with `npm ci --omit=dev --no-audit --no-fund`: `added 15 packages`, `node_modules` 65 MB, `node_modules/typescript` 23 MB.

Repo rules that apply (from `AGENTS.md`):

- "`action.yml` and the `Integration` job run `npm ci`, so `package-lock.json` must match `package.json`. `bun add` does not update it. Run `npm install --package-lock-only` after changing dependencies."
- "Add a changeset with `bun run changeset` for any change consumers can see." Write the changeset file by hand as shown below. The CLI is interactive.
- Keys in `package.json` blocks are in alphabetical order. Keep them so.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install (dev tree, updates `bun.lock`) | `bun install` | exit 0 |
| Sync npm lockfile | `npm install --package-lock-only --ignore-scripts` | exit 0, rewrites `package-lock.json` only |
| Typecheck | `bun run typecheck` | exit 0 |
| Lint | `bun run lint` | exit 0 |
| Tests | `bun run test` | all pass |
| Build | `bun run build` | exit 0, `dist/` unchanged |

## Scope

**In scope** (the only files you should modify):

- `package.json`
- `bun.lock` (only through `bun install`)
- `package-lock.json` (only through `npm install --package-lock-only --ignore-scripts`)
- `.changeset/lean-runtime-install.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `action.yml` and everything under `.github/`. Adding `--ignore-scripts` to the install is Plan 007.
- `zod`. It is a peer dependency of `@cursor/sdk`, the SDK imports it when it loads, and it must stay installed. `npm audit` reports an advisory for it. Do not run `npm audit fix` and do not change its version here.
- The versions of `@cursor/sdk` and `@actions/core`. No upgrades in this plan.
- `docs/package.json` and `docs/bun.lock`. The docs site has its own TypeScript.
- The `prepare` script in `package.json`.
- `tsdown.config.ts`, `src/`, `dist/`, `docs/`.
- Adding a `files` field to `package.json`.

## Git workflow

- Branch: `perf/lean-runtime-install`
- One commit, in the repo's conventional-commit style (for example `perf: reuse the runner's Node.js when it meets the SDK minimum`): `perf: keep typescript out of the runtime install`. Files: `package.json`, `bun.lock`, `package-lock.json`, `.changeset/lean-runtime-install.md`.
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Move `typescript` to `devDependencies`

In `package.json`, delete the whole `peerDependencies` block and add `"typescript": "^5"` to `devDependencies` between `tsdown` and `ultracite`. The file must end:

```json
  "devDependencies": {
    "@changesets/cli": "^2.30.0",
    "@types/bun": "latest",
    "husky": "^9.1.7",
    "oxfmt": "^0.63.0",
    "oxlint": "^1.78.0",
    "tsdown": "^0.22.0",
    "typescript": "^5",
    "ultracite": "^7.10.5"
  }
}
```

Then update both lockfiles:

```sh
bun install
npm install --package-lock-only --ignore-scripts
```

Create `.changeset/lean-runtime-install.md` with exactly:

```md
---
"@pungrumpy/cursor-action": patch
---

The action no longer installs TypeScript at runtime. It was listed as a peer dependency, so every job downloaded and unpacked it without using it. The action's own install is about 23 MB smaller.
```

**Verify**:

- `node -e 'const l=require("./package-lock.json");const t=l.packages["node_modules/typescript"];console.log(t.version, t.dev===true, t.peer===true, "peerDependencies" in l.packages[""])'` → `5.9.3 true false false`
- `git diff package-lock.json | grep -E '^[-+] +"version"'` → no output. No package changed version.
- `git status --porcelain` → exactly ` M bun.lock`, ` M package-lock.json`, ` M package.json`, `?? .changeset/lean-runtime-install.md`.
- `bun run typecheck` → exit 0. This proves `tsc` is still installed for development.

### Step 2: Prove the tree consumers get still runs the action

Install exactly as the action does, in a scratch directory outside the repository, with the built bundle beside it:

```sh
SCRATCH="$(mktemp -d)"
cp package.json package-lock.json "$SCRATCH/"
mkdir "$SCRATCH/dist" && cp dist/index.mjs "$SCRATCH/dist/"
( cd "$SCRATCH" && npm ci --omit=dev --no-audit --no-fund 2>&1 | tee install.log )
test ! -d "$SCRATCH/node_modules/typescript" && echo "typescript absent"
du -sh "$SCRATCH/node_modules"
```

→ `npm ci` exits 0 and prints `added 14 packages`, the script prints `typescript absent`, and `du` reports roughly 42M (anything under 50M passes). The log still shows a `prepare` line with `husky: command not found`. That is expected here and is Plan 007's subject.

Then run the bundle from that tree with a key that cannot be valid. This is the same probe the `Integration` CI job runs. It makes one request to Cursor's API and is rejected at authentication, which proves the SDK loaded and reached the network:

```sh
( cd "$SCRATCH" && env "INPUT_API-KEY=invalid-key-used-to-probe-the-transport" \
    "INPUT_PROMPT=Say nothing." "INPUT_TIMEOUT=60" \
    "INPUT_WORKING-DIRECTORY=$(mktemp -d)" \
    "GITHUB_OUTPUT=$(mktemp)" "GITHUB_STEP_SUMMARY=$(mktemp)" \
    node dist/index.mjs 2>&1 | tee probe.log; true )
grep -c "Invalid User API Key" "$SCRATCH/probe.log"
grep -c -E "Cannot find module|ERR_MODULE_NOT_FOUND" "$SCRATCH/probe.log"
```

→ the first `grep -c` prints `1` or more, the second prints `0`.

### Step 3: Run the full gate

**Verify**, each must exit 0: `bun run typecheck`, `bun run lint`, `bun run test`, `bun run build` followed by `git status --porcelain dist/` printing nothing.

## Test plan

No unit tests change. The behaviour under test is the install, so the proof is Step 2 locally and the `Integration` job on Ubuntu, Windows and macOS once a pull request is open. That job runs the same `npm ci` line and the same invalid-key probe.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `package.json` has no `peerDependencies` key and lists `typescript` under `devDependencies`
- [ ] In `package-lock.json`, `node_modules/typescript` has `"dev": true` and no package changed version
- [ ] A scratch `npm ci --omit=dev --no-audit --no-fund` exits 0 and creates no `node_modules/typescript`
- [ ] The invalid-key probe from the scratch tree prints `Invalid User API Key` and no `Cannot find module`
- [ ] `bun run typecheck`, `bun run lint`, `bun run test`, `bun run build` exit 0, and `dist/` is unchanged
- [ ] `git status --porcelain` lists only files from the in-scope list
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- `npm install --package-lock-only --ignore-scripts` changes the version of any package, or adds or removes any package other than flags on `typescript` and the root entry.
- `bun install` changes any version in `bun.lock`. Only the workspace's dependency lists may move.
- The scratch install fails, or the probe prints `Cannot find module` or `ERR_MODULE_NOT_FOUND`.
- The probe does not print `Invalid User API Key` for a reason other than having no network. With no network, say so in the report and leave this proof to CI.
- `bun run typecheck` fails after Step 1.

## Maintenance notes

- `zod` stays in the runtime tree as a peer of `@cursor/sdk`. Its advisory and the SDK upgrade are tracked separately in `plans/README.md`.
- A reviewer should diff `package-lock.json` for anything beyond the `typescript` flags and the root entry.
- Deferred to Plan 007: `--ignore-scripts` on the install line of `action.yml` and of the `Integration` job, which also removes the `husky: command not found` line from consumers' logs.
