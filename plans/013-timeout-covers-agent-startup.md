# Plan 013: The timeout covers creating the agent and sending the prompt

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat 61aa6df..HEAD -- src/runner.ts __tests__/runner.test.ts src/index.ts` If `src/runner.ts` changed, compare the "Current state" excerpts against the live code, and on a mismatch treat it as a STOP condition. Changes to other files under `src/` are expected and do not matter here.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: MED
- **Depends on**: `plans/009-report-the-runs-real-outcome.md` (merged as #54; this plan extends its `RunOutcome`)
- **Category**: bug
- **Planned at**: commit `61aa6df`, 2026-12-18

## Why this matters

The `timeout` input is the only bound a workflow author sets on the step. Today the clock starts after `Agent.create` and `agent.send` have both returned. Each of those makes network requests. If either one never answers, the step waits until GitHub ends the job (six hours by default), whatever `timeout` says, and the job summary is never written.

After this plan, the clock starts before `Agent.create`. A start that outlasts `timeout` ends the step as `cancelled` with exit code 1, the agent is released when one exists, and a prompt is never sent after the action has given up.

## Current state

`src/runner.ts:145-182`, the deadline today. It takes the whole `timeout` and starts counting only when it is called:

```ts
const settleRun = async (
  run: Run,
  consume: Promise<RunResult>,
  timeoutSeconds: number,
  cancelGraceMs: number
): Promise<RunOutcome> => {
  // Once the deadline passes nobody awaits `consume` directly; this keeps a
  // late rejection as a value instead of an unhandled rejection.
  const settled = settle(consume);

  const timeoutMs = timeoutSeconds * 1000;
  const hasDeadline = timeoutMs > 0 && timeoutMs <= MAX_TIMER_MS;
  const result = hasDeadline
    ? await withTimeout(consume, timeoutMs)
    : await consume;
  if (result !== undefined) {
    return { kind: "settled", result, timedOut: false };
  }
  ...
```

`src/runner.ts:137-143`, the outcomes:

```ts
type RunOutcome =
  /** The run settled, before the deadline or within the grace period. */
  | { kind: "settled"; result: RunResult; timedOut: boolean }
  /** The run rejected after the deadline. */
  | { kind: "failed-late"; error: unknown; cancelRequested: boolean }
  /** The grace period ended and the run had not settled. */
  | { kind: "unsettled"; cancelRequested: boolean };
```

`src/runner.ts:226-244`, `judgeOutcome(outcome, timeoutSeconds, cancelGraceMs)` turns an outcome into a `Verdict { exitCode, status, error?, warning? }`. The `unsettled` branch returns `status: "cancelled"`, `exitCode: 1`.

`src/runner.ts:294-320`, where the unbounded waits are:

```ts
  try {
    agent = await Agent.create({
      apiKey: inputs.apiKey,
      local: { cwd },
      model,
      ...toolRestrictionsFor(inputs.permissions),
    });

    const run = await agent.send(inputs.prompt);

    const consume = (async (): Promise<RunResult> => {
      ...
    })();

    const outcome = await settleRun(
      run,
      consume,
      inputs.timeout,
      cancelGraceMs
    );
```

The `catch` at line 340 reports a rejection from `Agent.create` or `agent.send` as `status: "error"`. The `finally` at line 345 disposes `agent` when it is set, bounded by `disposeTimeoutMs`.

Helpers already in the file that you should reuse: `withTimeout(promise, ms)` resolves to `undefined` on timeout and never leaves a timer behind. `settle(promise)` turns a rejection into `{ error }`. `quietly(promise)` swallows a rejection. `disposeAgent(agent, timeoutMs)` never throws.

The model catalog lookup at line 276 runs before the `try` and has its own ten-second bound. It stays outside the deadline.

`src/index.ts:43-51` ends the process five seconds after the action has written its outputs, so a request the SDK never aborts cannot keep the step alive.

Test conventions, `__tests__/runner.test.ts`: `mock.module("@cursor/sdk", ...)` exposes `mockAgentCreate`, `mockAgentSend`, `mockRunCancel`, `mockDispose`. A `beforeEach` at the top of `describe("runAgent")` sets their defaults. `pending()` returns a promise that never settles. Timeout tests use real timers with `timeout: 1` and a per-test limit of 5000 ms:

```ts
it("calls run.cancel when timeout elapses before the stream yields", async () => {
  mockRunCancel.mockClear();
  mockAgentSend.mockResolvedValue({
    cancel: mockRunCancel,
    stream: streamAfter1100ms,
    supports: (op: string) => op === "cancel",
    wait: () =>
      Promise.resolve({
        id: "run-test",
        result: "",
        status: "cancelled" as const,
      }),
  });

  const result = await runAgent({ ...baseInputs, timeout: 1 });

  expect(mockRunCancel).toHaveBeenCalled();
  expect(result.exitCode).toBe(1);
  expect(result.status).toBe("cancelled");
  expect(result.stderr).toContain("timed out");
}, 5000);
```

`runAgent` multiplies `inputs.timeout` by 1000 and does not require a whole number, so a test may pass `timeout: 0.2` to keep itself fast. Prefer that over one-second waits in the new tests.

Repo rules that apply (from `AGENTS.md`): commit `dist/index.mjs` after any change under `src/`; add a changeset for a change consumers can see; after a change under `docs/` run `bun run docs:typecheck` and `bun run docs:build`. Never disable a lint rule.

## Design

One deadline, set once, shared by the start and the run.

1. In `runAgent`, before the `try`, work out the deadline: `timeoutMs = inputs.timeout * 1000`; there is a deadline when `timeoutMs > 0 && timeoutMs <= MAX_TIMER_MS` (the check `settleRun` does today; move it, do not duplicate it). Record the moment it ends. A small helper that returns the milliseconds left, never below zero, keeps the arithmetic in one place.
2. Start the run inside one async function that creates the agent, assigns it to the outer `agent` variable, then sends the prompt and returns the `Run`. Wait for it with `withTimeout(settle(start), remaining)` when there is a deadline, and `settle(start)` when there is none.
   - It rejected: rethrow, so the existing `catch` reports it exactly as today.
   - It resolved: go on to `settleRun` with the time that is left, not the whole timeout.
   - The deadline passed first: the outcome is a new kind, `{ kind: "not-started" }`.
3. A prompt must not be sent after the action gave up. The start function checks a flag after `Agent.create` resolves. When the deadline has already been reported, it releases the agent it just got with `disposeAgent` and returns without calling `agent.send`. Nobody awaits the start promise at that point, so it must not reject unhandled. Keeping it wrapped in `settle` is enough.
4. `settleRun` takes the remaining milliseconds (`number | undefined`, `undefined` meaning no deadline) instead of `timeoutSeconds`. Its behaviour after the deadline does not change.
5. `judgeOutcome` gets the new kind: `status: "cancelled"`, `exitCode: 1`, error and warning `Agent run timed out after ${timeoutSeconds}s before the run started.`
6. The existing `finally` already disposes an agent that was created before the deadline (the case where `agent.send` is the call that hangs). Keep it.

Every message that names the timeout keeps using `inputs.timeout`, the number the author wrote.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Lint | `bun run lint` | exit 0 |
| Tests | `bun run test` | all pass |
| One file | `bun test __tests__/runner.test.ts` | all pass |
| Build | `bun run build` | exit 0, then commit `dist/index.mjs` |
| Bundle check | `node .agents/skills/verify-cursor-action/scripts/check.mjs` | every line starts with `ok`, exit 0 |
| Docs | `bun install --cwd docs --frozen-lockfile && bun run docs:typecheck && bun run docs:build` | exit 0 |
| Changeset | write `.changeset/<slug>.md` by hand (the CLI is interactive) | file exists |

`/tmp` is small on the machine this plan was written on. The bundle check prints the evidence directory it wrote; delete it after each run.

## Scope

**In scope** (the only files you should modify):

- `src/runner.ts`
- `__tests__/runner.test.ts`
- `dist/index.mjs` (generated by `bun run build`)
- `docs/content/behaviour.mdx` (one sentence, Step 4)
- `.changeset/<slug>.md` (new)

**Out of scope** (do NOT touch, even though they look related):

- `src/index.ts`, `src/input.ts`, `src/output.ts`, `src/types.ts`.
- `action.yml` and the generated reference tables. The input's description, "Timeout in seconds for the agent run", stays true.
- `.agents/skills/verify-cursor-action/`. A `hung-create` scenario for the bundle check is a follow-up, because another plan is editing those files now.
- The catalog lookup and `CATALOG_TIMEOUT_MS`.
- `RunAgentOptions`. No new option is needed.
- Passing an `AbortSignal` to the SDK. The installed SDK version may not accept one, and the design above does not need it.

## Git workflow

- Branch: `fix/timeout-covers-agent-startup`
- Commits, conventional-commit style like the repo's history (for example `fix: fail the step unless the run finished`):
  1. `test: expect the timeout to bound agent startup` (the new tests, failing; the pre-commit hook runs the tests, so this one commit needs `--no-verify`)
  2. `fix: count agent startup against the timeout` (`src/runner.ts`, `dist/index.mjs`, the changeset)
  3. `docs: say the timeout includes starting the agent`
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 0: Baseline

`bun install --frozen-lockfile`, then typecheck, lint, tests, build.

**Verify**: all exit 0 and `git status --porcelain` is empty.

### Step 1: Failing tests

Add to `describe("runAgent")` in `__tests__/runner.test.ts`, next to the other timeout tests. Use `timeout: 0.2` and small `cancelGraceMs` / `disposeTimeoutMs` options so each test takes well under a second.

1. **`Agent.create` never answers.** `mockAgentCreate.mockImplementation(() => pending())`. Expect `runAgent` to resolve; `exitCode` 1; `status` `"cancelled"`; `stderr` contains `before the run started`; `mockAgentSend` not called; a warning with the same text.
2. **`agent.send` never answers.** `mockAgentSend.mockImplementation(() => pending())`. Expect the same result, and `mockDispose` called once.
3. **`Agent.create` answers after the deadline.** `mockAgentCreate` resolves the usual agent after 400 ms. Await `runAgent`, then wait until 500 ms have passed. Expect `status` `"cancelled"`, `mockAgentSend` never called, and `mockDispose` called once (the late agent is released).
4. **A slow start uses up part of the time.** `mockAgentCreate` resolves after 150 ms; the run's stream never yields and it supports cancel; `wait` resolves `cancelled`. With `timeout: 0.2`, record the time from the call to the moment `mockRunCancel` is called. Expect it to be under 300 ms. Today it is about 350 ms.
5. **A start that rejects is still an error.** Already covered by `returns exitCode 1 and surfaces stderr when SDK throws an error` and `releases the agent when send throws`. Do not change those tests; they must keep passing unchanged.

Look at how the default agent mock is built in `beforeEach` and reuse it for the delayed variants.

**Verify**: `bun test __tests__/runner.test.ts` → tests 1 to 4 fail (1 and 2 by hitting the per-test time limit, so give them a limit of 2000 ms), every older test passes. Commit with `--no-verify`.

### Step 2: The fix

Change `src/runner.ts` as the Design section describes. Keep functions small: if `runAgent` grows past the lint complexity limit, pull the start into its own function rather than disabling the rule.

**Verify**: `bun test __tests__/runner.test.ts` → all pass. `bun run typecheck` and `bun run lint` exit 0.

### Step 3: Build, changeset, full gates

- `bun run build`; stage `dist/index.mjs`.
- `.changeset/timeout-covers-agent-startup.md`:

  ```md
  ---
  "@pungrumpy/cursor-action": patch
  ---

  `timeout` now covers creating the agent and sending the prompt. A start that never answered used to hold the step until the job's own time limit. It now ends the step as `cancelled` with exit code `1`, and the time a slow start takes is no longer added on top of `timeout`.
  ```

**Verify**: `bun run test` all pass; after staging, a second `bun run build` makes no further change (`git diff --exit-code -- dist/` exits 0); the bundle check prints only `ok` lines.

### Step 4: Docs

In `docs/content/behaviour.mdx`, the paragraph that starts "When `timeout` elapses" describes the cancel. Add one sentence in the same plain style saying that the timeout starts before the agent is created, and that a run which has not started by then is reported as `cancelled` with exit code `1`.

**Verify**: the Docs commands exit 0.

## Test plan

The four tests of Step 1, each failing before Step 2 and passing after. No existing test changes. The whole suite must stay under the time it takes today plus about two seconds.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `bun run typecheck`, `bun run lint`, `bun run test` exit 0
- [ ] `bun run build` exits 0 and `git status --porcelain` is empty afterwards
- [ ] `node .agents/skills/verify-cursor-action/scripts/check.mjs` prints only `ok` lines, exit 0
- [ ] `grep -c "before the run started" src/runner.ts` → `1`
- [ ] `git stash -u` is not needed to prove the tests: `git checkout HEAD~2 -- src/runner.ts && bun test __tests__/runner.test.ts` shows the four new tests failing, then `git checkout HEAD -- src/runner.ts` restores it (run this before the docs commit, or adjust the ref to the test commit)
- [ ] `grep -rc "oxlint-disable\|eslint-disable" src/runner.ts` → `0`
- [ ] `bun run docs:typecheck` and `bun run docs:build` exit 0
- [ ] A changeset file exists and names `@pungrumpy/cursor-action` with `patch`
- [ ] The branch's commits touch only in-scope files
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- An existing test in `__tests__/runner.test.ts` fails after Step 2 and the only way to pass it is to change the test.
- The bundle check fails a case after the change. Report that case's `action.log`.
- The fix seems to need a change in `src/index.ts` or a new field on `RunAgentOptions`.
- An unhandled promise rejection appears in any test run (Bun prints it and exits non-zero).

## Maintenance notes

- The catalog lookup is outside the deadline on purpose. It is bounded at ten seconds and best-effort.
- If a later SDK version lets `Agent.create` or `agent.send` take an `AbortSignal`, pass one that aborts at the deadline. That stops the request itself; today the action only stops waiting for it, and `src/index.ts` ends the process five seconds after the outputs are written.
- The bundle check has no scenario for a start that hangs. Add `hung-create` to `sdk-stub.mjs` and a case to `check.mjs` once this lands.
- Reviewers should look hardest at promises nobody awaits after the deadline: each must be wrapped so a late rejection is not unhandled.
