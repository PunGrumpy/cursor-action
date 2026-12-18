# @pungrumpy/cursor-action

## 2.1.3

### Patch Changes

- fc9a4a5: Update `@cursor/sdk` to 1.6.1 and install `zod` 4.6 or newer, which clears the high-severity advisory GHSA-mrhx-c7xc-m3w5 from the action's install. The newer SDK bundles its own transport dependencies, so the install on the runner is smaller.
- 035f072: The description of the `exit-code` output says what the action sets: `0` when the run finished, `1` when it failed, was cancelled, or timed out. The value itself is unchanged.
- 3f59cb5: The npm package holds only `dist/`, `action.yml`, the README, the changelog and the licence. It used to ship the documentation site, the tests and editor settings. Using the action through `uses: PunGrumpy/cursor-action@v2` is unchanged.
- 6e6d2d8: The step fails unless the run finished. A run that ends in a state other than `finished`, `error` or `cancelled` used to pass with an empty summary. After a timeout, the message no longer mentions a cancel request when the run could not be cancelled, and an error the run reports after its deadline is kept in the job summary.
- 61aa6df: The action installs its dependencies without running package scripts. The step log no longer shows `husky: command not found`, and nothing a dependency ships runs during the install.
- 1f30ec0: The job summary shows _No output was produced._ in italics when the agent returned no text. It used to print the underscores. The `summary` output now has every terminal control sequence removed, not only colour codes.
- c17cde6: `timeout` now covers creating the agent and sending the prompt. A start that never answered used to hold the step until the job's own time limit. It now ends the step as `cancelled` with exit code `1`, and the time a slow start takes is no longer added on top of `timeout`.
- b8b11cf: `timeout` accepts only a whole number of seconds. Values such as `300.9`, `1e3` and `0x10` used to be read as 300, 1000 and 16. They now fail the step with the same message as any other invalid timeout.

## 2.1.2

### Patch Changes

- 1485a83: When a run times out and the cancel request hangs, the action now stops waiting after one cancel grace period instead of two.
- 4b603c1: Tool-call lines in the step log can no longer be read as workflow commands. The model chooses tool arguments, and an argument containing `##[`, the runner's older command prefix, reached the log unchanged. It is now printed as `## [`.
- 71ba1f4: The step now ends once the action is done. If the SDK left something running after the outputs were written, such as a request that never returned, the process stayed alive and the step with it. The action now ends its process five seconds after it finishes.
- 51fd162: The action no longer installs TypeScript at runtime. It was listed as a peer dependency, so every job downloaded and unpacked it without using it. The action's own install is about 23 MB smaller.

## 2.1.1

### Patch Changes

- 59e7e65: A `timeout` of `Infinity` or any value above about 24 days is now rejected instead of silently running the agent with no deadline.

## 2.1.0

### Minor Changes

- b3f4806: A bare `model` id now runs with the catalog's default settings, so `grok-4.7` and `composer-2.5` work on plans with fixed settings. The CLI's bracket form, such as `grok-4.7[fast=true]`, overrides individual settings. A malformed value fails before the agent starts. When Cursor rejects the model, the job summary and log list the models and settings the key can use.
- 37aa1e8: The step log now shows each tool call the agent makes while it runs, one line per call as it finishes, such as `read src/index.ts` or `shell bun test`, so a long run is no longer silent until it ends.

### Patch Changes

- b3f4806: The default `model` is now `composer-2.5`. Cursor's catalog no longer lists `default`, so workflows that omitted `model` failed with `Cannot use this model: default`. They now run Composer 2.5.
- 9fd2ed4: The action now uses the runner's Node.js when it is 22.13 or newer instead of always setting up Node.js 24, so later steps in the job keep the Node.js version the workflow chose. It also saves up to about two seconds per run.
- 5a6a403: The API key is removed from the process environment as soon as it is read, so shell commands and Cursor hooks the agent runs no longer inherit it.
- d81d91e: The job summary no longer breaks when the agent's answer contains its own code blocks. The answer is wrapped in a fence longer than any backtick run inside it.

## 2.0.1

### Patch Changes

- 41d2824: Update `@cursor/sdk` to 1.3.1. The action's agent call and tool allowlist are unchanged. Model examples now use `composer-2.5`, and the docs describe catalog rejection instead of a hard ban on `auto`.

## 2.0.0

### Major Changes

- eb34fe0: Enforce the `permissions` input through the Cursor SDK's tool restrictions. `read-only` (the default) now offers the agent read, search, and web tools only; `read-write` removes `shell` and `task` from the default toolset; `full` leaves the SDK default. Workflows that relied on `read-only` not restricting anything must set `permissions: full`. Pin `uses: PunGrumpy/cursor-action@v2` to pick this up; `@v1` keeps the previous behaviour.

### Patch Changes

- 18f70f7: Collect the agent's answer from `assistant` stream events instead of `thinking` events. A cancelled or errored run's `summary` now holds the model's partial answer rather than its reasoning.
- b13383c: Treat `timeout` as a hard deadline: after requesting cancellation the action waits at most ten seconds for the run to stop, then fails the step as `cancelled` instead of waiting indefinitely. The agent is now released (`Symbol.asyncDispose`) when the run ends on every path, bounded by its own fifteen-second limit.
- 5bbf814: Publish the agent's answer verbatim in `summary`. An answer that happened to be a JSON object was previously reduced to its `response`, `summary`, `result`, `output`, or `text` field, a leftover from the CLI's `--output-format json` era; workflows that ask for structured output now receive the whole object.
- abf9133: Update `@cursor/sdk` to 1.0.38 and refresh the transitive `undici` pin. The SDK release drops `@connectrpc/connect-node`, and the newer `undici` clears the remaining advisory `npm audit` reported for the action's runtime dependency tree.

## 1.0.3

### Patch Changes

- a289b51: Expose execution duration and granular token usage outputs:

  - Add `duration-ms` output reporting run duration in milliseconds.
  - Add `total-tokens`, `input-tokens`, and `output-tokens` outputs for agent usage tracking.
  - Display input, output, cached, and total tokens in the GitHub Actions job summary table.
  - Remove em dash in timeout warning message.
  - Synchronize package description and reference documentation.

## 1.0.2

### Patch Changes

- c95d0dc: Handle agent run statuses and report failures accurately:

  - Map cancelled and errored agent runs from `run.wait()` to exit code `1` instead of reporting success.
  - Surface error messages from `runResult.error` in stderr and the step summary when a run fails.
  - Expose the new `status` output (`finished`, `error`, or `cancelled`).
  - Display run duration and total token usage in the job summary table when available from the SDK.

## 1.0.1

### Patch Changes

- cf2ab49: Publish a moving `v1` tag on every release, so `uses: PunGrumpy/cursor-action@v1` resolves to the latest `v1.x.x`. Previously only exact `vX.Y.Z` tags existed and `@v1` did not resolve at all.
- 2c2f2ba: Update `@cursor/sdk` to 1.0.28. It drops `sqlite3` from its dependencies in favour of an optional `@cursor/sdk/sqlite` entry point, so the action no longer pulls a native module that has to be prebuilt or compiled during install.
- cf2ab49: Document that `permissions` is validated but never enforced: the value is not passed to the SDK, so `read-only` does **not** stop the agent from editing files or running shell commands. Tool access follows your API key and account. It is wired to the SDK's tool restrictions in v2.

  `cursor-version` is likewise ignored — the SDK manages the agent version.

- cf2ab49: Fix the action failing with a module resolution error at every published tag. `dist/` was gitignored while `action.yml` executed `dist/index.mjs`, so the file never existed for consumers — only this repository's own smoke test worked, because it downloaded `dist/` as a build artifact first.

  `dist/` is now committed. It holds only this repository's own code (5.8 kB): `@cursor/sdk` cannot be bundled, because it dynamically imports its own webpack chunks at runtime and resolves a native `@cursor/sdk-<platform>` package, so it stays external and the action installs it.

## 1.0.0

### Major Changes

- e1d3c03: Migrate to the official `@cursor/sdk` and update action execution type to composite.

## 0.1.0

### Minor Changes

- [`b4f9f43`](https://github.com/PunGrumpy/cursor-action/commit/b4f9f43d1eea68d4f72b2b33096b0e6e52bb9afb) Thanks [@PunGrumpy](https://github.com/PunGrumpy)! - Implement the GitHub Action: validate inputs, install Cursor CLI with caching, run `cursor-agent`, and expose outputs plus a job summary for CI.

- [`80378b3`](https://github.com/PunGrumpy/cursor-action/commit/80378b35f172398774ae06167094ef3a40a8739f) Thanks [@PunGrumpy](https://github.com/PunGrumpy)! - Add build script with `@vercel/ncc`

- [`bdd71a9`](https://github.com/PunGrumpy/cursor-action/commit/bdd71a91db6a60650ebfbb277665d09ff4b44506) Thanks [@PunGrumpy](https://github.com/PunGrumpy)! - Add `action.yml` with documented inputs/outputs, Node 24 runtime, and `dist/index.js` entry.

### Patch Changes

- [`58d5bec`](https://github.com/PunGrumpy/cursor-action/commit/58d5becedd49a997bc18bd1c6f6e6f6c62a4872f) Thanks [@PunGrumpy](https://github.com/PunGrumpy)! - Update default model to "auto"

- [`4088bd3`](https://github.com/PunGrumpy/cursor-action/commit/4088bd321e96b85504aff05178838ac5209e786a) Thanks [@PunGrumpy](https://github.com/PunGrumpy)! - Ensure `runAgent` returns `cliVersion` when the primary `cursor-agent chat` invocation succeeds, keeping successful result shape consistent with fallback paths.

- [`532d8fd`](https://github.com/PunGrumpy/cursor-action/commit/532d8fd393da7a3b9c24da5128d76d668b159bc7) Thanks [@PunGrumpy](https://github.com/PunGrumpy)! - Fix Cursor CLI download URLs: resolve `latest` via the lab endpoint (validate HTTP 200 and lab id shape), fall back to parsing `https://cursor.com/install` when the lab `latest-version` URL returns 403, use `windows` in artifact paths on Win32, and allow pinning lab build ids in `cursor-version` input validation. Install the full extracted agent package (launcher + bundled `node`, etc.) instead of only the `cursor-agent` file, and bump cache keys so old incomplete installs are not reused. Use `fs.cp` with `force` when writing install directory entries. When `cursor-agent` exits non-zero, surface stderr in Actions warnings and in the job summary.

- [`1f1ce6c`](https://github.com/PunGrumpy/cursor-action/commit/1f1ce6c9240c061622e1c7fa3419a986bcb3822c) Thanks [@PunGrumpy](https://github.com/PunGrumpy)! - Run CI smoke tests in an isolated temporary workspace to avoid repository-local Cursor hooks/config affecting headless runs. Also expose a workflow-level smoke test model override and improve runner diagnostics with an auth/entitlement preflight check.

- [`ee1d476`](https://github.com/PunGrumpy/cursor-action/commit/ee1d4766dd74aec5da1ff9275a5480d731edb17e) Thanks [@PunGrumpy](https://github.com/PunGrumpy)! - Retry `cursor-agent` with headless print mode (`-p`) when the primary `chat` invocation fails silently or looks like a CLI mismatch; collect `cursor-agent --version` and add job-summary diagnostics. Document CI troubleshooting in the README.
