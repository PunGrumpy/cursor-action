---
"@pungrumpy/cursor-action": patch
---

Tool-call lines in the step log can no longer be read as workflow commands. The model chooses tool arguments, and an argument containing `##[`, the runner's older command prefix, reached the log unchanged. It is now printed as `## [`.
