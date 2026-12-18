# Plan 009: The step reports the run's real outcome: only `finished` passes, and timeout messages say what happened

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat a659233..HEAD -- src/runner.ts __tests__/runner.test.ts docs/content/reference.mdx docs/content/behaviour.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding. On a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `a659233`, 2026-12-18

## Why this matters

Workflow authors gate on the step's exit code and on the `exit-code` and `status` outputs. Three paths in `src/runner.ts` report something other than what happened.

1. **A terminal status the code does not know passes.** Only `error` and `cancelled` set exit code 1. Any other status, for example `expired`, gets exit code 0 and a green "Success" row, usually with an empty `summary`. The SDK's types list three statuses today, but its JavaScript maps a server state named `EXPIRED`, and `package.json` accepts every `1.x` release. A gate that reads `exit-code` fails open.
2. **A run that cannot be cancelled is told it ignored a cancel request.** When `run.supports("cancel")` is false, no request is sent, yet the message says the run "did not stop within 10000ms of the cancel request".
3. **A run that fails after the deadline loses its error.** If the run rejects during the grace period, the rejection is swallowed and the step reports "did not stop within", although the run did stop, with an error nobody sees.

## Current state

`src/runner.ts` is the only source file to change. The relevant parts at the planned commit:

Lines 126-160, the wait for the run:

```ts
interface SettledRun {
  /** `undefined` when the run did not settle, or failed after the deadline. */
  result: RunResult | undefined;
  timedOut: boolean;
}

/**
 * Waits for `consume` until the `timeoutSeconds` deadline, then asks the SDK to
 * cancel and waits at most `cancelGraceMs` for the run to stop.
 */
const settleRun = async (
  run: Run,
  consume: Promise<RunResult>,
  timeoutSeconds: number,
  cancelGraceMs: number
): Promise<SettledRun> => {
  // Once the deadline passes nobody awaits `consume` directly; this keeps a
  // late rejection from surfacing as an unhandled rejection.
  const settled = quietly(consume);

  const timeoutMs = timeoutSeconds * 1000;
  const hasDeadline = timeoutMs > 0 && timeoutMs <= MAX_TIMER_MS;
  const result = hasDeadline
    ? await withTimeout(consume, timeoutMs)
    : await consume;
  if (result !== undefined) {
    return { result, timedOut: false };
  }

  if (run.supports("cancel")) {
    // Not awaited: the one grace period below bounds the whole wait.
    quietly(run.cancel());
  }
  return { result: await withTimeout(settled, cancelGraceMs), timedOut: true };
};
```

Lines 231-269, inside `runAgent`, how the outcome becomes `exitCode`, `status` and `stderr`:

```ts
const { result: runResult, timedOut } = await settleRun(
  run,
  consume,
  inputs.timeout,
  cancelGraceMs
);

if (runResult === undefined) {
  exitCode = 1;
  status = "cancelled";
  const msg = `Agent run timed out after ${inputs.timeout}s and did not stop within ${cancelGraceMs}ms of the cancel request.`;
  stderr += stderr ? `\n${msg}` : msg;
  warning(msg);
} else {
  ({ durationMs, status } = runResult);
  usage = mapUsage(runResult.usage);

  if (runResult.result && typeof runResult.result === "string") {
    stdout = runResult.result;
  }

  if (status === "error") {
    exitCode = 1;
    const msg = runResult.error?.message ?? "Agent run failed with error.";
    stderr += stderr ? `\n${msg}` : msg;
    warning(`Agent execution failed: ${msg}`);
  } else if (status === "cancelled") {
    exitCode = 1;
    const msg = timedOut
      ? `Agent run timed out after ${inputs.timeout}s and was cancelled.`
      : "Agent run was cancelled.";
    stderr += stderr ? `\n${msg}` : msg;
    warning(msg);
  } else if (timedOut) {
    warning(
      `Agent run exceeded the ${inputs.timeout}s timeout but finished while the cancel request was pending.`
    );
  }
}
```

A rejection of `consume` **before** the deadline is not touched by this plan: `withTimeout(consume, timeoutMs)` rejects, and the `catch` at lines 270-274 reports `status = "error"` with the message. Keep that.

Helpers already in the file that you should reuse: `extractErrorMessage(error)` (lines 36-43), `withTimeout(promise, ms)` (lines 46-60, resolves to `undefined` on timeout), `quietly(promise)` (lines 63-69).

Behaviour that existing tests pin and that must stay:

- `__tests__/runner.test.ts:278-292`, "does not call run.cancel when cancel is unsupported": the run finishes 200 ms after a 1 s deadline with `supports: () => false` and the result is `exitCode 0`, `status "finished"`. So the grace period is still waited when cancel is unsupported. Do not skip it.
- `__tests__/runner.test.ts:430-450`: a run that ignores cancel ends with `exitCode 1`, `status "cancelled"`, `stderr` containing `timed out`.
- `.agents/skills/verify-cursor-action/scripts/check.mjs:62` asserts the log of the `hung-cancel` scenario holds `did not stop within 10000ms`. Keep that exact phrase in the message for a run that was asked to cancel and did not stop.

Test conventions, from `__tests__/runner.test.ts:1-31`: `mock.module("@actions/core", ...)` and `mock.module("@cursor/sdk", ...)` come first, then `const { runAgent } = await import("../src/runner");`. Tests replace the run with `mockAgentSend.mockResolvedValue({ cancel, stream, supports, wait })`. `mockWarning` records warnings. Helpers in the file: `neverEndingStream`, `pending()`, `finishedWait(text)`, `streamAfter1200ms`. A test that needs a timeout passes `{ ...baseInputs, timeout: 1 }` and a short grace through the second argument, `{ cancelGraceMs: 200, disposeTimeoutMs: 200 }`, and sets the test's own limit as the third argument of `it`, for example `5000`.

Documentation that states the current behaviour:

- `docs/content/reference.mdx:50`: `` `exit-code` is `0` when the agent run finishes. That includes a run that passes `timeout` and still finishes within the ten seconds the action waits after it asks the run to stop. It is `1` when the run is cancelled, does not stop in time, or ends with an error. ``
- `docs/content/reference.mdx:52`: `` `status` reports the terminal state of the agent run: `finished`, `error`, or `cancelled`. ``

Both lines are outside the generated tables (the `reference:start` / `reference:end` markers), so edit them by hand.

Repo rules that apply (from `AGENTS.md`):

- "Commit `dist/index.mjs` after any change under `src/`. The action runs it, and CI fails when `bun run build` changes `dist/`."
- "Add a changeset with `bun run changeset` for any change consumers can see." The CLI is interactive, so write the file by hand as shown below.
- "Change the code until every lint rule passes. Never disable a rule or edit the lint config." The linter limits cognitive complexity per function, and `runAgent` is already long. Move the new branching into small named functions instead of adding more `else if` arms inside `runAgent`.
- Comment only a non-obvious why.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Lint | `bun run lint` | exit 0 |
| Fix style | `bun run format` | exit 0 |
| Tests | `bun run test` | all pass |
| One test file | `bun test __tests__/runner.test.ts` | all pass |
| Build | `bun run build` | exit 0, rewrites `dist/index.mjs` |
| Bundle check | `node .agents/skills/verify-cursor-action/scripts/check.mjs` | six `ok` lines, exit 0 (needs the build first) |
| Docs | `bun install --cwd docs --frozen-lockfile && bun run docs:typecheck && bun run docs:build` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `src/runner.ts`
- `__tests__/runner.test.ts`
- `dist/index.mjs` (only by running `bun run build`)
- `docs/content/reference.mdx` (the two sentences quoted above)
- `.changeset/report-real-outcome.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- The deadline not covering `Agent.create` and `agent.send`. A separate plan (013) reshapes that.
- `src/output.ts` and `src/index.ts`. They already turn a non-zero `exitCode` into a failed step and a "Failed" row.
- The `MODEL_ERROR` pattern and the catalog listing.
- The scripts under `.agents/`. Their scenarios must keep passing unchanged.
- Skipping the grace period when cancel is unsupported. An existing test relies on the wait.

## Git workflow

- Branch: `fix/report-real-outcome`
- Commits, in this order, conventional-commit style like the repo's history. Each `test:` commit holds a test that fails at that point, and the commit after it makes it pass. The repo does this on purpose. The pre-commit hook runs the tests and blocks a failing one, so each `test:` commit needs `--no-verify`.
  1. `test: show an unknown run status passes the step`
  2. `fix: fail the step unless the run finished`
  3. `test: show the timeout message blames a cancel request that was never sent` (also holds the test for the lost error)
  4. `fix: say what happened to a run after its deadline`
  5. `docs: describe exit-code for a run that neither finished nor failed`
  6. `build: rebuild dist for the run outcome`
- The changeset file goes into commit 2.
- Each body says, in plain sentences, what was wrong and what is true now. Example from the history: "Nothing ended the Node process after the outputs and the job summary were written. ... An unreferenced timer now ends the process five seconds after the action is done."
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: A failing test for an unknown status

In `__tests__/runner.test.ts`, next to "returns exitCode 1 and surfaces error message when run.wait() finishes with error status", add a test named `fails the step when the run ends in a status it does not know`. The run's `wait` resolves `{ id: "run-test", result: "", status: "expired" }`. TypeScript will reject `"expired"` against the SDK's type only if the mock is typed. The mocks in this file are untyped (`mock()`), so a plain string works. Assert:

- `result.exitCode` is `1`
- `result.status` is `"expired"`
- `result.stderr` contains `expired`
- `mockWarning` was called with a string containing `expired`

**Verify**: `bun test __tests__/runner.test.ts` → exactly this new test fails (exit code received `0`).

### Step 2: Only `finished` passes

In `src/runner.ts`, after the `cancelled` arm, handle every status that is not `finished`: set `exitCode = 1`, append `Agent run ended with status '<status>'.` to `stderr` (same `stderr += stderr ? ...` pattern as the neighbours) and `warning` it. The existing `else if (timedOut)` warning for a run that finished late stays the last arm, so it only applies to `finished`.

Create `.changeset/report-real-outcome.md` with exactly:

```md
---
"@pungrumpy/cursor-action": patch
---

The step fails unless the run finished. A run that ends in a state other than `finished`, `error` or `cancelled` used to pass with an empty summary. After a timeout, the message no longer mentions a cancel request when the run could not be cancelled, and an error the run reports after its deadline is kept in the job summary.
```

**Verify**: `bun test __tests__/runner.test.ts` → all pass.

### Step 3: Failing tests for the two timeout messages

Add two tests to `__tests__/runner.test.ts`, next to "stops waiting when the run ignores the cancel request":

1. `does not mention a cancel request when the run cannot be cancelled`. Run: `{ cancel: mockRunCancel, stream: neverEndingStream, supports: () => false, wait: () => pending() }`. Call `runAgent({ ...baseInputs, timeout: 1 }, { cancelGraceMs: 200, disposeTimeoutMs: 200 })` with a test limit of `5000`. Assert `mockRunCancel` was not called, `result.exitCode` is `1`, `result.status` is `"cancelled"`, `result.stderr` contains `timed out`, and `result.stderr` does **not** contain `cancel request`.
2. `keeps the error of a run that fails after its deadline`. The stream must reject after the deadline and inside the grace period. Use a stream that waits 1100 ms and then throws:

   ```ts
   const failsAfter1100ms = async function* failsAfter1100ms() {
     await Bun.sleep(1100);
     throw new Error("connection reset");
     // The generator type needs a yield the code never reaches.
     yield assistantEvent("unreachable");
   };
   ```

   If the linter rejects the unreachable `yield`, build the stream from `Symbol.asyncIterator` the way `neverEndingStream` does, with a `next` that sleeps and then rejects. Run: `{ cancel: mockRunCancel, stream: failsAfter1100ms, supports: (op: string) => op === "cancel", wait: () => pending() }`. Call `runAgent({ ...baseInputs, timeout: 1 }, { cancelGraceMs: 1000, disposeTimeoutMs: 200 })` with a test limit of `5000`. Assert `result.exitCode` is `1`, `result.stderr` contains `connection reset`, `result.stderr` contains `timed out`, and `result.stderr` does not contain `did not stop`.

**Verify**: `bun test __tests__/runner.test.ts` → exactly these two tests fail.

### Step 4: Carry what happened after the deadline out of `settleRun`

Replace `SettledRun` with a type that names the three outcomes, so the caller cannot confuse them:

```ts
type RunOutcome =
  /** The run settled, before the deadline or within the grace period. */
  | { kind: "settled"; result: RunResult; timedOut: boolean }
  /** The run rejected after the deadline. */
  | { kind: "failed-late"; error: unknown; cancelRequested: boolean }
  /** The grace period ended and the run had not settled. */
  | { kind: "unsettled"; cancelRequested: boolean };
```

In `settleRun`:

- Keep the pre-deadline wait as it is. A `consume` that rejects before the deadline must still reject out of `settleRun`.
- Replace `const settled = quietly(consume)` with a promise that keeps the rejection instead of dropping it, for example `consume.then((result) => ({ result }), (error: unknown) => ({ error }))`. Create it at the same place, before the first `await`, so a late rejection is still handled and never becomes an unhandled rejection.
- Record whether a cancel was requested: `const cancelRequested = run.supports("cancel")`, and call `quietly(run.cancel())` only then, not awaited, as today.
- After `withTimeout(<that promise>, cancelGraceMs)`: `undefined` → `unsettled`; an object with `error` → `failed-late`; an object with `result` → `settled` with `timedOut: true`.

In `runAgent`, turn the outcome into `exitCode`, `status`, `stderr` and a `warning`:

| Outcome | `exitCode` | `status` | Message (appended to `stderr` and passed to `warning`) |
| --- | --- | --- | --- |
| `unsettled`, cancel requested | 1 | `cancelled` | `Agent run timed out after <timeout>s and did not stop within <cancelGraceMs>ms of the cancel request.` (unchanged) |
| `unsettled`, cancel not requested | 1 | `cancelled` | `Agent run timed out after <timeout>s. It cannot be cancelled and did not finish within <cancelGraceMs>ms.` |
| `failed-late`, cancel requested | 1 | `cancelled` | `Agent run timed out after <timeout>s and ended with an error: <extractErrorMessage(error)>` |
| `failed-late`, cancel not requested | 1 | `error` | same text |
| `settled` | as today, plus Step 2 | from the result | as today |

For a `settled` run that finished late, the warning text today says "finished while the cancel request was pending". Make it `Agent run exceeded the <timeout>s timeout but finished within the grace period.` so it is also true when no request was sent.

Keep `runAgent` readable: a small function per outcome kind, or one `describeOutcome` function that returns `{ exitCode, status, message }`, is the expected shape. `bun run lint` must pass without any disable comment.

**Verify**: `bun test __tests__/runner.test.ts` → all pass. `bun run typecheck` → exit 0. `bun run lint` → exit 0.

### Step 5: Documentation

In `docs/content/reference.mdx`, replace the two sentences quoted in "Current state" with:

```
`exit-code` is `0` only when the agent run finishes. That includes a run that passes `timeout` and still finishes within the ten seconds the action waits after the deadline. It is `1` for every other outcome: the run is cancelled, does not stop in time, ends with an error, or ends in a state the action does not know.

`status` reports the terminal state of the agent run: `finished`, `error`, or `cancelled`. A state the SDK adds later is passed through as it is, with `exit-code` `1`.
```

**Verify**: `bun install --cwd docs --frozen-lockfile && bun run docs:typecheck && bun run docs:build` → exit 0. `bun run docs:reference && git status --porcelain README.md docs/content/reference.mdx` → only `docs/content/reference.mdx`, and `git diff docs/content/reference.mdx` shows only the two sentences.

### Step 6: Build and run the whole gate

Run `bun run format`, then `bun run typecheck`, `bun run lint`, `bun run test`, `bun run build`, and commit `dist/index.mjs`.

**Verify**: after the build commit, `bun run build && git status --porcelain dist/` prints nothing. `node .agents/skills/verify-cursor-action/scripts/check.mjs` → six `ok` lines, exit 0.

## Test plan

- Three new tests in `__tests__/runner.test.ts`, named in Steps 1 and 3: unknown status, no cancel support, error after the deadline.
- Structural pattern: "stops waiting when the run ignores the cancel request" (`__tests__/runner.test.ts:430-450`).
- Existing tests that guard against regressions and must pass unchanged: "does not call run.cancel when cancel is unsupported", "calls run.cancel when timeout elapses before the stream yields", "waits at most one grace period after the deadline when cancel hangs", "returns exitCode 1 when stream throws an error".
- Verification: `bun run test` → all pass, 114 tests or more (111 before).

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `bun run typecheck`, `bun run lint`, `bun run test` exit 0
- [ ] `bun test __tests__/runner.test.ts` runs the three new tests and they pass
- [ ] `grep -c "eslint-disable\|oxlint-disable" src/runner.ts` → `0`
- [ ] `bun run build && git status --porcelain dist/` prints nothing
- [ ] `node .agents/skills/verify-cursor-action/scripts/check.mjs` → six `ok` lines, exit 0
- [ ] `grep -c "did not stop within" src/runner.ts` → `1`
- [ ] `.changeset/report-real-outcome.md` exists
- [ ] `git status --porcelain` is empty and `git diff --stat a659233..HEAD` lists only in-scope files
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- An existing test named in "Test plan" fails after your change and the only way to make it pass is to change the test.
- `bun run lint` cannot pass without a disable comment after two honest attempts at splitting the function.
- `check.mjs` reports `FAIL` for any scenario. The scripts under `.agents/` are out of scope, so the fault is in your change.

## Maintenance notes

- Plan 013 (the deadline also covers `Agent.create` and `agent.send`) builds on `RunOutcome`. A start that times out is a fourth kind there.
- If the SDK adds a real status that should count as success, add it next to `finished` on purpose. The default for an unknown status is failure.
- A reviewer should check the `failed-late` case with cancel requested: the status is `cancelled` because the action asked for the cancel, and the error text is kept so nobody has to guess.
