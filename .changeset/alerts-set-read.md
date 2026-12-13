---
"scubatalk-client": minor
---

`alerts.setRead(id, read)` marks one alert read or unread explicitly (`unread=0|1`, as the site's own alert list sends). It's idempotent, so it's retried like a read. `toggleRead` still flips the current state.
