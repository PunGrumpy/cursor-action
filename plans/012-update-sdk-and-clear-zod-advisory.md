# Plan 012: The action runs `@cursor/sdk` 1.6.1 and its install has no known high advisory

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat a659233..HEAD -- package.json package-lock.json bun.lock src/permissions.ts` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live files before proceeding. On a mismatch, treat it as a STOP condition. Expected difference that is not a mismatch: another plan adds `files` and `engines` to `package.json` and removes its `module` field.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED
- **Depends on**: none. Run it after the other `src/` plans of this batch have merged, so `dist/` and the lockfiles are settled.
- **Category**: migration
- **Planned at**: commit `a659233`, 2026-12-18

## Why this matters

The action installs its dependencies on the consumer's runner with `npm ci --omit=dev`, from the committed `package-lock.json`. That tree has two problems today.

1. It holds `zod` 3.25.76, which `npm audit --omit=dev` reports as **high** (GHSA-mrhx-c7xc-m3w5, fixed in 4.6.6). `zod` arrives only as a peer dependency of `@cursor/sdk` (`^3.25.0 || ^4.0.0`), and the SDK imports it at load time. `bun.lock` holds 4.4.3, also inside the affected range. So CI and consumers run two different, both affected, versions.
2. `@cursor/sdk` is pinned at 1.3.1 in both lockfiles. The registry is at 1.6.1. The newer SDK has the same peer range for `zod`, so updating it alone does not clear the advisory. It does bundle its protobuf and connect dependencies, which makes the consumer's install smaller.

A trial of exactly the change below, done while writing this plan, gave: `npm audit --omit=dev` → `found 0 vulnerabilities`, `zod` 4.6.7, the consumer install down to 11 packages, `bun run typecheck` and `bun run test` green with no source change, and the built action still reaching Cursor's API (`Invalid User API Key` for an invalid key).

## Current state

`package.json`, dependencies (lines 44-47):

```json
  "dependencies": {
    "@actions/core": "^3.0.0",
    "@cursor/sdk": "^1.3.1"
  },
```

There is no `overrides` field.

`package-lock.json`: `node_modules/@cursor/sdk` is `1.3.1`, `node_modules/zod` is `3.25.76`. No package has `"hasInstallScript": true` (`grep -c '"hasInstallScript": true' package-lock.json` → `0`).

`bun.lock`: line 88 holds `@cursor/sdk@1.3.1`, line 562 holds `zod@4.4.3`.

How the code uses the SDK. These are the only touch points, and the types of all of them are unchanged between 1.3.1 and 1.6.1 (checked by compiling `src/` and `__tests__/` against 1.6.1):

- `src/runner.ts`: `Agent.create({ apiKey, local: { cwd }, model, tools | disallowedTools })`, `agent.send(prompt)`, `run.stream()`, `run.wait()`, `run.cancel()`, `run.supports("cancel")`, `agent[Symbol.asyncDispose]()`, `Cursor.models.list({ apiKey })`.
- `src/progress.ts`: `SDKMessage` events of type `tool_call` with `name`, `args`, `status`, `result`.
- `src/permissions.ts:13-27`: tool names `read`, `grep`, `glob`, `ls`, `semSearch`, `readLints`, `webSearch`, `webFetch`, `readTodos`, `updateTodos`, `shell`, `task`. The comment at `src/permissions.ts:7-12` points at `node_modules/@cursor/sdk/dist/esm/options.d.ts` as the list of valid names.

`tsdown.config.ts` keeps `@actions/core` and `@cursor/sdk` external, so `dist/index.mjs` must not change in this plan.

The repo's own instructions (from `AGENTS.md`):

- "`action.yml` and the `Integration` job run `npm ci`, so `package-lock.json` must match `package.json`. `bun add` does not update it. Run `npm install --package-lock-only` after changing dependencies."
- "Keep `@actions/core` and `@cursor/sdk` external in `tsdown.config.ts`."
- "Add a changeset ... for any change consumers can see." Write the file by hand. The CLI is interactive.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Regenerate the npm lock | `npm install --package-lock-only --ignore-scripts --no-audit --no-fund` | exit 0 |
| Regenerate the Bun lock and install | `bun install` | exit 0, `bun.lock` rewritten |
| Audit what consumers install | `npm audit --omit=dev` | `found 0 vulnerabilities` |
| Typecheck | `bun run typecheck` | exit 0 |
| Lint | `bun run lint` | exit 0 |
| Tests | `bun run test` | all pass |
| Build | `bun run build` | exit 0, `dist/` unchanged |
| Bundle check | `node .agents/skills/verify-cursor-action/scripts/check.mjs` | one `ok` line per scenario, exit 0 |

## Scope

**In scope** (the only files you should modify):

- `package.json` (the `@cursor/sdk` range and a new `overrides` field)
- `package-lock.json` (only through the npm command)
- `bun.lock` (only through `bun install`)
- `.changeset/cursor-sdk-1-6.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `src/`, `__tests__/` and `dist/`. If a source change turns out to be needed, that is a STOP condition.
- New SDK features (`SendOptions.signal`, `structuredOutput`, `limits`). A separate plan uses them.
- Dev dependencies and their advisories (`oxfmt`, `tinypool`, `cross-spawn`). They are not installed on a consumer's runner.
- `docs/bun.lock` and anything under `docs/`.
- `@actions/core`.

## Git workflow

- Branch: `chore/cursor-sdk-1-6`
- Two commits, conventional-commit style like the repo's history (for example `chore(deps): update @cursor/sdk to 1.3.1`):
  1. `chore(deps): update @cursor/sdk to 1.6.1`. `package.json` range, both lockfiles, the changeset.
  2. `fix(deps): resolve zod to a release without the collection-size advisory`. The `overrides` field and both lockfiles.
- If your tooling cannot split the lockfile changes cleanly between the two, make one commit, `chore(deps): update @cursor/sdk to 1.6.1 and zod to 4.6`, and say so in your report.
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Record the starting point

**Verify**: `npm audit --omit=dev 2>&1 | tail -5` → reports `1 high severity vulnerability` for `zod`. `grep -A1 '"node_modules/@cursor/sdk"' package-lock.json` → `"version": "1.3.1"`.

### Step 2: Move the SDK

In `package.json`, change `"@cursor/sdk": "^1.3.1"` to `"@cursor/sdk": "^1.6.1"`.

Run the npm lock command from the table, then `bun install`.

Create `.changeset/cursor-sdk-1-6.md` with exactly:

```md
---
"@pungrumpy/cursor-action": patch
---

Update `@cursor/sdk` to 1.6.1 and install `zod` 4.6 or newer, which clears the high-severity advisory GHSA-mrhx-c7xc-m3w5 from the action's install. The newer SDK bundles its own transport dependencies, so the install on the runner is smaller.
```

**Verify**: `grep -A1 '"node_modules/@cursor/sdk"' package-lock.json` → `"version": "1.6.1"`. `grep -c '"@cursor/sdk@1.6.1"' bun.lock` → `1` or more. `ls node_modules/@cursor/sdk/package.json && node -p 'require("./node_modules/@cursor/sdk/package.json").version'` → `1.6.1`.

### Step 3: Resolve `zod` past the advisory

In `package.json`, add a top-level field after `dependencies`:

```json
  "overrides": {
    "zod": "^4.6.6"
  },
```

Run the npm lock command again, then `bun install` again.

**Verify**:

- `npm audit --omit=dev 2>&1 | tail -2` → `found 0 vulnerabilities`.
- `grep -A1 '"node_modules/zod"' package-lock.json` → a version `4.6.6` or higher.
- `grep -n '"zod@' bun.lock` → every `zod@` entry is `4.6.6` or higher. If Bun kept `4.4.3`, run `bun update zod` once and check again. If it still does not move, that is a STOP condition.
- `grep -c '"hasInstallScript": true' package-lock.json` → `0`.

### Step 4: Prove the code still fits the SDK

**Verify**, each must hold:

- `bun run typecheck` → exit 0, with no change under `src/` or `__tests__/`.
- `bun run lint` → exit 0.
- `bun run test` → all pass.
- `bun run build && git status --porcelain dist/` → prints nothing.
- `node .agents/skills/verify-cursor-action/scripts/check.mjs` → every line `ok`, exit 0.
- Every tool name the action sends is still in the SDK's vocabulary:

  ```sh
  for name in read grep glob ls semSearch readLints webSearch webFetch readTodos updateTodos shell task; do
    grep -q "\"$name\"" node_modules/@cursor/sdk/dist/esm/options.d.ts && echo "ok $name" || echo "MISSING $name"
  done
  ```

  → twelve `ok` lines. If the file path does not exist in 1.6.1, find where `ToolName` is declared with `grep -rln "ToolName" node_modules/@cursor/sdk/dist/esm/*.d.ts`, run the loop against that file, and report the new path. Do not edit the comment in `src/permissions.ts`. `src/` is out of scope, and the reviewer will decide.

### Step 5: Prove the tree consumers get

This is the install `action.yml` performs, followed by the probe the `Integration` CI job runs. It makes one request to Cursor's API with a key that cannot be valid.

```sh
SCRATCH="$(mktemp -d)"
cp package.json package-lock.json "$SCRATCH/"
mkdir "$SCRATCH/dist" && cp dist/index.mjs "$SCRATCH/dist/"
( cd "$SCRATCH" && npm ci --omit=dev --ignore-scripts --no-audit --no-fund 2>&1 | tail -2 )
( cd "$SCRATCH" && env "INPUT_API-KEY=invalid-key-used-to-probe-the-transport" \
    "INPUT_PROMPT=Say nothing." "INPUT_TIMEOUT=60" \
    "INPUT_WORKING-DIRECTORY=$(mktemp -d)" \
    "GITHUB_OUTPUT=$(mktemp)" "GITHUB_STEP_SUMMARY=$(mktemp)" \
    node dist/index.mjs 2>&1 | tee probe.log; true )
grep -c "Invalid User API Key" "$SCRATCH/probe.log"
grep -c -E "Cannot find module|ERR_MODULE_NOT_FOUND" "$SCRATCH/probe.log"
rm -rf "$SCRATCH"
```

→ `npm ci` exits 0, and the two `grep -c` lines print `1` or more, then `0`.

## Test plan

No new test. The proofs are the existing ones run against the new tree: the unit tests, the bundle check with its stubbed SDK, and the real install plus the invalid-key probe in Step 5. After a pull request is open, the three `Integration` jobs repeat Step 5 on Ubuntu, Windows and macOS, which is the only proof for the native `@cursor/sdk-<platform>` packages. The reviewer also runs the manual `Smoke Test` workflow, which needs a real key, before the next release.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `npm audit --omit=dev` → `found 0 vulnerabilities`
- [ ] `package-lock.json` and `bun.lock` both hold `@cursor/sdk` 1.6.1 and `zod` 4.6.6 or higher
- [ ] `bun install --frozen-lockfile` exits 0 (the Bun lock matches `package.json`)
- [ ] `npm ci --ignore-scripts --no-audit --no-fund --dry-run` exits 0 (the npm lock matches `package.json`)
- [ ] `bun run typecheck`, `bun run lint`, `bun run test` exit 0
- [ ] `bun run build && git status --porcelain dist/` prints nothing
- [ ] `check.mjs` prints only `ok` lines
- [ ] Step 5's probe prints `Invalid User API Key`
- [ ] `git diff --stat a659233..HEAD -- src __tests__ dist` is empty for this branch's own commits
- [ ] `.changeset/cursor-sdk-1-6.md` exists
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- `bun run typecheck` or `bun run test` fails after Step 2. The SDK's API moved and the fix needs a source change, which is out of scope. Report the errors.
- The probe in Step 5 prints `Cannot find module` or `ERR_MODULE_NOT_FOUND`, or anything other than an authentication rejection.
- A tool name is `MISSING` in Step 4.
- `npm audit --omit=dev` still reports a high or critical advisory after Step 3.
- `bun.lock` cannot be brought to `zod` 4.6.6 or higher.
- `grep -c '"hasInstallScript": true' package-lock.json` is not `0`. The action installs with `--ignore-scripts` (or soon will), and a dependency that needs a script would break on consumers' runners.
- npm resolves a `@cursor/sdk` newer than 1.6.x. Report the version, so the reviewer can check its changes.

## Maintenance notes

- The `overrides` entry is only needed while `@cursor/sdk`'s peer range still admits an affected `zod`. Remove it when the SDK's range starts at 4.6.6 or the SDK stops needing `zod`.
- The SDK's changelog for 1.5.0 says local shells now start in the agent's `cwd` instead of the Node process's directory. For this action that affects `permissions: full` with a `working-directory` other than `.`: commands now run inside `working-directory`. Nobody has confirmed it with a real run. A reviewer with a key should.
- 1.6.1 adds `SendOptions.signal`. It is the hook for making `timeout` cover `agent.send`, which Plan 013 addresses.
