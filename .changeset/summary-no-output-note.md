---
"@pungrumpy/cursor-action": patch
---

The job summary shows _No output was produced._ in italics when the agent returned no text. It used to print the underscores. The `summary` output now has every terminal control sequence removed, not only colour codes.
