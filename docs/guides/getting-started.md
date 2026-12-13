---
title: Getting started
description: Install the SDK, create a client, choose the options that matter, and make your first call.
sidebar:
  order: 1
---

This page gets you from nothing to a working read call, and explains the client options you're likely to touch.

## Install

The package isn't on npm yet. Until it is, add the repository to your project (the ScubaTalk app uses it as a git submodule) and import it from there. Once it's published, installing will be:

```sh
npm install scubatalk-client
```

It's an ES module with TypeScript types. A mock site for your own tests lives at `scubatalk-client/testing` (see [Testing your app](./testing.md)).

## Create a client

```ts
import { ScubaTalk } from 'scubatalk-client';

const db = new ScubaTalk();
```

With no options, the client talks to `https://scubaboard.com/community`, keeps the login in memory, and picks a cookie mode for your runtime. One client holds one login, so create one per signed-in user and reuse it.

## Your first call

Reading forums doesn't need a login:

```ts
const categories = await db.forums.list();
for (const c of categories)
  console.log(
    c.title,
    c.forums.map((f) => f.title),
  );

const forum = await db.forums.get(265);
console.log(forum.title, `page ${forum.page} of ${forum.totalPages}`);
for (const t of forum.items) console.log(`- ${t.title} (${t.replies ?? 0} replies)`);
```

Paged results (`forums.get`, `threads.get`, `messages.get`, search, feeds) all have `items`, `page` and `totalPages`. Dates are Unix timestamps in seconds, so use `new Date(post.date * 1000)`.

## Client options

Everything is optional. These are the ones that matter for most apps:

| Option             | Default                            | What it does                                                                                                     |
| ------------------ | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `baseUrl`          | `https://scubaboard.com/community` | Where the forum lives. Change it only for a proxy or a test server.                                              |
| `fetch`            | global `fetch`                     | Your own fetch: a proxy, certificate pinning, or a mock site in tests.                                           |
| `session`          | in memory                          | A store that keeps the login between launches. See [Authentication](./authentication.md#keeping-the-login).      |
| `cookies`          | none                               | Initial cookies. Prefer `session`.                                                                               |
| `cookieMode`       | detected                           | `'jar'` or `'platform'`. See [Cookie modes](#cookie-modes).                                                      |
| `userAgent`        | none                               | Sent as `User-Agent` where the runtime allows it.                                                                |
| `minIntervalMs`    | `300`                              | Minimum gap between requests. The floor is 100; lower throws `CONFIG`.                                           |
| `maxConcurrent`    | `2`                                | Requests in flight at once.                                                                                      |
| `timeout`          | `30000`                            | Deadline for a whole call, retries included, in ms.                                                              |
| `attemptTimeout`   | `15000`                            | Deadline for one attempt, in ms.                                                                                 |
| `retry`            | see below                          | Retry policy for reads and refused writes.                                                                       |
| `verifyWrites`     | `true`                             | Check whether an uncertain write landed before resending. See [Writing safely](./writing.md#write-verification). |
| `onSessionExpired` | none                               | Called when a logged-in session stops being logged in.                                                           |
| `logger`           | none                               | Receives redacted debug logs. In Node, `DEBUG=scubatalk` logs to the console.                                    |
| `use`              | none                               | Extra middleware.                                                                                                |
| `strict`           | `false`                            | Throw `PARSE` when a page is missing required parts, instead of emitting a `parse-issue` event.                  |
| `parsers`          | built in                           | Replace a parser to hotfix a site change before an SDK release.                                                  |
| `errorPhrases`     | built in                           | Extra site wording to map to error codes.                                                                        |

`retry` takes:

```ts
const db = new ScubaTalk({
  retry: {
    attempts: 3, // total attempts, including the first
    baseDelayMs: 500, // first backoff step
    maxDelayMs: 8000, // backoff ceiling
    maxRetryAfter: 30, // longest flood-control wait (seconds) to wait out automatically
  },
});
```

Reads are retried on network errors, timeouts, 5xx, maintenance pages and flood control, with jittered exponential backoff. Writes are never retried blindly; [Writing safely](./writing.md) explains what happens instead.

### Per-call options

Every method that makes a request takes an options object as its last argument with `signal`, `timeout` and `priority`:

```ts
const controller = new AbortController();
const thread = await db.threads.get(672070, { page: 2, signal: controller.signal, timeout: 10_000 });

// Background polling waits behind user actions
await db.auth.refreshVisitor({ priority: 'low' });
```

Requests are queued with `high` priority by default. Use `low` for polling and prefetching so taps stay fast.

### Middleware

`use` adds middleware around every HTTP attempt, outermost first. A middleware gets the request context and a `next` function:

```ts title="timing.ts"
import { type Middleware, ScubaTalk } from 'scubatalk-client';

const timing: Middleware = async (ctx, next) => {
  const t = Date.now();
  const res = await next(ctx);
  console.log(`${ctx.method} ${ctx.url.pathname} → ${res.status} in ${Date.now() - t} ms (attempt ${ctx.attempt})`);
  return res;
};

const db = new ScubaTalk({ use: [timing] });
```

Your middleware runs outside the built-in ones (cookies and the request queue). To control the full chain, pass a function instead: `use: (defaults) => [...defaults]`. `recordMiddleware(fn)` is exported for saving redacted responses as test fixtures.

### Events

`db.on(event, fn)` returns a function that removes the listener:

```ts
const off = db.on('retry', (e) => console.log(`retrying ${e.operation} in ${e.delayMs} ms (${e.code})`));
off();
```

Events: `request`, `response`, `retry`, `error`, `session`, `visitor`, `account-status`, `verify` and `parse-issue`. A listener that throws never breaks a request.

## Cookie modes

The login lives in cookies. `cookieMode` decides who keeps them.

| Mode         | Who keeps cookies                                 | Redirects                                 | Used on                          |
| ------------ | ------------------------------------------------- | ----------------------------------------- | -------------------------------- |
| `'jar'`      | The client, in its own jar, sent only to the site | Followed by the client, never off-site    | Node, Bun, Deno, servers         |
| `'platform'` | The runtime's own cookie store                    | GETs followed by the runtime; POSTs never | React Native, browser extensions |

If you don't set it, the client picks `'jar'` when the runtime can read `Set-Cookie` headers, and `'platform'` when it can't (React Native). `db.cookieMode` tells you which one it chose.

In platform mode the client never sees the cookies, so `db.cookies` stays empty and the `session` store isn't updated after login. The runtime is responsible for keeping the login. Cookie persistence in platform mode is still being verified on React Native before 1.0.

## Runtime notes

**Node, Bun, Deno.** Works out of the box with the global `fetch`. Node 20 or later.

**React Native.** `fetch` keeps cookies and follows redirects itself, so the client uses platform mode. File uploads accept expo-file-system `File` objects as they are.

**Browsers.** ScubaBoard sends no CORS headers, so a web page can't call it directly. You need a proxy on your own origin, with `baseUrl` pointing at it. Browsers also hide `Set-Cookie` from scripts, so set `cookieMode: 'platform'` there.

:::caution
The proxy setup is the least tested. The client only sends requests to `baseUrl`'s host, while URLs in parsed results still point at `https://scubaboard.com`.
:::

## Next

- [Authentication](./authentication.md) to log in and keep the session.
- [Reading](./reading.md) for everything you can fetch.
- [Errors](./errors.md) for the error codes and what to show users.
