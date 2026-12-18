---
"@pungrumpy/cursor-action": patch
---

`timeout` accepts only a whole number of seconds. Values such as `300.9`, `1e3` and `0x10` used to be read as 300, 1000 and 16. They now fail the step with the same message as any other invalid timeout.
