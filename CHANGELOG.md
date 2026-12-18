# scubatalk-sdk

This package was published as `scubatalk-client` up to 0.7.0.

Versions before 0.5.0 were development milestones and weren't published.

## Unreleased

## 0.9.0 (2026-12-18)

### Minor Changes

- 66e2e52: `threads.newPosts(id, after)`: the posts added to a thread after a date (at most the newest three, with `more` when some were left out), for keeping an open thread up to date. Thread pages now carry `similar`, the "Similar threads" the site lists under a thread.

## 0.8.1 (2026-12-14)

### Patch Changes

- 185c855: README: the ScubaTalk app now installs the SDK from npm. First release published from GitHub Actions under the new name.

## 0.8.0 (2026-12-14)

### Minor Changes

- 650b128: Every exported type, field and method is documented. The client's namespaces have named types (`ThreadsApi`, `AccountApi`, …) so the API reference lists their methods, `resources.edit()` takes a named `ResourcePatch`, and `ErrorInit` is exported.

  Fixes found while documenting:
  - `members.follow/unfollow` and `members.ignore/unignore` read the profile first and send nothing when the member is already in that state. Before, a repeat call toggled twice (unfollow, then follow again), which could alert the member again. Profiles now report `following` and `ignoring`.
  - `account.changePassword` is no longer resent after an uncertain failure: once the change lands, the resend carries the old password. It throws with `outcome: 'unknown'` instead.
  - `messages.start` with an unknown recipient throws `VALIDATION`, not `NOT_FOUND`.
  - `Resource.canEdit` and `canPostUpdate` only count links to the resource's own routes, not links in its description (e.g. a document URL ending in `/edit`).
  - A member page without a canonical link gets `url` `/members/{id}/` instead of `''`.
  - Reply forms with an empty attachment hash report `attachmentHash` as absent, not `''`.
- The package is now `scubatalk-sdk` (it was `scubatalk-client`), and the repository is github.com/majani-plus/scubatalk-sdk. Update your import paths: `scubatalk-sdk` and `scubatalk-sdk/testing`. The API is unchanged.

## 0.7.0 (2026-12-14)

### Minor Changes

- e5c2f6c: Search results for threads report their reply count (`SearchResult.replies`), as the site shows it ("Replies: 5"). Post results leave it out.

## 0.6.2 (2026-12-14)

### Patch Changes

- 8659b11: `feeds.newPosts()` works for guests. The site doesn't redirect guests to a saved "what's new" result, so the SDK threw `Couldn't use "/whats-new/posts/" as a "what's new" URL`; it now pages `/whats-new/posts/` itself. Page 1 also no longer loads twice for members.

## 0.6.1 (2026-12-13)

### Patch Changes

- 1b54562: `account.uploadAvatar` and `account.setAvatarCrop` return real image URLs in `urls`. The site sends each size as a rendered `<a><img></a>` snippet, which was passed through as a broken URL; the SDK now takes the image's `src` (or its largest `srcset` entry) and leaves out sizes without an image.

## 0.6.0 (2026-12-13)

### Minor Changes

- a66fbb0: `alerts.setRead(id, read)` marks one alert read or unread explicitly (`unread=0|1`, as the site's own alert list sends). It's idempotent, so it's retried like a read. `toggleRead` still flips the current state.

## 0.5.1 (2026-12-13)

### Patch Changes

- ebbc33e: README: npm, CI and licence badges. First release published from GitHub Actions with npm provenance.

## 0.5.0 (2026-12-13)

First release on npm.

- `createMockSite` aborts a pending handler from the caller's signal, like real `fetch`. `reply.hang` could otherwise hang forever once the `Request` was garbage-collected (seen on Node 22).
- `account.ignored({ page })` pages through the ignore list.
- Chat polls report likes on existing messages (`ChatUpdate.likes`).
- Quotes in sent messages keep their BBCode brackets (only `"` is escaped), pinned by a test.
- **Poll threads:** `threads.create(forumId, { …, poll })` with question, answers, max choices (number or unlimited), change vote, view results without voting, public votes and close after N hours/days/weeks/months, as the new-thread form sends them. `newThreadForm()` reports `threadTypes` and `pollMaxResponses`.
- **Thread title and prefix:** `threads.edit(id, { title, prefixId })` through the site's edit form; threads report `canEditTitle` and `canEditTags`.
- **Conversations:** `messages.editForm` (current title, open invite, locked), `messages.invite`, `messages.edit` (title, open invite, locked), `messages.replyForm` and `messages.startForm` for attachments in replies and new conversations; conversations report `canInvite` and `canEdit`.
- **Search:** `search.query` takes `newerThan`, `olderThan`, `prefixIds`, `minReplies`, `childForums`, `order: 'replies'` and a content `type`; `search.form()` lists the prefixes, forums (with depth), orders and types. `parseSearchForm`.
- **Resources:** `resources.updates(id)` (`parseResourceUpdates`), `resources.updateForm(id)` (attachment hashes for the update and the version file), and `postUpdate` posts an update and/or a new version (file or external URL) with write verification. Resources report `canPostUpdate`.
- **Bookmarks:** `account.bookmarkLabels()`, `posts.bookmarkForm(postId)` (note, labels, all labels); bookmark rows get their `postId` from the row's edit link. `parseBookmarkLabels`, `parseBookmarkForm`.
- **Watching:** `forums.watch({ notify: 'none' })`; `forums.watched()` reports how each forum is watched (`watch: { notify, alerts, email }`), `threads.watched()` items report `watchEmail`.
- **Avatar and banner:** `account.setAvatarCrop(x, y)` and `account.setBannerPosition(y)` without uploading; `account.avatar()` reads the current crop and original image; members carry `banner` (`url`, `positionY`) when they have one.
- **Reaction counts:** `posts.reactions()` also returns `counts` (`{ reactionId, count }[]`) from the same page. `parseReactionCounts`.
- **Chat presence:** the room's user list is parsed again (names are spans in the live markup, so it always came back empty), with `activity` (active, idle), `lastActive` and `status`; `since()` sends the user list like the page and returns `users` when it changed, plus `joinedRooms`. `chat.join`, `chat.leave` (posts a public "has left the room" line) and `chat.setStatus`. `parseChatUsers`.
- `forms.save` no longer reports a ticked checkbox as unsaved (`"1"` was compared with `["1"]`).

- One-column tables (page layout, e.g. articles that wrap their whole text in one cell) parse as ordinary blocks, keeping headings and paragraphs, instead of a table with each row squashed into one line.
- Article threads: the first post (`message--article`) is parsed, as position 1 with its author; it used to be missing, so those threads appeared to start at post #2.
- `db.chat`: the site chat ("General chit-chat", Siropu Chat). `room()`, `since(lastId)` for polling (new messages, edits, removals, and the site's `active` hint), `send(html)` with write verification (refuses slash commands), `like`, `report` and `older(beforeId)`. Parsers `parseChatRoom`, `parseChatMessages`, `parseChatUpdate`. Guests get `AUTH_REQUIRED`.
- Resource pages report `iconUrl`, `reviewCount` (from the "Reviews (n)" tab) and `reviews`, the overview's "Latest reviews" (author, stars, date, version, plain-text message).
- `resolveLink` keeps the review id of review links: `/resources/{slug}.{id}/review/{reviewId}/` → `{ type: 'resource', id, reviewId }`.
- `account.privacy` reads and writes `showDobDate` and `showDobYear` (birthday on your profile).
- `account.preferences.get()` returns `choices` (styles, languages, time zones) alongside `styleId`, `languageId` and `timezone`.
- Link previews (`unfurl`) are recognised when XenForo renders them as a `<div>`, and their image comes from the preview's figure only, never the site favicon (which showed up as a large blurry image).
- `db.accountStatus` (`valid`, `awaiting-approval`, `awaiting-email`, `banned`, plus the site's notice sentences), updated from every page while logged in, with an `account-status` event. New accounts awaiting admin approval can read but not post or search.
- `members.about(id)` and `parseMemberAbout`: profile fields from a member's About tab (dive classification, years certified, …), without contact links. Fixture scrubs personal values.
- `asFile` passes expo-file-system `File`s through unchanged on React Native.
- Lint clean again (Biome rules on assignments in expressions and a NUL-delimited regex).

## 0.4.0

### Accounts, polls and the last live checks

- **Two-step management:** `db.account.twoStep` covers status, authenticator-app setup and enable (returning the secret, an `otpauth://` URL and the backup codes), email setup and enable, disable, and backup codes, including the site's password confirmation. Verified live end to end.
- **Wrong two-step codes:** now raise `TWO_STEP_FAILED`.
- **Sign-up and password reset in a web view:** `auth.registerUrl`, `auth.lostPasswordUrl`, `auth.isWebAuthDone(url)` and `auth.adoptSession(cookies?)`.
- **Polls:** `thread.poll` (question, responses, single or multiple choice, whether you can vote, results), `threads.pollResults` and `threads.vote`.
- **Two-step login details:** `login()` reports `current`, the method the two-step screen opened with, and `auth.requestTwoStepCode(provider)` switches it (an email method sends a new code). Email two-step was verified live.
- **Account and media:** `account.removeBanner`, `account.confirmationStatus`, `account.resendConfirmation`; `changeEmail` now reports whether confirmation is required; `media.edit` and `media.delete`.
- **Resources:** `resources.download(id)` registers a download and returns its target without following off-site links (the site only allows reviews after a download); resource pages now report `rating` and `ratingCount`. `request()` gains `reportRedirects` and `skipBody`.

### Native post rendering

Native post rendering:

- `parseContent(html)` turns rendered post HTML into a typed tree: paragraphs, headings, quotes with author and post id, spoilers, code, lists, images, embeds, link previews, tables, mentions, emoji, and text marks.
- `resolveLink` gives every link an in-app target.
- `toPlainText` produces text for notifications and previews.
- `markdownToHtml` lets users write posts in Markdown. Code-fence names are mapped to the site's highlighters, and the round trip was checked live through the site's preview.
- `sanitizeHtml` cleans HTML for apps that use a WebView.

## 0.3.0

### Site coverage

Covers the rest of the site:

- **Account settings:** profile with the dive profile fields, preferences with per-type alert and push settings, privacy, signature, avatar, banner, password and email.
- **Lists:** following, followers, ignored, bookmarks, and who reacted to a post.
- **Members and posts:** member search (autocomplete), ignore and unignore, reports, question-thread votes and solutions, reaction types, and thread tags.
- **Browsing:** forum filters and sorting, plus unread, latest-activity, new-media and new-resources feeds.
- **Direct messages:** star, read/unread and leave.
- **Media gallery:** browse, upload, comment and react.
- **Resources:** browse, edit, preview, post updates, review and watch.
- **Push:** Web Push registration.
- **Forms:** a generic `db.forms.load/save` that reads a form, changes only what you pass, submits it and checks the result.

## 0.2.0

### Foundations

Foundations release. The package is renamed `scubatalk-client` with a namespaced API (`db.threads.get`, `db.posts.react`, …). Every failure is a typed `ScubaTalkError` with a readable message. Reads are retried with backoff, every call has deadlines and cancellation, expired security tokens and sessions are recovered, and uncertain writes are verified before resending (configurable per call). It also adds events, a logger hook, middleware, `extend()` for add-on namespaces, parser overrides, strict parse mode, a cookie jar scoped to the site, session stores, and the `scubatalk-client/testing` mock site.

## 0.1.0

- First version: login (with two-step support), forums, threads, posts, replies, edits, reactions, bookmarks, watching, search, members, alerts and direct messages.
