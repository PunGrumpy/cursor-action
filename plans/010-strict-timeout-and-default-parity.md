# Plan 010: `timeout` accepts only whole seconds, and a test holds the code's defaults to `action.yml`

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat a659233..HEAD -- src/input.ts __tests__/input.test.ts __tests__/input-timeout.test.ts action.yml` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding. On a mismatch, treat it as a STOP condition. Expected difference that is not a mismatch: other plans change the `npm ci` line and the `exit-code` description in `action.yml`. Neither touches an input's `default`.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `a659233`, 2026-12-18

## Why this matters

Two gaps in how inputs are read.

1. The error for a bad `timeout` promises "a positive integer (seconds)", but the parser is `Math.trunc(Number(raw))`. It accepts `300.9` (runs as 300), `1e3` (1000), `0x10` (16) and `0b11` (3). A typo such as `1e3` for `13` silently becomes a 16-minute deadline. The step log does not print the timeout, so nobody notices.
2. Each input default exists twice: in `action.yml`, which consumers get, and as a fallback in `src/input.ts`, which the `Integration` CI job exercises because it sets no `INPUT_MODEL`, `INPUT_PERMISSIONS` or `INPUT_TIMEOUT`. Nothing compares them. The test named "returns valid inputs with defaults" passes every value explicitly, so it never reaches a fallback.

## Current state

`src/input.ts:6-9`:

```ts
const DEFAULT_MODEL = "composer-2.5";
const VALID_PERMISSIONS: Permission[] = ["read-only", "read-write", "full"];
/** Longest delay Node's timers accept; the runner skips the deadline beyond it. */
const MAX_TIMER_MS = 2_147_483_647;
```

`src/input.ts:21-28`, the four fallbacks:

```ts
const model = parseModel(
  getInput("model", { required: false }) || DEFAULT_MODEL
);
const workingDirectory =
  getInput("working-directory", { required: false }) || ".";
const permissionsRaw =
  getInput("permissions", { required: false }) || "read-only";
const timeoutRaw = getInput("timeout", { required: false }) || "300";
```

`src/input.ts:44-53`, the timeout check:

```ts
const timeout = Math.trunc(Number(timeoutRaw));
if (
  !Number.isFinite(timeout) ||
  timeout <= 0 ||
  timeout * 1000 > MAX_TIMER_MS
) {
  throw new Error(
    `Invalid 'timeout' value: '${timeoutRaw}'. Must be a positive integer (seconds) of at most ${Math.floor(MAX_TIMER_MS / 1000)}.`
  );
}
```

`getInput` from `@actions/core` trims surrounding whitespace by default, so `timeoutRaw` has none.

`action.yml`, the defaults (lines 26, 31, 36, 41): `model` → `"composer-2.5"`, `working-directory` → `"."`, `permissions` → `"read-only"`, `timeout` → `"300"`. `cursor-version` → `"latest"` (deprecated, ignored by the code, not part of this plan's comparison). `api-key` and `prompt` have no default.

`__tests__/input-timeout.test.ts` is the exemplar for a test that leaves inputs empty. Its whole setup:

```ts
import { beforeEach, describe, expect, it, mock } from "bun:test";

import * as actionsCore from "@actions/core";

const mockGetInput = mock<typeof actionsCore.getInput>();

mock.module("@actions/core", () => ({
  ...actionsCore,
  getInput: mockGetInput,
  warning: mock<typeof actionsCore.warning>(),
}));

const { getInputs } = await import("../src/input");

const setupTimeout = (timeout: string): void => {
  const inputs: Record<string, string> = {
    "api-key": "test-api-key",
    prompt: "Review this code",
    timeout,
  };
  mockGetInput.mockImplementation((name) => inputs[name] ?? "");
};
```

It already has `it.each(["Infinity", "-Infinity", "10000000", "2147484"])("rejects timeout %s, ...")` and a test that `2147483` is accepted.

`scripts/generate-reference.ts:55` shows how the repo reads the manifest: `Bun.YAML.parse(await Bun.file("action.yml").text())`. Tests run under Bun, so `Bun.YAML` and `Bun.file` are available in a test. `bun test` runs from the repository root, so the relative path `action.yml` resolves.

`formatModel` from `src/model.ts` turns the parsed model back into the input's text form: `formatModel({ id: "composer-2.5" })` is `"composer-2.5"`.

Repo rules that apply (from `AGENTS.md`):

- "For a module that imports values (not only types) from `@actions/core` or `@cursor/sdk`, call `mock.module(...)` first. Then load the module under test with `await import(...)`."
- "Commit `dist/index.mjs` after any change under `src/`."
- "Add a changeset ... for any change consumers can see." Write the file by hand. The CLI is interactive.
- Never disable a lint rule. Regular expressions are top-level constants with the `u` flag, as in `src/progress.ts:19-21`.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Lint | `bun run lint` | exit 0 |
| Fix style | `bun run format` | exit 0 |
| Tests | `bun run test` | all pass |
| Build | `bun run build` | exit 0, rewrites `dist/index.mjs` |
| Bundle check | `node .agents/skills/verify-cursor-action/scripts/check.mjs` | six `ok` lines, exit 0 (needs the build first) |

## Scope

**In scope** (the only files you should modify):

- `src/input.ts`
- `__tests__/input-timeout.test.ts`
- `__tests__/input-defaults.test.ts` (create)
- `dist/index.mjs` (only by running `bun run build`)
- `.changeset/whole-second-timeout.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `action.yml`. The defaults stay where they are. This plan adds the comparison, not a single source.
- Removing the fallbacks from `src/input.ts`. The `Integration` job and local runs rely on them.
- `MAX_TIMER_MS` in `src/runner.ts`, and the warning for timeouts above 3600.
- `__tests__/input.test.ts`. Its existing cases must pass unchanged.

## Git workflow

- Branch: `fix/whole-second-timeout`
- Commits, in this order, conventional-commit style like the repo's history. A `test:` commit may hold a failing test that the next commit fixes. The repo does this on purpose.
  1. `test: show timeout accepts values that are not whole seconds`
  2. `fix: accept only whole seconds for timeout` (with the changeset)
  3. `test: hold the input fallbacks to the defaults in action.yml`
  4. `build: rebuild dist for the timeout check`
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Failing tests for the loose parser

In `__tests__/input-timeout.test.ts`, add:

```ts
it.each(["300.9", "1e3", "0x10", "0b11", "+300", "-5", "5 minutes"])(
  "rejects timeout %s, which is not a whole number of seconds",
  (value) => {
    setupTimeout(value);
    expect(() => getInputs()).toThrow(/Invalid 'timeout'/u);
  }
);

it("accepts a timeout with leading zeros", () => {
  setupTimeout("060");
  expect(getInputs().timeout).toBe(60);
});
```

**Verify**: `bun test __tests__/input-timeout.test.ts` → the cases `300.9`, `1e3`, `0x10`, `0b11` and `+300` fail. `-5` and `5 minutes` already pass.

### Step 2: Accept digits only

In `src/input.ts`, add a top-level constant next to the others:

```ts
const WHOLE_NUMBER = /^\d+$/u;
```

Replace the parse so that anything other than digits is `NaN`, which the existing `Number.isFinite` check rejects:

```ts
const timeout = WHOLE_NUMBER.test(timeoutRaw) ? Number(timeoutRaw) : Number.NaN;
```

Keep the `if` and its message as they are.

Create `.changeset/whole-second-timeout.md` with exactly:

```md
---
"@pungrumpy/cursor-action": patch
---

`timeout` accepts only a whole number of seconds. Values such as `300.9`, `1e3` and `0x10` used to be read as 300, 1000 and 16. They now fail the step with the same message as any other invalid timeout.
```

**Verify**: `bun test __tests__/input-timeout.test.ts __tests__/input.test.ts` → all pass.

### Step 3: Compare the fallbacks with the manifest

Create `__tests__/input-defaults.test.ts`. Follow the setup of `__tests__/input-timeout.test.ts` (mock `@actions/core` first, then `await import("../src/input")`). Also `await import("../src/model")` for `formatModel`, or import it statically, since `src/model.ts` imports only types.

The test:

1. Reads the manifest: `Bun.YAML.parse(await Bun.file("action.yml").text())`. Type the result with a small local interface, `{ inputs: Record<string, { default?: string }> }`, the way `scripts/generate-reference.ts:30-39` does. Narrow from `unknown` with a type guard or an explicit check. Avoid `as` where a check can do the job.
2. Makes `getInput` return a value only for `api-key` and `prompt`, and `""` for everything else. That is what the runner does when a workflow leaves an input out and the manifest has no default.
3. Calls `getInputs()` once and asserts, one `it` per input so a failure names the input:
   - `formatModel(inputs.model)` equals `manifest.inputs.model.default`
   - `inputs.workingDirectory` equals `manifest.inputs["working-directory"].default`
   - `inputs.permissions` equals `manifest.inputs.permissions.default`
   - `String(inputs.timeout)` equals `manifest.inputs.timeout.default`
4. Asserts each of those four manifest defaults is a non-empty string, so the comparison cannot pass because both sides are `undefined`.

Name the `describe` block `input defaults match action.yml`.

**Verify**: `bun test __tests__/input-defaults.test.ts` → all pass. Then prove the test can fail: temporarily change `"300"` to `"301"` in `src/input.ts`, run the file again → the timeout case fails. Restore `"300"` and confirm `git diff src/input.ts` shows only Step 2's change.

### Step 4: Build and run the whole gate

Run `bun run format`, then `bun run typecheck`, `bun run lint`, `bun run test`, `bun run build`, and commit `dist/index.mjs`.

**Verify**: after the build commit, `bun run build && git status --porcelain dist/` prints nothing. `node .agents/skills/verify-cursor-action/scripts/check.mjs` → six `ok` lines, exit 0.

Then drive the built bundle once with a bad value:

```sh
env "INPUT_API-KEY=k" "INPUT_PROMPT=p" "INPUT_TIMEOUT=1e3" \
    "GITHUB_OUTPUT=$(mktemp)" "GITHUB_STEP_SUMMARY=$(mktemp)" \
    node dist/index.mjs; echo "exit=$?"
```

→ a line starting `::error::Invalid 'timeout' value: '1e3'` and `exit=1`. No network request is made, because the inputs fail first.

## Test plan

- `__tests__/input-timeout.test.ts`: seven rejected values and one accepted value with leading zeros (Step 1).
- `__tests__/input-defaults.test.ts` (new): four comparisons and the non-empty guard (Step 3).
- Existing cases that must pass unchanged: all of `__tests__/input.test.ts`, and `accepts the largest timeout a timer can honour`.
- Verification: `bun run test` → all pass.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `bun run typecheck`, `bun run lint`, `bun run test` exit 0
- [ ] `grep -c "Math.trunc" src/input.ts` → `0`
- [ ] `__tests__/input-defaults.test.ts` exists and `bun test __tests__/input-defaults.test.ts` passes
- [ ] The bundle run in Step 4 prints `::error::Invalid 'timeout' value: '1e3'` and exits 1
- [ ] `bun run build && git status --porcelain dist/` prints nothing
- [ ] `.changeset/whole-second-timeout.md` exists
- [ ] `git status --porcelain` is empty and `git diff --stat a659233..HEAD` lists only in-scope files
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- `Bun.YAML` is not available in the installed Bun (`bun -e 'console.log(typeof Bun.YAML?.parse)'` does not print `function`). Do not add a YAML dependency.
- A default in `action.yml` already differs from the fallback in `src/input.ts`. Report which one. Deciding which side is right is not yours.
- An existing test in `__tests__/input.test.ts` fails after Step 2.

## Maintenance notes

- A new input with a default needs a case in `__tests__/input-defaults.test.ts`. The test does not discover inputs by itself, on purpose: `cursor-version` has a default the code ignores.
- If the maintainer later wants fractions of a second, the input needs a new name or unit, not a looser parser.
