# Error reference

Every failure is a `ScubaTalkError`. Check `error.code`. Don't use `instanceof`, which breaks across bundles; use `isScubaTalkError(e, code?)` instead. `code` can be one code or a list: `isScubaTalkError(e, ['AUTH_REQUIRED', 'SESSION_EXPIRED'])`.

```ts
import { isScubaTalkError } from 'scubatalk-client';

try {
  await db.threads.reply(672070, '<p>Thanks!</p>');
} catch (e) {
  if (!isScubaTalkError(e)) throw e;
  switch (e.code) {
    case 'RATE_LIMITED': return showToast(`Slow down: try again in ${e.retryAfter}s`);
    case 'SESSION_EXPIRED': return goToLogin();
    case 'FORBIDDEN': return showToast(e.details[0] ?? e.message); // the site's own wording
    default: return showToast(e.message);
  }
}
```

## Fields

| Field        | Meaning                                                                                                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `code`       | One of the codes below                                                                                                                                                             |
| `message`    | `Couldn't <action>: <reason>. <what to do>.` Written for developers, safe to show users                                                                                            |
| `details`    | The site's own messages, verbatim                                                                                                                                                  |
| `fields`     | Validation messages per form field, when the site names them                                                                                                                       |
| `status`     | HTTP status, if there was a response                                                                                                                                               |
| `retryable`  | `true` if repeating the same call can succeed                                                                                                                                      |
| `retryAfter` | Seconds to wait (flood control or `Retry-After`)                                                                                                                                   |
| `outcome`    | Writes only: `'not-sent'` (the site refused, or the request never left) or `'unknown'` (it may have been saved)                                                                    |
| `attempts`   | Attempts made, including retries                                                                                                                                                   |
| `operation`  | SDK method, e.g. `threads.reply`                                                                                                                                                   |
| `request`    | Method and URL, with tokens removed                                                                                                                                                |
| `toJSON()`   | For logs and crash reporting: no cookies, tokens or message bodies. `details` and `fields` are included verbatim (the site's wording can quote what was typed, such as a username) |

## Codes

| Code                  | When                                                                                        | Retried automatically                                                | Suggested UI                                |
| --------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------- |
| `NETWORK`             | No response: offline, DNS, TLS or connection reset                                          | yes (reads and idempotent writes; see [Writes](#writes-and-outcome)) | "You're offline" with a retry button        |
| `TIMEOUT`             | No response before `attemptTimeout`/`timeout`                                               | yes (same as `NETWORK`)                                              | "Taking too long", retry                    |
| `ABORTED`             | Your `AbortSignal` fired                                                                    | no                                                                   | nothing                                     |
| `RATE_LIMITED`        | Flood control ("must wait at least N seconds") or HTTP 429                                  | yes, after `retryAfter`, if ≤ `retry.maxRetryAfter` (30 s)           | countdown using `retryAfter`                |
| `CHALLENGE`           | Cloudflare or captcha page instead of content                                               | no                                                                   | open the site in a WebView once, then retry |
| `SERVER`              | HTTP 5xx                                                                                    | yes (same as `NETWORK`)                                              | "ScubaBoard is having trouble"              |
| `MAINTENANCE`         | The board is closed                                                                         | yes                                                                  | maintenance banner                          |
| `AUTH_REQUIRED`       | Needs a login; you're a guest                                                               | no                                                                   | go to login                                 |
| `SESSION_EXPIRED`     | You were logged in, but the site no longer thinks so                                        | after `onSessionExpired` returns true                                | log in again                                |
| `INVALID_CREDENTIALS` | Wrong username or password                                                                  | no                                                                   | show `e.details[0]`                         |
| `TWO_STEP_FAILED`     | 2FA code rejected                                                                           | no                                                                   | ask for the code again                      |
| `CSRF`                | Security token rejected twice (one refresh is automatic)                                    | once, automatically                                                  | report a bug                                |
| `FORBIDDEN`           | No permission: edit window over, your own post, locked thread, members can't delete, banned | no                                                                   | show `e.details[0]` (site wording)          |
| `NOT_FOUND`           | Thread, post, member or page doesn't exist or was deleted                                   | no                                                                   | "This was deleted"                          |
| `VALIDATION`          | Input rejected (empty message, bad title, unknown recipient)                                | no                                                                   | show `e.fields` next to inputs              |
| `UNEXPECTED_RESPONSE` | Reply didn't match what the endpoint returns                                                | no (on a non-idempotent write it's uncertain, like `NETWORK`)        | report as a site change                     |
| `PARSE`               | Strict mode only: page missing required parts                                               | no                                                                   | report as a site change                     |
| `CONFIG`              | Invalid client options, or an extension namespace clash                                     | no                                                                   | fix the code                                |

## Writes and `outcome`

Idempotent writes (settings saves, avatar and banner uploads, email changes, push subscribe and unsubscribe, `alerts.markAllRead`, `alerts.setRead`, chat `setStatus`, edits, watches) are retried like reads. Other writes are never blindly retried. Flood control and maintenance are the exception: the site refused the request, so it's retried after the wait even for writes.

When a non-idempotent write fails in a way that leaves it unclear whether it was saved (`NETWORK`, `TIMEOUT`, `SERVER` or `UNEXPECTED_RESPONSE`), what happens depends on the method.

`threads.reply`, `threads.create`, `messages.reply`, `messages.start`, `media.comment`, `resources.postUpdate` and chat `send`, `join` and `leave` check the thread, inbox or room first:

- **It landed:** the call succeeds and returns the result.
- **It didn't land:** the SDK sends it once more, then throws with `outcome: 'not-sent'` if that fails too.
- **It can't tell:** the SDK throws with `outcome: 'unknown'` and doesn't resend.

All other non-idempotent writes (reactions, votes, toggles such as follow, ignore and star, DM invites, attachment and media uploads, `chat.like`, reports, `alerts.toggleRead`, and `account.changePassword`, where a resend would carry the old password) aren't checked: they throw with `outcome: 'unknown'` straight away. Check the state before trying again.

Turn verification off with `verifyWrites: false` on the client, or `{ verify: false }` on a single call (an uncertain failure then throws `outcome: 'unknown'`). `{ verify: { resend: false } }` checks but never resends.

When the site refuses a write (flood control, permissions, validation), the error has `outcome: 'not-sent'`, so a retry is safe.

## Errors that don't come from the site

A method that rejects its own arguments or state before sending anything (an invalid id, or a two-step settings call that needs the password confirmed when none was passed, which throws `AUTH_REQUIRED`) throws a `ScubaTalkError` without emitting the `error` event. The `error` event covers requests to the site.

## Site wording

`FORBIDDEN`, `RATE_LIMITED` and the login errors are recognized by ScubaBoard's English messages (`defaultErrorPhrases`). If the site changes its wording before the SDK is updated, add your own:

```ts
new ScubaTalk({ errorPhrases: [{ pattern: /slow down/i, code: 'RATE_LIMITED' }] });
```
