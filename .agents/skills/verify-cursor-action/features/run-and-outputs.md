# Run and outputs

## Sub-features

- The `summary`, `exit-code`, `status`, and `duration-ms` step outputs.
- The job summary written to `GITHUB_STEP_SUMMARY`.
- Releasing the agent after the run.
- The process ends about five seconds after the action is done, even when the SDK leaves a handle open.

## How to get to it (user POV)

A workflow step runs the action with a `prompt`. Later steps read `steps.<id>.outputs.*`.

## Driving it with drive.mjs

```sh
node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario finished
```

Proof: `exitCode` is `0`, `outputs.status` is `finished`, `outputs.summary` is `stub answer`, and `stub-events.jsonl` ends with `dispose`.

```sh
node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario lingering-handle
```

Proof: `killed` is `false`, `exitCode` is `0`, `elapsedMs` is a little over 5000, and `action.log` ends with "Ending it."

## Failing the step

An invalid input, a failed run, and a status the action does not know each fail the step.

```sh
node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario finished --timeout abc
```

Proof: `exitCode` is `1`, `outputs` is `{}`, `stubEvents` is `[]`, and `action.log` holds `::error::Invalid 'timeout' value: 'abc'` and no `::add-mask::` line, because inputs are checked before the key is masked.

```sh
node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario run-error
```

Proof: `exitCode` is `1`, `outputs.status` is `error`, `action.log` holds `::warning::Agent execution failed: stub failure` and not `Models this API key can use`, and `step-summary.md` holds `❌ Failed (exit 1)` and `Agent Error (stderr)`. The catalog is listed only when the error mentions a model.

```sh
node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario unknown-status
```

Proof: `exitCode` is `1`, `outputs.status` is `expired`, and `action.log` holds `Agent run ended with status 'expired'.`

## Gotchas

- `total-tokens` and the other token outputs appear only when the run reports usage. The stub reports none.
