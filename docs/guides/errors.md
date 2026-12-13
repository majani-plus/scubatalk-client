---
title: Errors & retries
description: Every error code, what the SDK retries on its own, how writes stay safe, and how to show failures to users.
sidebar:
  order: 9
---

Every failure the SDK reports is a `ScubaTalkError` with a stable `code` and a readable message. This page lists the codes, explains what the client already retries for you, and suggests what to show users.

## Catching errors

Use `isScubaTalkError(e, code?)`, not `instanceof`, because `instanceof` breaks across bundles and duplicate installs. It also takes one code or an array of codes, as a shortcut when that is all you handle: `if (isScubaTalkError(e, ['NETWORK', 'TIMEOUT'])) showOffline();`. To handle several codes, narrow once and switch on `e.code`:

```ts
import { isScubaTalkError } from 'scubatalk-client';

try {
  await db.threads.reply(672070, '<p>Thanks!</p>');
} catch (e) {
  if (!isScubaTalkError(e)) throw e;
  if (e.code === 'NETWORK' || e.code === 'TIMEOUT') return showOffline();
  switch (e.code) {
    case 'RATE_LIMITED': return showToast(`Slow down: try again in ${e.retryAfter}s`);
    case 'SESSION_EXPIRED': return goToLogin();
    case 'FORBIDDEN': return showToast(e.details[0] ?? e.message); // the site's own wording
    case 'VALIDATION': return showFieldErrors(e.fields ?? {});
    default: return showToast(e.message);
  }
}
```

## The message

Messages follow one pattern: **"Couldn't &lt;action&gt;: &lt;reason&gt;. &lt;what to do&gt;."** When the site explained the failure, its own words become the reason:

```
Couldn't post reply to thread 672070: you must wait at least 28 seconds before performing this action (flood control). Retry after 28s.
```

They're written for developers, but are short and plain enough to show users. If more than one attempt was made, the reason says so ("… after 3 attempts").

## Fields

| Field        | Meaning                                                                                |
| ------------ | -------------------------------------------------------------------------------------- |
| `code`       | One of the codes below                                                                 |
| `message`    | The "Couldn't …" sentence                                                              |
| `details`    | The site's own messages, verbatim (may be empty)                                       |
| `fields`     | Validation messages per form field, when the site names them                           |
| `status`     | HTTP status, if there was a response                                                   |
| `retryable`  | `true` for `NETWORK`, `TIMEOUT`, `RATE_LIMITED`, `SERVER` and `MAINTENANCE`            |
| `retryAfter` | Seconds to wait (flood control or a `Retry-After` header)                              |
| `outcome`    | Writes only: `'not-sent'` or `'unknown'` (see below)                                   |
| `attempts`   | Attempts made, including the first                                                     |
| `operation`  | The SDK method, e.g. `'threads.reply'`                                                 |
| `request`    | `{ method, url }` with tokens and passwords masked                                     |
| `toJSON()`   | A plain object for logs and crash reporting, without cookies, tokens or request bodies |

## Codes

| Code                  | When                                                                                      | Retried by the SDK                            | Suggested UI                                |
| --------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------- |
| `NETWORK`             | No response: offline, DNS, TLS, connection reset                                          | yes (writes: only after checking, see below)  | "You're offline" with a retry button        |
| `TIMEOUT`             | No response before `attemptTimeout` or `timeout`                                          | yes (same as `NETWORK`)                       | "Taking too long", retry                    |
| `ABORTED`             | Your `AbortSignal` fired                                                                  | no                                            | nothing                                     |
| `RATE_LIMITED`        | Flood control ("must wait at least N seconds") or HTTP 429                                | yes, after `retryAfter`, if it's at most 30 s | countdown from `retryAfter`                 |
| `CHALLENGE`           | A Cloudflare or captcha page came back instead of content                                 | no                                            | open the site in a WebView once, then retry |
| `SERVER`              | HTTP 5xx                                                                                  | yes (writes: only after checking)             | "ScubaBoard is having trouble"              |
| `MAINTENANCE`         | The board is closed                                                                       | yes                                           | maintenance banner                          |
| `AUTH_REQUIRED`       | Needs a login and you're a guest                                                          | no                                            | go to login                                 |
| `SESSION_EXPIRED`     | You were logged in, but the site no longer thinks so                                      | once, if `onSessionExpired` returns `true`    | log in again                                |
| `INVALID_CREDENTIALS` | Wrong username or password                                                                | no                                            | show `e.details[0]`                         |
| `TWO_STEP_FAILED`     | Two-step code rejected                                                                    | no                                            | ask for the code again                      |
| `CSRF`                | Security token rejected twice (the first rejection is refreshed and resent automatically) | once, automatically                           | report a bug                                |
| `FORBIDDEN`           | No permission: edit window over, reacting to your own post, locked thread, banned         | no                                            | show `e.details[0]` (the site's wording)    |
| `NOT_FOUND`           | Thread, post, member or page doesn't exist or was deleted                                 | no                                            | "This was deleted"                          |
| `VALIDATION`          | Input rejected (empty message, bad title, unknown recipient)                              | no                                            | show `e.fields` next to the inputs          |
| `UNEXPECTED_RESPONSE` | The reply wasn't what the endpoint returns, or a settings save didn't stick               | no                                            | report as a site change                     |
| `PARSE`               | `strict: true` only: a page is missing required parts                                     | no                                            | report as a site change                     |
| `CONFIG`              | Invalid client options, a bad id, or an extension namespace clash                         | no                                            | fix the code                                |

:::note
`AUTH_REQUIRED` isn't always "go to login". Two-step settings throw it with `operation: 'account.twoStep'` when the site wants the password confirmed and you didn't pass one. Check `e.operation` before redirecting.
:::

## How errors are classified

The SDK decides the code from the response, in this order:

1. **Challenge pages.** A Cloudflare or captcha page (a `cf-mitigated: challenge` header, or the challenge markup on a 403, 429 or 503) becomes `CHALLENGE`.
2. **The site's wording.** XenForo's JSON errors and HTML error pages are matched against known English phrases, such as "must wait at least N seconds" or "do not have permission".
3. **The HTTP status.** 429 → `RATE_LIMITED`, 401 → `AUTH_REQUIRED`, 403 → `FORBIDDEN`, 404 and 410 → `NOT_FOUND`, 408 → `TIMEOUT`, 5xx → `SERVER`, other 4xx → `VALIDATION`.
4. **A JSON reply with per-field errors** → `VALIDATION`. Anything else that doesn't fit → `UNEXPECTED_RESPONSE`.

A few more rules apply:

- An unexpected login page is a login wall (`AUTH_REQUIRED`).
- `AUTH_REQUIRED` while you were logged in becomes `SESSION_EXPIRED`, and so does a logged-in page that suddenly renders as a guest.
- Thrown fetch errors become `NETWORK`, `TIMEOUT` or `ABORTED`.
- A redirect off the site becomes `UNEXPECTED_RESPONSE`. It's never followed.

### Custom phrases

The phrases live in `defaultErrorPhrases` (an array of `{ pattern, code }`, first match wins). If ScubaBoard changes its wording before the SDK catches up, add your own with `errorPhrases`. They're checked before the defaults:

```ts
import { ScubaTalk, type ErrorPhrase } from 'scubatalk-client';

const extra: ErrorPhrase[] = [{ pattern: /slow down/i, code: 'RATE_LIMITED' }];
const db = new ScubaTalk({ errorPhrases: extra });
```

For `RATE_LIMITED`, a first capture group holding a number is read as the wait in seconds.

The SDK doesn't enforce the site's rules itself. The site enforces them, and its wording ends up in `e.details`.

## Retries

Retries happen inside the call, so by the time you see an error the SDK has already tried what it safely could.

| Setting               | Default | Where                       |
| --------------------- | ------- | --------------------------- |
| `retry.attempts`      | 3       | client (total, incl. first) |
| `retry.baseDelayMs`   | 500     | client                      |
| `retry.maxDelayMs`    | 8000    | client                      |
| `retry.maxRetryAfter` | 30 s    | client                      |
| `timeout`             | 30 s    | client, or per call         |
| `attemptTimeout`      | 15 s    | client                      |
| `signal`              | none    | per call                    |

```ts
const db = new ScubaTalk({
  retry: { attempts: 4, maxRetryAfter: 60 },
  timeout: 45_000, // whole call, retries included
  attemptTimeout: 10_000,
});

const ctl = new AbortController();
await db.threads.get(672070, { timeout: 10_000, signal: ctl.signal });
```

Every method takes `{ signal, timeout, priority }`, and writes also take `verify`. `retry` and `attemptTimeout` are client-wide only.

- **What's retried:** `NETWORK`, `TIMEOUT`, `SERVER`, `MAINTENANCE` and `RATE_LIMITED`.
- **Backoff:** exponential with full jitter. The wait before retry _n_ is a random time up to `baseDelayMs × 2^(n−1)`, capped at `maxDelayMs`. With the defaults that's up to 0.5 s, then up to 1 s.
- **`Retry-After` and flood control:** when the site says how long to wait, the SDK waits exactly that long. If the wait is longer than `retry.maxRetryAfter`, it throws `RATE_LIMITED` straight away with `retryAfter` set, so you can show a countdown.
- **Deadlines:** `timeout` covers the whole call, waits included. If it runs out mid-wait, you get `TIMEOUT`. `attemptTimeout` limits each attempt.
- **Cancellation:** aborting your `signal` stops the call (queued, in flight or waiting) with `ABORTED`. It's never retried.
- **Security token:** a rejected CSRF token is refreshed and the request resent once.
- **Expired session:** if you set `onSessionExpired`, the SDK calls it. Log in again and return `true`, and the request is replayed once. See [Authentication](./authentication.md).

## Writes and `outcome`

Requests that aren't safe to repeat (replies, new threads, DMs, reactions, chat messages, reports) are **never resent blindly**. What happens depends on why they failed.

**The site refused** (flood control, permissions, validation, CSRF, login, maintenance…): nothing was saved, and `outcome` is `'not-sent'`. Flood control and maintenance are retried automatically, like reads, because nothing happened the first time.

**It's unclear whether it landed** (`NETWORK`, `TIMEOUT`, `SERVER`, `UNEXPECTED_RESPONSE`): methods that can check, such as `threads.reply` and `chat.send`, look at the thread, inbox or room first:

- **It landed:** the call succeeds and returns the result.
- **It didn't land:** the SDK sends it once more. If that fails too, it throws with `outcome: 'not-sent'`.
- **It can't tell:** the SDK throws with `outcome: 'unknown'`, and the message adds "(it may have been saved; check before retrying)".

Writes with no way to check throw `outcome: 'unknown'` right away.

```ts
new ScubaTalk({ verifyWrites: false }); // off everywhere
await db.threads.reply(id, html, { verify: false }); // off for one call
await db.threads.reply(id, html, { verify: { resend: false } }); // check, never resend
```

The `verify` event tells you how each check went: `{ operation, result: 'landed' | 'not-landed' | 'unknown', ms }`.

Settings saves, password and email changes, push registration, marking alerts read, and chat `join`, `leave` and `setStatus` are safe to repeat. The SDK retries them like reads, and their errors have no `outcome`.

## Events

```ts
db.on('retry', (r) => log(`retrying ${r.operation} in ${r.delayMs} ms (${r.code}, attempt ${r.attempt})`));
db.on('error', (e) => crashReporter.add(e.toJSON()));
db.on('parse-issue', (p) => log(`${p.operation}: ${p.parser}.${p.field}: ${p.message}`));
```

- `retry` fires before each automatic retry.
- `error` fires for failures from the request pipeline. Some checks made by the methods themselves are thrown to you without firing `error`: an empty or `/command` chat message, an unknown preference key, a missing two-step password, and a settings save whose changes didn't stick.
- `parse-issue` fires when a page is missing something a parser expected. With `strict: true` the call throws `PARSE` instead.

`db.on` returns a function that removes the listener. A listener that throws never breaks a request.

## Keeping secrets out of logs

- `e.request.url` and the `request` event's `url` have tokens, passwords and codes masked (`***`).
- `e.toJSON()` contains no cookies, tokens or request bodies. Log that, not the raw error.
- The built-in logger (`logger` option, or `DEBUG=scubatalk` in Node) logs events and `toJSON()` output only.
- `recordMiddleware` masks cookie values, CSRF tokens and passwords in recorded bodies (see [Testing](./testing.md#recording-fixtures)).

`e.details` is the site's text, passed through as-is. It doesn't contain your credentials, but treat it as site content.

## Recommended handling

- Show `e.message`, or `e.details[0]` when it's there, for `FORBIDDEN`, `VALIDATION`, `INVALID_CREDENTIALS` and `TWO_STEP_FAILED`. It's the site's own explanation.
- Put `e.fields` next to the matching inputs.
- Use `retryAfter` for a countdown, and disable the send button until it ends.
- On `outcome: 'unknown'`, don't offer a plain "retry". Reload the thread or conversation so the user can see whether it went through.
- On `CHALLENGE`, open the site in a WebView so the user can pass the check, then retry. Never try to solve it automatically (see [Being a good citizen](./good-citizen.md)).
- Report `UNEXPECTED_RESPONSE` and `PARSE` with `e.toJSON()`. They usually mean the site changed.
