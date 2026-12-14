---
"scubatalk-client": minor
---

Every exported type, field and method is documented. The client's namespaces have named types (`ThreadsApi`, `AccountApi`, …) so the API reference lists their methods, `resources.edit()` takes a named `ResourcePatch`, and `ErrorInit` is exported.

Fixes found while documenting:

- `members.follow/unfollow` and `members.ignore/unignore` read the profile first and send nothing when the member is already in that state. Before, a repeat call toggled twice (unfollow, then follow again), which could alert the member again. Profiles now report `following` and `ignoring`.
- `account.changePassword` is no longer resent after an uncertain failure: once the change lands, the resend carries the old password. It throws with `outcome: 'unknown'` instead.
- `messages.start` with an unknown recipient throws `VALIDATION`, not `NOT_FOUND`.
- `Resource.canEdit` and `canPostUpdate` only count links to the resource's own routes, not links in its description (e.g. a document URL ending in `/edit`).
- A member page without a canonical link gets `url` `/members/{id}/` instead of `''`.
- Reply forms with an empty attachment hash report `attachmentHash` as absent, not `''`.
