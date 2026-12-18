---
"@pungrumpy/cursor-action": patch
---

The action installs its dependencies without running package scripts. The step log no longer shows `husky: command not found`, and nothing a dependency ships runs during the install.
