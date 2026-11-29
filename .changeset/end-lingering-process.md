---
"@pungrumpy/cursor-action": patch
---

The step now ends once the action is done. If the SDK left something running after the outputs were written, such as a request that never returned, the process stayed alive and the step with it. The action now ends its process five seconds after it finishes.
