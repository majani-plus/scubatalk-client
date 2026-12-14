---
"scubatalk-client": patch
---

`feeds.newPosts()` works for guests. The site doesn't redirect guests to a saved "what's new" result, so the SDK threw `Couldn't use "/whats-new/posts/" as a "what's new" URL`; it now pages `/whats-new/posts/` itself. Page 1 also no longer loads twice for members.
