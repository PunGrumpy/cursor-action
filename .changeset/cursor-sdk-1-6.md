---
"@pungrumpy/cursor-action": patch
---

Update `@cursor/sdk` to 1.6.1 and install `zod` 4.6 or newer, which clears the high-severity advisory GHSA-mrhx-c7xc-m3w5 from the action's install. The newer SDK bundles its own transport dependencies, so the install on the runner is smaller.
