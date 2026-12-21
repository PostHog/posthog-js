---
'posthog-js': patch
---

fix: session recording now handles a session change in one place, which changes some behaviour:

- a recorder that wakes after the idle threshold marks itself idle before it rotates, so the new session waits for an interaction before it ships
- `$session_id_change` is emitted after the recorder restarts for the new session
- the recorder always restarts explicitly on a session change
- a stopped recorder no longer adopts new session ids from rrweb's emit path
- after a forced idle reset, a refused restart keeps listening, so the next session checks again
- a `before_send` that stops or discards the recorder during the rotation flush is no longer undone by the restart
