# ScubaTalk SDK

**A TypeScript SDK for ScubaBoard** (package `scubatalk-client`). Log in, browse forums, read threads, post, react, upload media, search, and handle alerts and direct messages. It has typed errors, automatic retries, safe writes, and runs on React Native, Node, Bun and Deno.

[![CI](https://github.com/majani-plus/scubatalk-client/actions/workflows/ci.yml/badge.svg)](https://github.com/majani-plus/scubatalk-client/actions/workflows/ci.yml)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

> **Unofficial.** ScubaTalk isn't affiliated with or endorsed by ScubaBoard. Posts and usernames belong to ScubaBoard and its members. The SDK is part of ScubaTalk, an open-source (MIT) community project published by Majani Plus, with no ads, no tracking and no product promotion. Use it the way a person uses the site, and follow ScubaBoard's rules ([being a good citizen](#being-a-good-citizen)). It comes with no warranty, and you're responsible for how you use it: read the [disclaimer](DISCLAIMER.md).

**Guides:** [getting started](docs/guides/getting-started.md), [authentication](docs/guides/authentication.md), [reading](docs/guides/reading.md), [writing safely](docs/guides/writing.md), [conversations](docs/guides/conversations.md), [alerts and push](docs/guides/alerts-and-push.md), [chat](docs/guides/chat.md), [account and settings](docs/guides/account.md), [errors and retries](docs/guides/errors.md), [testing with the mock site](docs/guides/testing.md), [being a good citizen](docs/guides/good-citizen.md). They will also be published at [scubatalk.app/sdk](https://scubatalk.app/sdk).

## Why

ScubaBoard runs XenForo 2.3. Its REST API needs an admin-issued key, so community apps can't use it. ScubaTalk talks to the site the way your browser does:

- **Pages:** HTML pages, turned into typed objects by tested parsers.
- **Actions:** XenForo's JSON mode for login, posting, reactions, uploads, search and alerts.

## Install

The package will be published to npm as `scubatalk-client` (see [Status](#status)). Until then, install it from git:

- **React Native (Metro):** add the repo as a git submodule or a git dependency. Metro resolves the package's `react-native` export to the TypeScript source in `src/`, so no build step is needed. This is how the ScubaTalk app uses it.
- **Node, Bun, Deno and bundlers:** these load the compiled `dist/`, which isn't in git. Clone and build it, then install the folder:

```sh
git clone https://github.com/majani-plus/scubatalk-client
cd scubatalk-client && npm install && npm run build
cd ../your-app && npm install ../scubatalk-client
```

Requires Node 20 or newer at runtime (Node 22.18 or newer to develop the SDK itself).

## Quick start

```ts
import { ScubaTalk, isScubaTalkError } from 'scubatalk-client';

const db = new ScubaTalk();

const login = await db.auth.login('username', 'password');
if (login.status === 'two-step') await db.auth.loginTwoStep(code, login.providers[0]);

const categories = await db.forums.list();
const forum = await db.forums.get(265, { page: 2 });
const thread = await db.threads.get(672070);
const { postId } = await db.threads.reply(672070, '<p>Great answer, thanks!</p>');
await db.posts.react(postId!, 1); // 1 = Like; same call again removes it

const results = await db.search.query('nitrox', { order: 'date' });
const page2 = await db.search.page(results.url, 2);

db.on('visitor', (v) => setBadge(v.alertsUnviewed + v.conversationsUnread));
```

## Errors

Every failure is a `ScubaTalkError` with a `code` and a readable message:

```ts
try {
  await db.threads.reply(672070, '<p>Thanks!</p>');
} catch (e) {
  if (isScubaTalkError(e, 'RATE_LIMITED')) showToast(`Try again in ${e.retryAfter}s`);
  else if (isScubaTalkError(e, ['AUTH_REQUIRED', 'SESSION_EXPIRED']))
    goToLogin(); // one code or a list
  else if (isScubaTalkError(e)) showToast(e.message);
  // "Couldn't post reply to thread 672070: you must wait at least 28 seconds before performing this action (flood control). Retry after 28s."
}
```

Codes, fields and recommended UI are in **[docs/errors.md](docs/errors.md)**. The library doesn't enforce site rules. The site enforces them, and its wording is in `e.details`.

The `error` event fires for failures of requests to the site. Errors a method throws about its own arguments or state (an invalid id, a missing password) are thrown without it.

## Networking

| Behavior                                                                                                                                                                            | Default                             | Option                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------ |
| Retries reads and idempotent writes on network errors, timeouts, 5xx, maintenance and flood control, with exponential backoff; other writes only after flood control or maintenance | 3 attempts, 0.5 s → 8 s with jitter | `retry`                                    |
| Honors `Retry-After` and flood-control waits                                                                                                                                        | up to 30 s                          | `retry.maxRetryAfter`                      |
| Whole-call deadline, retries included                                                                                                                                               | 30 s                                | `timeout` (per call too)                   |
| Per-attempt deadline                                                                                                                                                                | 15 s                                | `attemptTimeout`                           |
| Cancellation                                                                                                                                                                        | —                                   | `{ signal }` on every method               |
| Request spacing and concurrency                                                                                                                                                     | 300 ms, 2 parallel                  | `minIntervalMs` (min 100), `maxConcurrent` |
| Priority (user actions before background polling)                                                                                                                                   | `high`                              | `{ priority: 'low' }`                      |
| Expired security token: refreshed and resent once                                                                                                                                   | always                              | —                                          |
| Expired session: your hook can log in again, then the call replays                                                                                                                  | —                                   | `onSessionExpired`                         |
| Cookies only ever sent to scubaboard.com                                                                                                                                            | always                              | —                                          |

### Safe writes

A reply that times out may still have been saved. Instead of resending blindly and double-posting, the library checks the thread first:

- if the post is there, the call succeeds;
- if it isn't, it resends once;
- if it can't tell, it throws with `outcome: 'unknown'`.

This check covers `threads.reply`, `threads.create`, `messages.reply`, `messages.start`, `media.comment`, `resources.postUpdate` and chat `send`, `join` and `leave`. Other non-idempotent writes (reactions, votes, toggles, DM invites, attachment and media uploads, `chat.like`, reports, `alerts.toggleRead`) aren't verified: an uncertain failure throws `outcome: 'unknown'` straight away. Idempotent writes (settings saves, avatar and banner uploads, password and email changes, push, `alerts.markAllRead`, chat `setStatus`) are retried like reads. See [docs/errors.md](docs/errors.md#writes-and-outcome).

```ts
new ScubaTalk({ verifyWrites: false }); // off everywhere
await db.threads.reply(id, html, { verify: false }); // off for one call
await db.threads.reply(id, html, { verify: { resend: false } }); // check, never resend
```

## Sessions

```ts
const db = new ScubaTalk({
  session: {
    load: async () => JSON.parse((await secrets.get('sb')) ?? 'null') ?? undefined,
    save: (cookies) => secrets.set('sb', JSON.stringify(cookies)),
    clear: () => secrets.delete('sb'),
  },
  onSessionExpired: async (db) => (await promptLogin(db)) === 'ok',
});
```

`secrets` stands for your platform's secure storage. `xf_user` is a one-year login token: keep it in the keychain or keystore, never in plain storage or logs.

The session store and `db.cookies` are only used in `cookieMode: 'jar'`, the default wherever the runtime exposes `Set-Cookie` headers (Node, Bun, Deno).

**React Native:** `fetch` keeps cookies and follows redirects itself there. The client detects this and uses `cookieMode: 'platform'`: the runtime's own cookie store keeps the login, and the `session` store is never called. See [authentication](docs/guides/authentication.md).

**Web apps:** browsers can't call scubaboard.com from another origin, because the site sends no CORS headers. Run a proxy and set `baseUrl`.

## API

| Namespace          | Methods                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `db.auth`          | `login`, `loginTwoStep`, `requestTwoStepCode`, `logout`, `me`, `refreshVisitor`, `registerUrl` / `lostPasswordUrl` / `isWebAuthDone` / `adoptSession` (sign-up and reset in a web view, see [docs/web-auth.md](docs/web-auth.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `db.forums`        | `list`, `get` (filters: prefix, type, last N days, order, direction), `watched` (with how each is watched), `watch` (new threads or none; alerts, emails), `unwatch`, `markRead`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `db.threads`       | `get` (by date or `vote_score`), `unread`, `latest`, `create` (optionally with a poll), `edit` (title, prefix), `reply`, `preview`, `saveDraft`, `clearDraft`, `replyForm`, `newThreadForm` (thread types, poll limit), `pollResults`, `vote`, `setTags`, `watch` (with or without emails), `unwatch`, `watched` (with email flag)                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `db.posts`         | `get`, `quote`, `editForm`, `edit`, `delete`, `react`, `reactions` (who reacted, and counts per reaction), `vote`, `toggleSolution`, `bookmark` (note, labels), `bookmarkForm`, `unbookmark`, `report`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `db.reactions`     | `list` (reaction types with names and images; also cached in `db.reactionTypes`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `db.search`        | `query` (keywords, users, title only, thread, forums and sub-forums, newer / older than, prefixes, minimum replies, order, content type), `form` (prefixes, forums, orders, types), `page`, `byMember`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `db.feeds`         | `newPosts`, `unreadPosts`, `latestActivity`, `newMedia`, `newResources`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `db.accountStatus` | the logged-in account's standing from the site notices (`awaiting-approval`, …); `account-status` event                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `db.members`       | `get`, `about` (profile fields), `find` (autocomplete), `followers`, `following`, `follow`, `unfollow`, `ignore`, `unignore`, `report`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `db.alerts`        | `list`, `popup`, `markAllRead`, `toggleRead`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `db.messages`      | `list` (starred / unread filters), `get` (`canInvite`, `canEdit`), `reply`, `start` (open invite, locked), `replyForm` / `startForm` (attachments), `invite`, `edit` (title, open invite, locked), `toggleStar`, `toggleRead`, `leave`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `db.media`         | `list`, `category`, `albums`, `album`, `byMember`, `get`, `upload`, `edit`, `delete`, `comment`, `react`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `db.resources`     | `list`, `category`, `byAuthor`, `get` (`canEdit`, `canPostUpdate`), `edit`, `preview`, `download`, `updates`, `updateForm`, `postUpdate` (update and/or new version, verified), `review`, `watch`, `unwatch`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `db.attachments`   | `upload`, `delete`, `inlineHtml`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `db.account`       | `twoStep.status/confirmPassword/setupTotp/enableTotp/setupEmail/enableEmail/disable/backupCodes` (when the site wants the password confirmed and none was passed, these throw `AUTH_REQUIRED`), `profile.get/update` (incl. dive profile fields), `preferences.get/update` (incl. per-type alert and push settings, time zone, language and style choices), `privacy.get/update` (incl. birthday display), `signature.get/set`, `uploadAvatar` (with crop), `avatar`, `setAvatarCrop`, `uploadBanner` (with position), `setBannerPosition`, `removeBanner` (there's no avatar removal), `changePassword`, `changeEmail` (logging in by email uses the new address at once; usernames keep working), `confirmationStatus`, `resendConfirmation`, `following`, `ignored`, `bookmarks` (by label), `bookmarkLabels` |
| `db.push`          | `subscribe`, `unsubscribe` (Web Push; see [docs/push.md](docs/push.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `db.chat`          | `room` (latest messages, the user list with activity, `canPost`), `since(lastId)` (the poll: new messages, edits, removals, user list changes), `send(html)`, `like`, `report`, `older(beforeId)`, `join`, `leave` (posts a public "has left" line), `setStatus` (members only; see [site map](docs/site-map.md#site-chat-siropu-chat-2026-12-13))                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `db.forms`         | `load`, `save`: any XenForo form, read → change → submit → check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| State              | `db.loggedIn`, `db.user`, `db.visitor`, `db.cookies`, `db.reactionTypes`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Events             | `db.on('request' \| 'response' \| 'retry' \| 'error' \| 'session' \| 'visitor' \| 'account-status' \| 'verify' \| 'parse-issue', fn)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Low level          | `db.request(spec)`, `db.page(path)`, `db.ajax(path, opts)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

Settings saves read the form, change only the fields you pass, submit what a browser would, then reload and check that your changes stuck. Paragraph spacing in rich-text fields is preserved.

All parsers (`parseThread`, `parseForumList`, …) are exported for HTML you fetched or cached yourself.

### Posting with images

```ts
const form = await db.threads.replyForm(672070);
const img = await db.attachments.upload(form, photoBlob, 'reef.jpg');
await db.threads.reply(672070, `<p>From last week:</p>${db.attachments.inlineHtml(img)}`, { attachmentHash: form.attachmentHash });
```

Messages are editor HTML (`<p>`, `<b>`, `<i>`, lists, links, `<blockquote>` from `posts.quote()`). BBCode like `[SPOILER]` and `[CODE]` also works.

## Rendering posts natively

```ts
import { parseContent, markdownToHtml, resolveLink } from 'scubatalk-client';

const blocks = parseContent(post.html); // paragraphs, headings, quotes (with author + post id), spoilers, code,
// lists, images, YouTube embeds, tables, mentions, emoji, marks, links
await db.threads.reply(id, markdownToHtml('Thanks **@buddy**!\n\n> quoted'));
```

Links carry in-app targets (`{ type: 'thread', id, postId }`, `{ type: 'member', id }`…, and `{ type: 'unsupported', url }` for anything that isn't http(s), which you shouldn't open). A React Native example is in **[docs/rendering.md](docs/rendering.md)**.

## Extending

Every method is built on `db.request()`, which is public. You can add endpoints, or ship them as a package:

```ts
import { defineExtension } from 'scubatalk-client';

export const media = defineExtension((db) => ({
  media: {
    albums: (opts?: { signal?: AbortSignal }) =>
      db.request({ operation: 'media.albums', path: '/media/albums/', parse: (r) => parseAlbums(r.text), ...opts }),
  },
}));

const client = new ScubaTalk().extend(media);
await client.media.albums(); // typed, retried, throttled, errors classified
```

Other extension points:

| Need                          | Use                                                                       |
| ----------------------------- | ------------------------------------------------------------------------- |
| Logging, metrics              | `db.on(...)`, or `logger`. In Node, `DEBUG=scubatalk`                     |
| Caching, mocking, tracing     | middleware: `use: [async (ctx, next) => next(ctx)]`                       |
| Record responses as fixtures  | `recordMiddleware(fn)` from `scubatalk-client` (URLs and bodies redacted) |
| Site changed before a release | `parsers: { thread: myParseThread }`                                      |
| Custom fetch (proxy, pinning) | `fetch`                                                                   |

## Testing your app

```ts
import { ScubaTalk } from 'scubatalk-client';
import { createMockSite, reply, page } from 'scubatalk-client/testing';

const site = createMockSite([
  // Every POST fetches a security token first; serve one from a page.
  ['GET', '/misc/style', () => reply.html(page({ loggedIn: true }))],
  ['GET', '/threads/1/', () => reply.html(page({ loggedIn: true, title: 'Hi' }))],
  ['POST', '/threads/1/add-reply', () => reply.floodControl(28)],
]);
// The client really waits for flood control (up to 30 s) before retrying. In tests, turn retries off
// or skip the sleeping with `timing: { sleep: async () => {} }`.
const db = new ScubaTalk({ fetch: site.fetch, minIntervalMs: 100, retry: { attempts: 1 } });
await db.threads.reply(1, '<p>Hi</p>'); // throws RATE_LIMITED with retryAfter 28
```

Ready-made failures include `floodControl`, `csrfError`, `loginRequired`, `noPermission`, `notFound`, `challenge`, `serverError`, `networkError` and `hang`.

## Status

Version 0.4.0, not yet on npm: it will be published to npm (and JSR) once the ScubaTalk app ships. Until then, install it from git ([Install](#install)); the app uses it as a git submodule. The API may still change before 1.0. See [docs/SPEC.md](docs/SPEC.md) for the design and what's left.

**Verified live against scubaboard.com** (with a real account, `test/live*.ts`):

| Area                | Verified                                                                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts            | login, wrong password, logout, session restore; two-step with both an authenticator app and email codes (setup, login, wrong code, turning it off); password change; email change and back, with the confirmation state                                                   |
| Reading             | forums (filters, sorting), threads (pages, unread jump, permalinks, votes order), polls, search (keywords, in-thread, in-forum, by member), feeds (new, unread, latest activity, new media, new resources), members, followers and following, who reacted, reaction types |
| Writing             | reply, edit, preview, drafts, new thread, inline images and attachments, react, bookmark with labels, watch, follow, ignore, thread tags, poll vote, question votes and solutions, DMs (start, reply, star, read state, leave)                                            |
| Account settings    | profile with dive fields, preferences with per-type alert and push settings, privacy, signature, avatar, banner (upload and remove), two-step, push subscribe and unsubscribe, mark all alerts read, mark a forum read                                                    |
| Media and resources | gallery browse, upload, delete, comment, react; resources browse, edit (with preview dry run), post update, download, review                                                                                                                                              |
| Errors              | invalid credentials, two-step failure, edit window passed, reacting to your own post, not found, login required, validation with per-field messages                                                                                                                       |

**Not verified live:** reports. They're built from the site's own form, and need a live check before the app goes to the stores.

Chat: reading and the poll (`room`, `since`, the user list) are checked live; `send`, `like`, `report`, `older`, `join`, `leave` and `setStatus` are built from the add-on's script and tested on the mock site only.

Built from the site's forms and tested on the mock site only (they're public or the test account can't use them): poll threads, `threads.edit`, `messages.invite/edit/replyForm/startForm`, `resources.updateForm/postUpdate` with versions, `setAvatarCrop`, `setBannerPosition`. Checked live: search filters and `search.form`, reaction counts, `resources.updates`, bookmark notes and labels, watch modes.

**Not available to regular members on ScubaBoard:** deleting posts, editing after 24 hours, adding a poll to an existing thread (polls come with the new thread), profile wall posts, DM invites.

**Out of scope:** moderator tools, trader feedback.

**CI:** the GitHub Actions workflows (`.github/workflows/`) haven't run on GitHub yet. Everything they check passes locally: lint, type check, the offline tests, package checks, and loading the built package on Node 20, Node 26 and Bun.

## Being a good citizen

- Requests are spaced at least 300 ms apart by default, and never less than 100 ms.
- No bulk scraping, crawling or archiving helpers, and none will be accepted.
- No working around captchas, bans, Cloudflare challenges or rate limits.

## Related projects

| Repo                                                                        | What it is                                                                                                        |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| [scubatalk-app](https://github.com/majani-plus/scubatalk-app)               | The ScubaTalk iOS and Android app (Expo). Its first user; it includes this SDK as a git submodule.                |
| [scubatalk-push-relay](https://github.com/majani-plus/scubatalk-push-relay) | A Cloudflare Worker that forwards ScubaBoard's encrypted Web Push to APNs and FCM ([docs/push.md](docs/push.md)). |
| [scubatalk-web](https://github.com/majani-plus/scubatalk-web)               | The website, [scubatalk.app](https://scubatalk.app), where these guides will also be published.                   |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). Report security issues privately, not in public issues: see [SECURITY.md](SECURITY.md) (GitHub's private vulnerability reporting, or hello@scubatalk.app).

```sh
npm install
npm test                                     # offline
npm run lint && npm run typecheck
SB_LOGIN=… SB_PASSWORD=… npm run test:live   # opt-in; add -- --writes for reversible actions
```

## License

[MIT](LICENSE) © Majani Plus LLC and contributors. Posts and usernames returned by the SDK belong to ScubaBoard and its members. See the [disclaimer and responsible use](DISCLAIMER.md): provided as is, with no warranty or liability, and you're responsible for how you use it.
