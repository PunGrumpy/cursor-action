# Tool-call log

## Sub-features

- One log line per finished tool call, such as `read src/index.ts`.
- A call that is still running prints nothing.
- An argument cannot issue a workflow command. `##[` is printed as `## [`.

## How to get to it (user POV)

A workflow author opens the step log of a run and reads what the agent did.

## Driving it with drive.mjs

```sh
node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario tool-calls
```

Proof: `action.log` holds `read src/index.ts` once and `grep ## [error]stub`. It does not hold `##[error]`.

## Gotchas

- The stub sends the `read` call twice, first as `running` with a cut-off path. Only the completed one is logged.
