---
title: Testing with the mock site
description: Test your app against a fake ScubaBoard, including flood control, expired tokens, login walls and hung requests.
sidebar:
  order: 10
---

Your tests shouldn't talk to the real ScubaBoard. `scubatalk-client/testing` gives you a fake site you pass to the client as its `fetch`. You decide what each route returns, and the client runs its real code against it: retries, error classification, CSRF refresh and write checks.

## A first test

```ts title="reply.test.ts"
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isScubaTalkError, ScubaTalk } from 'scubatalk-client';
import { createMockSite, type MockRoute, page, reply } from 'scubatalk-client/testing';

const BASE = 'https://scubaboard.com/community';
// JSON calls (every POST) fetch a security token first. Serve one from a page.
const token: MockRoute = ['GET', '/misc/style', () => reply.html(page({ loggedIn: true }))];

test('reply returns the new post id', async () => {
  const site = createMockSite([
    token,
    ['POST', '/threads/5/add-reply', () => reply.json({ status: 'ok', redirect: `${BASE}/threads/t.5/post-9` })],
  ]);
  const db = new ScubaTalk({ fetch: site.fetch, minIntervalMs: 100 });

  const { postId } = await db.threads.reply(5, '<p>Hi</p>');
  assert.equal(postId, 9);

  const sent = await site.calls('POST', '/threads/5/add-reply')[0].formData();
  assert.equal(sent.get('message_html'), '<p>Hi</p>');
});
```

The examples use Node's built-in test runner, but the mock site is a plain `fetch` function, so any runner works.

:::tip
Forgot a route? The mock answers unmatched requests with a 404 error page reading "No mock for POST /some/path", so the call fails with `NOT_FOUND` and that text in `e.details[0]`. A missing `/misc/style` route is the most common cause.
:::

## `createMockSite(routes, opts?)`

Each route is `[method, path, handler]`:

- **`method`**: `'GET'` or `'POST'`.
- **`path`**: the path under `/community`, with its query string. A string matches the exact path and query, or the path alone ignoring the query. A `RegExp` is tested against path plus query. Change the prefix with `createMockSite(routes, { basePath: '/forum' })`.
- **`handler(req, { call })`**: returns a `Response` (or a promise of one). `req` is the real `Request`. `call` counts the calls to this route, starting at 1, so you can fail the first and succeed the second.

The first matching route wins. The returned `MockSite` has:

| Member                | What it is                                                        |
| --------------------- | ----------------------------------------------------------------- |
| `fetch`               | Pass it as the client's `fetch` option                            |
| `requests`            | Every request received, in order (clones, so bodies are readable) |
| `calls(method, path)` | The requests matching a method and path, matched like routes      |

Use `minIntervalMs: 100` (the lowest allowed) in tests so the request spacing doesn't slow them down.

## `page(opts)`

`page()` builds a minimal XenForo-shaped HTML page with the markers the client reads: login state, the security token and the current user.

| Option      | Default                     | Effect                                        |
| ----------- | --------------------------- | --------------------------------------------- |
| `loggedIn`  | `false`                     | Renders as a member (`data-logged-in="true"`) |
| `user`      | `{ id: 1, name: 'tester' }` | The logged-in user shown in the header        |
| `csrf`      | a dummy token               | The page's security token                     |
| `template`  | `'page'`                    | XenForo template name (`'error'`, `'login'`…) |
| `title`     | none                        | Page title (`h1`)                             |
| `canonical` | none                        | `<link rel="canonical">`                      |
| `body`      | none                        | HTML placed in the page content               |
| `error`     | none                        | An error message block, as XenForo renders it |

For realistic pages (a whole thread, a forum list), record real ones instead (see [Recording fixtures](#recording-fixtures)).

## `reply` helpers

Plain responses:

| Helper                                              | Returns                                                                                         |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `reply.html(body, { status?, cookies?, headers? })` | HTML response, 200 by default; `cookies` are `Set-Cookie` strings                               |
| `reply.json(body, { status?, cookies?, headers? })` | JSON response                                                                                   |
| `reply.redirect(location, status = 303, cookies?)`  | A redirect                                                                                      |
| `reply.xfError(message, status = 200)`              | XenForo JSON error; `message` is a string, a list, or `{ field: message }` for per-field errors |

Ready-made failures, each matching what the real site sends:

| Helper                                      | Client sees                                                                |
| ------------------------------------------- | -------------------------------------------------------------------------- |
| `reply.floodControl(seconds)`               | `RATE_LIMITED` with `retryAfter`                                           |
| `reply.csrfError()`                         | refreshed and resent once; `CSRF` if it happens again                      |
| `reply.loginRequired()`                     | `AUTH_REQUIRED` for a guest, `SESSION_EXPIRED` if the client was logged in |
| `reply.noPermission()`                      | `FORBIDDEN`, with the site's sentence in `details`                         |
| `reply.notFound(what = 'thread')`           | `NOT_FOUND` (an HTML 404 error page)                                       |
| `reply.challenge()`                         | `CHALLENGE` (a Cloudflare page)                                            |
| `reply.serverError(status = 503, headers?)` | `SERVER`, retried for reads                                                |
| `reply.networkError()`                      | `NETWORK` (rejects like `fetch` does offline), retried for reads           |
| `reply.hang(req)`                           | never answers until the request is aborted: `TIMEOUT` or `ABORTED`         |

## Testing failures

The client really waits before retries. A few options keep tests fast and predictable.

**Flood control over 30 seconds** is thrown straight away, which makes it the easiest to test:

```ts
const site = createMockSite([token, ['POST', '/threads/5/add-reply', () => reply.floodControl(45)]]);
const db = new ScubaTalk({ fetch: site.fetch, minIntervalMs: 100 });

await assert.rejects(db.threads.reply(5, '<p>x</p>'), (e) => {
  assert.ok(isScubaTalkError(e, 'RATE_LIMITED'));
  assert.equal(e.retryAfter, 45);
  assert.equal(e.outcome, 'not-sent');
  return true;
});
```

**Shorter waits are retried** after the wait the site gave. Skip the real sleeping with the `timing` option, or turn retries off:

```ts
const db = new ScubaTalk({
  fetch: site.fetch,
  minIntervalMs: 100,
  timing: { sleep: async () => {} }, // no real waits (also skips request spacing)
  // or: retry: { attempts: 1 },
});
```

**Fail once, then succeed**, using the call count:

```ts
['GET', '/forums/', (_req, { call }) => (call === 1 ? reply.networkError() : reply.html(page({ loggedIn: true })))];
```

Listen to `db.on('retry', …)` to assert that a retry happened.

**An expired token** is refreshed for you. The call succeeds, and the token route is hit twice:

```ts
const site = createMockSite([
  token,
  [
    'POST',
    '/threads/5/add-reply',
    (_r, { call }) => (call === 1 ? reply.csrfError() : reply.json({ status: 'ok', redirect: `${BASE}/threads/t.5/post-9` })),
  ],
]);
// …reply succeeds; site.calls('GET', '/misc/style').length === 2
```

**Hung requests** need short deadlines:

```ts
const site = createMockSite([['GET', '/slow/', (req) => reply.hang(req)]]);
const db = new ScubaTalk({ fetch: site.fetch, minIntervalMs: 100, attemptTimeout: 1000, timeout: 50 });
await assert.rejects(db.page('/slow/'), (e) => isScubaTalkError(e, 'TIMEOUT'));
```

Abort your own `AbortController` instead to get `ABORTED`.

**Session expiry:** serve `page({ loggedIn: true })` first, then `page({ loggedIn: false })` or `reply.loginRequired()`, and check that your `onSessionExpired` hook runs.

**Uncertain writes:** make the POST fail with `reply.networkError()` and serve the page the client checks afterwards (`GET /threads/5/latest` for a reply to thread 5). If your page shows the post, the call succeeds without a resend. See [Errors & retries](./errors.md#writes-and-outcome).

## Recording fixtures

`recordMiddleware` (from the main `scubatalk-client` entry, not `/testing`) hands you every request and response the client makes, so you can save real pages and replay them in tests:

```ts
import { recordMiddleware, ScubaTalk, type RecordedExchange } from 'scubatalk-client';

const recorded: RecordedExchange[] = [];
const db = new ScubaTalk({
  minIntervalMs: 1000,
  use: [recordMiddleware((x) => void recorded.push(x))],
});

await db.forums.list();
// recorded[0]: { operation, request: { method, url }, response: { status, url, contentType, body }, ms }
```

Then serve the saved body from the mock site:

```ts
['GET', '/forums/', () => reply.html(savedForumListHtml)];
```

Recordings are redacted: URLs have tokens and passwords masked, and bodies have cookie values, CSRF tokens, logout links and password fields masked. That isn't everything private, though. Before you commit a fixture, check it for attachment hashes, email addresses and private messages, and record from an account with nothing personal in it.

:::caution
Recording means talking to the real site. Record a handful of pages you need, read-only, with `minIntervalMs` of 1000 or more. Don't loop over pages. See [Being a good citizen](./good-citizen.md).
:::
