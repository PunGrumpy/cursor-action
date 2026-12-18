---
"@pungrumpy/cursor-action": patch
---

`timeout` now covers creating the agent and sending the prompt. A start that never answered used to hold the step until the job's own time limit. It now ends the step as `cancelled` with exit code `1`, and the time a slow start takes is no longer added on top of `timeout`.
