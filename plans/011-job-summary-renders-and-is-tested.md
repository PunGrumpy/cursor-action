# Plan 011: The job summary renders its "no output" note, its untested sections are tested, and no lint rule is switched off

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat a659233..HEAD -- src/output.ts __tests__/output.test.ts docs/content/behaviour.mdx` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding. On a mismatch, treat it as a STOP condition. Expected difference that is not a mismatch: another plan changes the phrase ``runs `npm ci --omit=dev` `` in `docs/content/behaviour.mdx`. It does not touch list item 5.

## Status

- **Priority**: P3
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `a659233`, 2026-12-18

## Why this matters

`src/output.ts` writes the job summary, the page a workflow author opens when a run goes wrong.

1. When the agent produced no text, the summary is meant to show _No output was produced._ in italics. It shows the underscores instead. The text follows an `<h3>` line with no blank line between, so Markdown treats it as part of the HTML block and does not render it.
2. The "Available models" section, which lists the models an API key can use after a model error, is never executed by a test. Neither is the 20 000 character cut applied to it and to stderr. A regression there would only show up in a consumer's failed run.
3. `src/output.ts:12` switches off the lint rule `no-control-regex` to keep a hand-written pattern for terminal colour codes. The repo's rule is to change the code until every lint rule passes and never disable one. Node ships `stripVTControlCharacters` for this job.

## Current state

`src/output.ts:1-15`:

```ts
import { setOutput, setSecret, summary } from "@actions/core";

import type { ActionOutputs, AgentResult } from "./types";

/**
 * The SDK returns the final assistant message as plain text. Only whitespace
 * and stray terminal colour codes are removed; a JSON-shaped answer is
 * published as-is so callers can parse the whole object.
 */
const parseSummary = (stdout: string): string =>
  stdout.trim().replaceAll(
    // eslint-disable-next-line no-control-regex
    /\u001B\[[0-9;]*[mGKHF]/gu,
    ""
  );
```

`src/output.ts:58-66`, the fence helper (unchanged by this plan):

```ts
/** Wraps text in a fence longer than any backtick run inside it, so the text cannot close it. */
const fenced = (text: string): string => {
  let longest = 0;
  for (const [run] of text.matchAll(BACKTICK_RUN)) {
    longest = Math.max(longest, run.length);
  }
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `\n${fence}\n${text}\n${fence}\n`;
};
```

`src/output.ts:83-106`, inside `writeJobSummary`:

```ts
    .addHeading("Agent Response", 3)
    .addRaw(text ? fenced(text) : "_No output was produced._");

  const errText = result.stderr.trim();
  if (errText) {
    await summary
      .addHeading("Agent Error (stderr)", 3)
      .addRaw(
        fenced(
          `${errText.slice(0, 20_000)}${errText.length > 20_000 ? "\n… (truncated)" : ""}`
        )
      );
  }

  const models = result.availableModels?.trim();
  if (models) {
    await summary
      .addHeading("Available models", 3)
      .addRaw(
        fenced(
          `${models.slice(0, 20_000)}${models.length > 20_000 ? "\n… (truncated)" : ""}`
        )
      );
  }
```

`summary.addHeading(text, 3)` from `@actions/core` writes `<h3>text</h3>` and a line break. `addRaw(text)` writes `text` as it is, with no line break before it unless the text starts with one. `fenced()` starts with `\n`, which is why a fenced answer renders and the bare note does not.

`__tests__/output.test.ts` mocks the summary object and gives a helper for what `addRaw` received (lines 8-26):

```ts
const mockSummaryChain = {
  addHeading: mock(() => mockSummaryChain),
  addRaw: mock(() => mockSummaryChain),
  addTable: mock(() => mockSummaryChain),
  write: mock(() => Promise.resolve()),
};
...
const rawSummaryWrites = (): unknown[] =>
  (mockSummaryChain.addRaw.mock.calls as unknown[][]).map(([raw]) => raw);
```

Existing tests to model on:

``````ts
it("fences stderr longer than its longest backtick run", async () => {
  const stderr = "oops `````  here";
  await setOutputs({ exitCode: 1, stderr, stdout: "answer" });

  expect(rawSummaryWrites()).toContain(
    `\n\`\`\`\`\`\`\n${stderr}\n\`\`\`\`\`\`\n`
  );
});

it("handles empty stdout gracefully", async () => {
  const result = { exitCode: 0, stderr: "", stdout: "" };
  const outputs = await setOutputs(result);
  expect(outputs.summary).toBe("");
});

it("strips ANSI escape codes from stdout", async () => {
  const result = {
    exitCode: 0,
    stderr: "",
    stdout: "\u001B[32mGreen text\u001B[0m",
  };
  const outputs = await setOutputs(result);
  expect(outputs.summary).toBe("Green text");
});
``````

`docs/content/behaviour.mdx:12` (list item 5):

```
5. Streamed text is collected, then replaced by the final run result when the SDK provides one. `summary` is that text verbatim, with surrounding whitespace trimmed; a JSON-shaped answer is not unwrapped.
```

`stripVTControlCharacters` is exported from `node:util` since Node 16.11. The action needs Node 22.13 or newer, and the bundle keeps `node:` imports external, so no new dependency is involved. It removes every ANSI escape sequence, which is a superset of the colour and cursor codes the current pattern removes.

Repo rules that apply (from `AGENTS.md`):

- "Commit `dist/index.mjs` after any change under `src/`."
- "Add a changeset ... for any change consumers can see." Write the file by hand. The CLI is interactive.
- Never disable a lint rule or edit the lint config.
- Comment only a non-obvious why.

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
| Docs | `bun install --cwd docs --frozen-lockfile && bun run docs:typecheck && bun run docs:build` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `src/output.ts`
- `__tests__/output.test.ts`
- `dist/index.mjs` (only by running `bun run build`)
- `docs/content/behaviour.mdx` (list item 5 only)
- `.changeset/summary-no-output-note.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- The fence logic and the table rows.
- Escaping `result.status` in the table. It comes from the SDK, not from the model.
- What `setOutputs` returns. Its unused fields are a separate, unplanned clean-up.
- `src/runner.ts`, `src/index.ts`, and the scripts under `.agents/`.

## Git workflow

- Branch: `fix/job-summary-note-and-tests`
- Commits, in this order, conventional-commit style like the repo's history. A `test:` commit may hold a failing test that the next commit fixes.
  1. `test: show the no-output note is not rendered as Markdown`
  2. `fix: render the note for a run that produced no output` (with the changeset)
  3. `test: cover the model list and the length cut in the job summary`
  4. `refactor: strip terminal codes with node:util instead of a lint exception` (with its test and the docs sentence)
  5. `build: rebuild dist for the job summary`
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: A failing test for the note

In `__tests__/output.test.ts`, replace the body of "handles empty stdout gracefully" so it also checks the summary, and rename it `writes a note that renders when the run produced no output`:

```ts
it("writes a note that renders when the run produced no output", async () => {
  const outputs = await setOutputs({ exitCode: 0, stderr: "", stdout: "" });

  expect(outputs.summary).toBe("");
  // A blank line has to separate the note from the <h3> before it, or
  // Markdown keeps it inside the HTML block and prints the underscores.
  expect(rawSummaryWrites()).toContain("\n_No output was produced._\n");
});
```

**Verify**: `bun test __tests__/output.test.ts` → exactly this test fails.

### Step 2: Start the note on its own paragraph

In `src/output.ts`, change the fallback passed to `addRaw` to `"\n_No output was produced._\n"`.

Create `.changeset/summary-no-output-note.md` with exactly:

```md
---
"@pungrumpy/cursor-action": patch
---

The job summary shows _No output was produced._ in italics when the agent returned no text. It used to print the underscores.
```

**Verify**: `bun test __tests__/output.test.ts` → all pass.

### Step 3: Tests for the model list and the cut

Add three tests to `__tests__/output.test.ts`, after "fences stderr longer than its longest backtick run":

1. `lists the available models under their own heading`: call `setOutputs({ availableModels: "Models this API key can use:\n- stub-model (Stub Model)", exitCode: 1, status: "error", stderr: "Cannot use this model", stdout: "" })`. Assert `mockSummaryChain.addHeading` was called with `"Available models", 3`, and `rawSummaryWrites()` contains the fenced listing (three backticks, the same way the stderr test builds its expectation).
2. `leaves the model heading out when there is no list`: call `setOutputs({ exitCode: 1, stderr: "boom", stdout: "" })`. Assert `addHeading` was not called with `"Available models", 3`.
3. `cuts stderr and the model list at 20000 characters`: use `"x".repeat(20_001)` for `stderr` and `"y".repeat(20_001)` for `availableModels`. Assert `rawSummaryWrites()` contains `` `\n\`\`\`\n${"x".repeat(20_000)}\n… (truncated)\n\`\`\`\n` `` and the same for `y`. Also assert, with a 20 000 character value, that the write does **not** contain `(truncated)`.

These are characterization tests. They must pass against the current code without changing `src/output.ts`.

**Verify**: `bun test __tests__/output.test.ts` → all pass. Then prove test 3 can fail: temporarily change one `20_000` in `src/output.ts` to `10_000`, run again → test 3 fails. Restore it.

### Step 4: Replace the hand-written pattern

In `src/output.ts`:

```ts
import { stripVTControlCharacters } from "node:util";
```

```ts
/**
 * The SDK returns the final assistant message as plain text. Only whitespace
 * and stray terminal control sequences are removed; a JSON-shaped answer is
 * published as-is so callers can parse the whole object.
 */
const parseSummary = (stdout: string): string =>
  stripVTControlCharacters(stdout).trim();
```

Put the `node:` import first, before the `@actions/core` import, separated by a blank line, the way `src/index.ts:1-3` orders its imports. `bun run format` fixes the order if you get it wrong.

Strip first and trim second, so whitespace that was hidden behind a colour code is trimmed too.

Add one test next to "strips ANSI escape codes from stdout":

```ts
it("strips terminal sequences other than colours", async () => {
  const outputs = await setOutputs({
    exitCode: 0,
    stderr: "",
    stdout: "\u001B[2K\u001B[1Aanswer\u001B]0;title\u0007",
  });
  expect(outputs.summary).toBe("answer");
});
```

If the last sequence (`\u001B]0;title\u0007`, an OSC title) is not removed by the Node version in use, drop that sequence from the test and say so in your report. Do not write a pattern for it.

In `docs/content/behaviour.mdx`, list item 5, replace `` `summary` is that text verbatim, with surrounding whitespace trimmed; `` with `` `summary` is that text verbatim, with surrounding whitespace and terminal control sequences removed; ``.

**Verify**: `grep -c "eslint-disable" src/output.ts` → `0`. `bun run lint` → exit 0. `bun test __tests__/output.test.ts` → all pass, including the unchanged "strips ANSI escape codes from stdout" and "passes a JSON-shaped answer through unchanged".

### Step 5: Build and run the whole gate

Run `bun run format`, then `bun run typecheck`, `bun run lint`, `bun run test`, `bun run build`, and commit `dist/index.mjs`. Then the docs commands from the table.

**Verify**: after the build commit, `bun run build && git status --porcelain dist/` prints nothing. `grep -c "node:util" dist/index.mjs` → `1` or more. `node .agents/skills/verify-cursor-action/scripts/check.mjs` → six `ok` lines, exit 0.

## Test plan

- Changed: "handles empty stdout gracefully" becomes "writes a note that renders when the run produced no output".
- New: three summary tests (Step 3) and one terminal-sequence test (Step 4).
- Pattern to follow: "fences stderr longer than its longest backtick run".
- Verification: `bun run test` → all pass, 115 tests or more (111 before).

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `bun run typecheck`, `bun run lint`, `bun run test` exit 0
- [ ] `grep -rc "eslint-disable\|oxlint-disable" src/` reports `0` for every file
- [ ] `grep -c '"\\n_No output was produced._\\n"' src/output.ts` → `1`
- [ ] `bun run build && git status --porcelain dist/` prints nothing
- [ ] `node .agents/skills/verify-cursor-action/scripts/check.mjs` → six `ok` lines, exit 0
- [ ] `bun run docs:typecheck` and `bun run docs:build` exit 0
- [ ] `.changeset/summary-no-output-note.md` exists
- [ ] `git status --porcelain` is empty and `git diff --stat a659233..HEAD` lists only in-scope files
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- The code at the locations in "Current state" does not match the excerpts.
- "passes a JSON-shaped answer through unchanged" or "strips ANSI escape codes from stdout" fails after Step 4. `stripVTControlCharacters` then changes text it should leave alone.
- The build inlines something for `node:util` instead of keeping the import (the `grep` in Step 5 prints `0`).
- A Step 3 test fails against the unchanged source. The current behaviour differs from what this plan describes.

## Maintenance notes

- Anything new written with `addRaw` after an `addHeading` needs a leading `\n`, or Markdown in it will not render. The note's test documents why.
- `summary` loses every terminal control sequence now, not only colours. An answer that is supposed to contain a literal escape character is the one case that changes.
