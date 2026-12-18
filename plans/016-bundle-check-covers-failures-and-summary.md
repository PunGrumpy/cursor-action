# Plan 016: The bundle check covers an invalid input, a failed run, an unknown status, and the job summary

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat 6e6d2d8..HEAD -- .agents/skills/verify-cursor-action src/index.ts src/runner.ts src/output.ts` Changes to `src/output.ts` from the job-summary plan (the "no output" note and `node:util`) and to `src/input.ts` are expected and do not matter here. If a file under `.agents/skills/verify-cursor-action` changed, compare the "Current state" excerpts against the live code, and on a mismatch treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: `plans/009-report-the-runs-real-outcome.md` (merged as #54; this plan asserts its "ended with status" message)
- **Category**: tests
- **Planned at**: commit `6e6d2d8`, 2026-12-18

## Why this matters

`src/index.ts` is the file a consumer's runner executes, and no unit test imports it. The only thing that exercises it is `check.mjs`, which runs the committed bundle `dist/index.mjs` against a scripted stand-in for `@cursor/sdk` and compares what a workflow would see. It has six scenarios. Four things a workflow author relies on are in none of them:

1. An invalid input must fail the step before the SDK is called, and write no output.
2. A run that ends with `status: "error"` for a reason other than the model must fail the step and must not print the model catalog.
3. A run that ends in a status the action does not know must fail the step (the fix from Plan 009, so far proven only by a unit test with a mocked `@actions/core`).
4. The job summary file is written by every run and is never read by the check. A regression in it would reach consumers unseen.

It also never checks that the API key is registered as a secret (`::add-mask::`) before anything else is logged.

## Current state

All paths below are under `.agents/skills/verify-cursor-action/`.

`scripts/check.mjs:12-67`, the cases:

```js
/**
 * What a workflow author relies on, per scenario. `log` is text the step log
 * must hold, `absent` is text it must not, and `lines` maps a whole log line
 * to how many times it must appear.
 */
const CASES = [
  {
    absent: ["Ending it."],
    events: ["create", "send", "dispose"],
    exitCode: 0,
    outputs: { "exit-code": "0", status: "finished", summary: "stub answer" },
    scenario: "finished",
  },
  ...
  {
    args: ["--model", "missing-model"],
    events: ["create"],
    exitCode: 1,
    log: ["Cannot use this model", "- stub-model (Stub Model)"],
    outputs: { "exit-code": "1", status: "error" },
    scenario: "model-error",
  },
  ...
];
```

`scripts/check.mjs:72-121`, `problemsOf(expected, result, log)`, compares the exit code, each expected output, the SDK calls in order, `log`, `absent`, `lines`, and the wait between `cancel` and `dispose`. It returns a list of problem strings.

`scripts/check.mjs:123-141`, `check(expected)`:

```js
const check = (expected) => {
  const evidenceDir = path.join(evidenceRoot, expected.scenario);
  const child = spawnSync(
    process.execPath,
    [drive, "--scenario", expected.scenario, ...(expected.args ?? [])],
    {
      encoding: "utf-8",
      env: { ...process.env, VERIFY_EVIDENCE_DIR: evidenceDir },
    }
  );
  if (child.status !== 0) {
    return [`drive.mjs exited with ${child.status}: ${child.stderr}`];
  }
  return problemsOf(
    expected,
    JSON.parse(child.stdout),
    readFileSync(path.join(evidenceDir, "action.log"), "utf-8")
  );
};
```

The loop at lines 143-153 prints `ok   <scenario>` or `FAIL <scenario>` and the problems.

`scripts/drive.mjs` takes `--scenario`, `--timeout` (default `1`), `--model`, `--kill-after`. It passes `--timeout` to the action unchanged as `INPUT_TIMEOUT`, so `--timeout abc` is how to give the action an invalid input. It writes into the evidence directory: `action.log`, `github-output.txt`, `step-summary.md`, `stub-events.jsonl`, `result.json`. `result.outputs` is an object built from `github-output.txt`. It is `{}` when the action wrote no output. `result.stubEvents` is `[]` when the SDK stub was never called.

`scripts/sdk-stub.mjs:34-56`, the run a normal scenario uses:

```js
const finishedRun = (stream = [answerEvent]) => {
  const events = [...stream];
  return {
    cancel: () => Promise.resolve(record("cancel")),
    stream: () => iterate(...),
    supports: supportsCancel,
    wait: () =>
      Promise.resolve({
        durationMs: 5,
        id: "run-stub",
        result: "stub answer",
        status: "finished",
      }),
  };
};
```

`scripts/sdk-stub.mjs:112-119`, the scenario table:

```js
const runs = {
  cancels: cancellableRun,
  finished: finishedRun,
  "hung-cancel": () => unresponsiveRun(pending),
  "ignores-cancel": () => unresponsiveRun(() => Promise.resolve()),
  "lingering-handle": lingeringRun,
  "tool-calls": () => finishedRun(toolCallEvents),
};
```

What the action prints and writes in the paths this plan adds (from `src/` at the planned commit):

- Invalid `timeout`: `src/index.ts` catches the error from `getInputs()` and calls `setFailed`, which prints `::error::Invalid 'timeout' value: 'abc'. Must be a positive integer (seconds) of at most 2147483.` and sets exit code 1. Nothing is written to `GITHUB_OUTPUT` or the summary, and the SDK is not called. `getInputs()` runs before `maskSecret`, so no `::add-mask::` line appears either.
- A run whose `wait()` resolves `{ status: "error", error: { message: "stub failure" } }`: the log holds `::warning::Agent execution failed: stub failure`, outputs are `exit-code` `1` and `status` `error`, and the summary holds the heading `Agent Error (stderr)` and the text `stub failure`. The catalog is listed only when the error text matches `/model/i` (`src/runner.ts`, `MODEL_ERROR`), so it must not appear here.
- A run whose `wait()` resolves `{ status: "expired" }`: the log holds `Agent run ended with status 'expired'.`, outputs are `exit-code` `1` and `status` `expired`.
- A finished run: the log's first line is `::add-mask::verify-stub-key` (the key `drive.mjs` passes). The summary holds `Cursor Agent Run`, `✅ Success`, `Agent Response` and `stub answer`.
- A model error: the summary holds `Available models` and `- stub-model (Stub Model)`.

`SKILL.md` has a table of scenarios under "Drive" and a paragraph under "Check" that names the scenarios the check drives and says it "takes about twenty seconds". `features/run-and-outputs.md` describes the finished run.

These scripts are plain Node.js ES modules run with `node`, not TypeScript, and are linted by `bun run lint` like the rest of the repository. Never disable a lint rule.

Repo rules that apply (from `AGENTS.md`): "Docs-only, `.github/`, and tooling-only changes need none" (no changeset). `dist/` does not change, because nothing under `src/` changes.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build (the check runs `dist/`) | `bun run build` | exit 0, `git status --porcelain dist/` empty |
| Bundle check | `node .agents/skills/verify-cursor-action/scripts/check.mjs` | one `ok` line per case, exit 0 |
| One drive | `node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario <name>` | prints `result.json` |
| Lint | `bun run lint` | exit 0 |
| Fix style | `bun run format` | exit 0 |

The check writes its evidence under the system temp directory and prints the path. Delete that directory after each run. `/tmp` is small on the machine this plan was written on.

## Scope

**In scope** (the only files you should modify):

- `.agents/skills/verify-cursor-action/scripts/check.mjs`
- `.agents/skills/verify-cursor-action/scripts/sdk-stub.mjs`
- `.agents/skills/verify-cursor-action/SKILL.md`
- `.agents/skills/verify-cursor-action/features/run-and-outputs.md`

**Out of scope** (do NOT touch, even though they look related):

- `src/`, `dist/`, `__tests__/`. If a new case fails because the action misbehaves, that is a finding to report, not something to fix here.
- `scripts/drive.mjs` and `scripts/stub-sdk-hook.mjs`. The driver already passes everything these cases need.
- `.github/workflows/ci.yml`. The `Integration` job already runs `check.mjs` (or will, once Plan 007 merges).
- The `ignores-cancel` scenario. It exists in the stub and would add eleven seconds per operating system for a path `hung-cancel` already covers from the action's side.

## Git workflow

- Branch: `test/bundle-check-failures-and-summary`
- Commits, conventional-commit style like the repo's history (for example `chore: add a check that asserts what the built action reports`):
  1. `test: check the job summary and the secret mask of the built action`
  2. `test: check that an invalid input stops the built action before the SDK`
  3. `test: check a failed run and an unknown status on the built action`
  4. `docs: list the new check cases in the verify skill`
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 0: Baseline

Run `bun install --frozen-lockfile`, `bun run build`, then the bundle check.

**Verify**: six `ok` lines, exit 0, and `git status --porcelain` empty.

### Step 1: Let a case read the summary file, and name a case apart from its scenario

In `check.mjs`:

- A case may carry `name`. The label printed after `ok` / `FAIL` and the evidence sub-directory use `expected.name ?? expected.scenario`. Two cases can then drive the same scenario with different arguments.
- A case may carry `summary`, a list of texts the file `step-summary.md` in the evidence directory must hold. Read the file in `check()` next to `action.log` and pass it to `problemsOf`. A missing text adds the problem `the job summary lacks "<text>"`.
- A case may carry `noOutputs: true`. Then `Object.keys(result.outputs)` must be empty, or the problem is `outputs were written: <names>`.
- Extend the comment above `CASES` to describe the three new fields.

Add to existing cases:

- `finished`: `log: ["::add-mask::verify-stub-key"]` and `summary: ["Cursor Agent Run", "✅ Success", "Agent Response", "stub answer"]`.
- `model-error`: `summary: ["Available models", "- stub-model (Stub Model)"]`.

**Verify**: the check prints six `ok` lines. Then prove the new fields can fail: temporarily change `"stub answer"` in the `finished` case's `summary` to `"no such text"`, run the check → `FAIL finished` with `the job summary lacks "no such text"`. Restore it.

### Step 2: An invalid input

Add a case:

```js
  {
    args: ["--timeout", "abc"],
    absent: ["::add-mask::"],
    events: [],
    exitCode: 1,
    log: ["::error::Invalid 'timeout' value: 'abc'"],
    name: "invalid-input",
    noOutputs: true,
    outputs: {},
    scenario: "finished",
  },
```

`problemsOf` compares `events` as joined strings, so an empty list must compare equal to "no SDK calls". Check that the existing comparison handles `[]` on both sides, and fix the comparison if it does not.

Note on `absent: ["::add-mask::"]`: the inputs are validated before the key is masked, and the key is never printed on this path. The assertion pins that order. If you find the key itself (`verify-stub-key`) anywhere in `action.log` for this case, that is a STOP condition.

**Verify**: the check prints `ok   invalid-input` among seven `ok` lines.

### Step 3: A failed run and an unknown status

In `sdk-stub.mjs`, add a helper that builds a run ending in a given result, reusing `finishedRun` for everything but `wait`:

```js
const endedRun = (result) => ({
  ...finishedRun([]),
  wait: () => Promise.resolve({ id: "run-stub", ...result }),
});
```

and two entries in `runs`:

```js
  "run-error": () =>
    endedRun({ error: { message: "stub failure" }, status: "error" }),
  "unknown-status": () => endedRun({ status: "expired" }),
```

Keep `runs` sorted the way the formatter leaves it.

In `check.mjs`, add two cases:

```js
  {
    absent: ["Models this API key can use"],
    events: ["create", "send", "dispose"],
    exitCode: 1,
    log: ["::warning::Agent execution failed: stub failure"],
    outputs: { "exit-code": "1", status: "error" },
    scenario: "run-error",
    summary: ["❌ Failed (exit 1)", "Agent Error (stderr)", "stub failure"],
  },
  {
    events: ["create", "send", "dispose"],
    exitCode: 1,
    log: ["Agent run ended with status 'expired'."],
    outputs: { "exit-code": "1", status: "expired" },
    scenario: "unknown-status",
  },
```

**Verify**: the check prints nine `ok` lines, exit 0. Then prove `unknown-status` guards Plan 009's fix: write the bundle from before that fix over `dist/index.mjs` with `git show a659233:dist/index.mjs > dist/index.mjs`, run the check → `FAIL unknown-status` (exit code 0, expected 1). Restore with `git checkout dist/index.mjs` and confirm `git status --porcelain dist/` is empty.

### Step 4: The skill's own documentation

In `SKILL.md`:

- Add two rows to the scenario table under "Drive": `run-error` ("The run ends with `status: "error"` and the message `stub failure`.") and `unknown-status` ("The run ends in `expired`, a status the action does not know.").
- Under "Check", update the sentence that lists what the check drives so it names the nine cases, including `invalid-input` (the `finished` scenario with `--timeout abc`), and say it also reads `step-summary.md`. Keep the timing sentence true: measure one full run with `time node .agents/skills/verify-cursor-action/scripts/check.mjs` and write the rounded number.

In `features/run-and-outputs.md`, add a short section in the file's existing style for the three new cases: what each proves and which `result.json` fields and `action.log` lines to cite.

**Verify**: `bun run format` leaves no change you did not intend, `bun run lint` exits 0, the check prints nine `ok` lines.

## Test plan

The cases are the tests. Each new one is proven able to fail: the summary field in Step 1, `unknown-status` against the old bundle in Step 3. For `invalid-input` and `run-error`, state in your report which line of the case you changed to see a `FAIL` and what it printed.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `node .agents/skills/verify-cursor-action/scripts/check.mjs` prints exactly nine `ok` lines and no `FAIL`, exit 0
- [ ] The nine labels are `finished`, `lingering-handle`, `tool-calls`, `cancels`, `model-error`, `hung-cancel`, `invalid-input`, `run-error`, `unknown-status`
- [ ] `bun run lint` exits 0, with no disable comment added (`grep -rc "eslint-disable\|oxlint-disable" .agents/skills/verify-cursor-action/scripts` → `0` for every file)
- [ ] `git diff --stat 6e6d2d8..HEAD -- src dist __tests__ .github` is empty for this branch's own commits
- [ ] `git status --porcelain` is empty and the branch's commits touch only in-scope files
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- A new case fails against the current bundle for a reason that is the action's behaviour, not the case's wording. Report the `action.log` and `result.json` of that case.
- The API key text `verify-stub-key` appears in `action.log` of the `invalid-input` case.
- `drive.mjs` needs a change for a case to work.
- The baseline in Step 0 is not six `ok` lines.

## Maintenance notes

- Every new stub scenario needs a `CASES` entry, or CI does not cover it.
- `invalid-input` shares the `finished` scenario. Another input check (an empty prompt, a bad `permissions` value) would need a `drive.mjs` option first, because the driver hard-codes those inputs.
- When Plan 013 makes the deadline cover `Agent.create`, a `hung-create` scenario belongs here.
