---
"@pungrumpy/cursor-action": patch
---

The step fails unless the run finished. A run that ends in a state other than `finished`, `error` or `cancelled` used to pass with an empty summary. After a timeout, the message no longer mentions a cancel request when the run could not be cancelled, and an error the run reports after its deadline is kept in the job summary.
