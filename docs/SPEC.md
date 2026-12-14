# scubatalk-client: design and status

Published on npm as `scubatalk-client`; see [CHANGELOG.md](../CHANGELOG.md) for the current version. Historical design record for the reliability layer: [specs/0.2-foundations.md](specs/0.2-foundations.md).

## What it is

An unofficial, open-source (MIT) TypeScript SDK for [ScubaBoard](https://scubaboard.com/community/), a XenForo 2.3 forum. It gives apps typed access to everything a regular member can do in a browser.

The site's REST API needs an admin-issued key, so the SDK uses the routes the website itself uses: it parses HTML pages into types, and calls XenForo's JSON mode (`_xfResponseType=json`) for actions. Its first user is the ScubaTalk mobile app (`scubatalk-app`).

## Goals and non-goals

**Goals**

- Everything a logged-in member can do that an app needs: reading, writing, account settings, media, resources, alerts, DMs, two-step.
- One codebase for React Native (Hermes), Node, Bun, Deno, and browsers behind a proxy.
- Typed results, typed errors with readable messages, and no silent failures.
- Native rendering of post content (no WebView needed).
- Polite by default: requests spaced at least 300 ms apart, nothing sent off-site, no circumvention of site protections.

**Non-goals**

- Bulk scraping, archiving or crawling.
- Moderator and admin tools.
- Working around captchas, bans, Cloudflare challenges or rate limits. Sign-up and password reset happen in a web view.
- A hosted backend run by the project.

## Architecture

```
ScubaTalk (client.ts)            namespaces: auth, forums, threads, posts, search, feeds, members, alerts,
  │                              messages, media, resources, attachments, account, push, reactions, forms,
  │                              chat (chat.ts)
  ├─ request()                   the one primitive: deadlines, retries, CSRF refresh, session recovery,
  │                              error classification, write verification. Public, used by extensions.
  ├─ transport.ts                middleware chain, cookie jar (site + https only), manual redirects
  │                              (never off-site), priority queue and throttle, recorder
  ├─ classify.ts / errors.ts     response → ScubaTalkError code, "Couldn't <action>: <reason>. <remedy>."
  ├─ parse.ts / parse-site.ts    pure HTML → data parsers (exported)
  ├─ forms.ts                    read a form → change only some fields → submit like a browser → verify
  ├─ content.ts                  post HTML → content tree, links → in-app targets, Markdown → editor HTML
  └─ testing.ts                  mock site for apps' own tests (`scubatalk-client/testing`)
```

**Key decisions**

- **One error class with a stable `code`**, not a class hierarchy: it survives bundling and duplicate installs, and can be checked exhaustively.
- **Writes are never retried blindly.** After an uncertain failure, the SDK checks whether the write landed (`verify`, configurable per call). Writes the site refused are safe to retry.
- **IDs are numeric only.** String IDs are reduced to their number and rebuilt into routes, so a crafted string can't point a request at another page.
- **Settings are saved by form round-trip:** read the form, change only the requested fields, submit, reload, compare. Rich-text fields keep their blank lines (`<p></p>` → `<p><br></p>`).
- **The site's rules aren't duplicated.** The SDK surfaces the site's own messages (`ScubaTalkError.details`) and per-item permission flags (`canEdit`, `canReply`).

## Status by area

| Area                                                                                            | Status                                            |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Auth: login, two-step (TOTP, email, backup), logout, session store and restore, expiry recovery | Done, verified live                               |
| Sign-up and password reset (web view, `adoptSession`)                                           | Done; the flow depends on the app                 |
| Forums, threads, posts, polls, votes and solutions, reactions, bookmarks, watching              | Done, verified live                               |
| Search, feeds, members, follow and ignore                                                       | Done, verified live                               |
| Alerts, DMs                                                                                     | Done, verified live                               |
| Account settings, two-step management, avatar and banner, password, email                       | Done, verified live                               |
| Media gallery, resources                                                                        | Done, verified live                               |
| Push (Web Push registration)                                                                    | Done, verified live; the relay belongs to the app |
| Content rendering, Markdown composer, sanitizer                                                 | Done; Markdown round-trip verified live           |
| Reports                                                                                         | Built, not verified live                          |
| Account standing (`db.accountStatus`, `account-status` event)                                   | Done; notice wording matched from the site        |
| Resource reviews (`resources.get().reviews`, `resources.review`)                                | Done; reviewing not run live (writes)             |
| Article threads (first post marked up as `message--article`)                                    | Done; fixture test (saved page)                   |
| Site chat (`chat`): room, poll, send, like, report, older messages                              | Done; room and poll live, writes mock only        |

**Account standing.** Every page's notices are read for the account's state: `valid`, `awaiting-approval`, `awaiting-email` or `banned` (`AccountStatus.state`, with the site's own sentences in `notices`). `db.accountStatus` holds the latest; `db.on('account-status')` fires when it changes. Accounts that aren't `valid` can read but not post, so apps should say so before a write rather than let the site refuse it. `account.confirmationStatus()` and `account.resendConfirmation()` cover the email case.

**Resources.** `resources.get(id)` carries `reviews` (the overview's "Latest reviews", newest first) next to `rating` and `ratingCount`; `resources.review(id, rating, message)` rates someone else's resource (1–5 stars, a written review).

**Article threads.** Article-style threads render their first post as `article.message--article` with a "Written by" box instead of the usual user column. `parseThread` reads it as an ordinary post at position 1 with its author, so apps need no special case.

**Chat** (the Siropu Chat add-on at `/chat/`; routes in `docs/site-map.md`). Members only: guests get `AUTH_REQUIRED`.

- `chat.room()`: the room with its latest messages (oldest first), the members in it, `canPost` and `lastId`.
- `chat.since(lastId)`: the poll. It returns new `messages`, `edited` (new HTML), `deleted` ids, and `likes` (messages whose likes changed, with everyone who likes them now; absent when none). `likes` doesn't say whether you like a message: keep `liked` from your own toggles. Poll only while the chat is on screen, and slow down while it's quiet (`active` is the site's own hint).
- `chat.send(html)`: posts a public message and returns that update. Slash commands are refused. A send whose outcome is uncertain is verified with `since()` before any resend.
- `chat.like(id)`: toggles the like and returns the message as it now reads. `chat.report(id, reason)` and `chat.older(beforeId)` (the page's "load more") complete it.
- The like-action payload (`actions.rooms[room][id].likes`, the `.siropuChatMessageLikes` HTML) is taken from the add-on's script, not from a live like.

**Paging.** `account.ignored({ page })` pages like `bookmarks`; it is a single page when the site doesn't paginate the list.

## Before 1.0

1. **React Native verification** (the app's spike). Found so far: Expo's `fetch` honours `redirect: 'manual'`; `Headers.getSetCookie` is missing, so React Native runs in `cookieMode: 'platform'`; `FormData` parts must be strings, Blobs or Expo `File`s, not `{ uri, name, type }`. Still to check:
   - whether Hermes's `URL` and `URLSearchParams` are complete enough;
   - cookies in platform mode (persistence, clearing, sharing with the WebView);
   - HTML parsing speed on a mid-range Android device.
2. **Reports** checked live before the app goes to the stores (store review requires reporting).
3. **CI** running on GitHub Actions.
4. **Publish** to npm (with provenance) and JSR after the app ships.

## Testing

- `npm test`: parsers against real saved pages (scrubbed), the client against a mock site, reliability (retries, timeouts, cancellation, CSRF, session expiry, write verification, cookie scoping), content rendering.
- `test/live.ts`, `test/live-coverage.ts`, `test/live-2fa.ts`, `test/live-2fa-email.ts`: opt-in checks against the real site, with credentials from environment variables.
- `scripts/refresh-fixtures.ts` re-saves fixtures after a site theme change, scrubbed and anonymised by `scripts/anonymise-fixtures.ts`. `scripts/survey-site.ts` maps routes and forms without submitting anything.
