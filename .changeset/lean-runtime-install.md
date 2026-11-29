---
"@pungrumpy/cursor-action": patch
---

The action no longer installs TypeScript at runtime. It was listed as a peer dependency, so every job downloaded and unpacked it without using it. The action's own install is about 23 MB smaller.
