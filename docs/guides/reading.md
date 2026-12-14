---
title: Reading
description: Forums, threads, posts, post content, search, feeds, members, media and resources.
sidebar:
  order: 3
---

Everything on this page is a read. Most of it works for guests; some pages (resources, member "About" tabs, watched lists) need a login. Reads are retried automatically on network errors, timeouts and server errors.

Methods that take an id accept a number, a numeric string, or a site URL such as `/threads/some-title.123/`. Only the number is kept. The `posts.*` methods take numbers only.

:::note
Fetch what the user is looking at. Don't loop over many pages to build an archive: bulk scraping is out of scope, and the client spaces requests at least 300 ms apart on purpose.
:::

## Forums

```ts
const categories = await db.forums.list();
// [{ id, title, url, description?, forums: ForumNode[] }]

for (const f of categories[0].forums) {
  console.log(f.title, f.threads, f.messages, f.unread ? '(unread)' : '');
}
```

A `ForumNode` has `id`, `type`, `title`, `url`, `description?`, `threads?`, `messages?`, `unread`, `lastPost?` and `subforums`.

`forums.get` loads one forum with a page of threads. Filters match the site's "Filters" menu:

```ts
const forum = await db.forums.get(265, {
  page: 2,
  prefixId: 12,
  threadType: 'question', // 'discussion' | 'question' | 'poll' | 'article' | 'suggestion'
  lastDays: 30, // 7 | 14 | 30 | 60 | 90 | 182 | 365
  order: 'reply_count', // 'last_post_date' | 'post_date' | 'title' | 'reply_count' | 'view_count' | 'first_post_reaction_score'
  direction: 'desc',
});

forum.items; // ThreadSummary[]: id, title, url, prefix?, author?, startDate?, replies?, views?, lastPost?, sticky, locked, unread
forum.subforums;
forum.canPostThread;
```

Logged-in members can list the forums they watch, and mark a forum read:

```ts
const watched = await db.forums.watched();
watched[0].watch; // { notify: 'thread' | 'message' | 'none', alerts, email }

await db.forums.markRead(265);
```

Watching and unwatching are writes; see [Writing safely](./writing.md#watching).

## Threads

```ts
const thread = await db.threads.get(672070, { page: 3 });

thread.title;
thread.items; // Post[]
thread.page;
thread.totalPages;
thread.canReply;
thread.tags;
thread.poll; // when the thread has a poll
```

ScubaBoard repeats the first post (position 1) at the top of every page, so page 3 starts with post #1 followed by that page's posts.

Two shortcuts open a thread where the reader wants to be. Both return the right page, with `focusPostId` set to the post to scroll to when the site's redirect names it:

```ts
const t = await db.threads.unread(672070); // first unread post
const last = await db.threads.latest(672070); // last post
scrollToPost(t.focusPostId ?? t.items.at(-1)?.id);
```

`focusPostId` comes from the final URL. In platform mode the runtime follows the redirect and may drop the `#post-…` part, so keep a fallback.

Question threads can be sorted by votes with `{ order: 'vote_score' }`; the default is by date.

The logged-in member's watched threads:

```ts
const { items } = await db.threads.watched({ page: 1 });
items[0].watchEmail; // also gets emails for this thread
```

### Polls

`thread.poll` has `question`, `responses` (`{ id, text }[]`), `multiple`, `canVote`, and `results` when the page already shows them. Load the current results with:

```ts
const results = await db.threads.pollResults(672070);
// [{ text, votes, percentage, voted }]
```

Voting is a write: `db.threads.vote(id, responseIds)`.

## Posts

`posts.get` resolves a post id to its thread page, with `focusPostId` set to that post:

```ts
const page = await db.posts.get(8124709);
const post = page.items.find((p) => p.id === page.focusPostId);
```

A `Post` has:

| Field                                          | Meaning                                                                                                    |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `id`, `position`                               | Post id and its `#n` position in the thread                                                                |
| `author`                                       | `id`, `name`, `url`, `avatarUrl?`, `title?`, `extras` (profile extras such as location or number of dives) |
| `date`, `lastEdit?`                            | Unix timestamps in seconds                                                                                 |
| `html`                                         | Rendered body HTML. Turn it into blocks with `parseContent`.                                               |
| `reactions`, `reactionsText?`, `myReactionId?` | Reactions on the post, and the one you gave                                                                |
| `attachments`                                  | `{ id, name, url, thumbnailUrl? }[]`                                                                       |
| `unread`, `bookmarked`                         | Flags for the logged-in member                                                                             |
| `canEdit`, `canDelete`                         | What the site lets you do                                                                                  |
| `votes?`, `isSolution`, `canMarkSolution`      | Question threads                                                                                           |

## Post content

`post.html` is the site's rendered HTML. `parseContent` turns it into a tree you can render with your own components, no WebView needed. It works on DM messages, media comments, signatures and resource descriptions too.

```ts
import { parseContent, resolveLink, toPlainText } from 'scubatalk-client';

const blocks = parseContent(post.html);
const preview = toPlainText(blocks).slice(0, 140);
```

**Blocks** stack vertically:

| Block       | Fields                                                                   |
| ----------- | ------------------------------------------------------------------------ |
| `paragraph` | `children: Inline[]`, `align?`, `indent?`                                |
| `heading`   | `level: 2 \| 3 \| 4`, `children`                                         |
| `quote`     | `author?`, `userId?`, `postId?`, `children: Block[]`                     |
| `spoiler`   | `title?`, `children: Block[]`                                            |
| `code`      | `language?`, `code`                                                      |
| `list`      | `ordered`, `items: Block[][]`                                            |
| `image`     | `src`, `alt?`, `attachmentId?`, `width?`, `height?`                      |
| `embed`     | `provider` (for example `youtube`), `url`, `id?`, `thumbnailUrl?`        |
| `unfurl`    | Link preview card: `url`, `title?`, `description?`, `imageUrl?`, `site?` |
| `table`     | `rows: { header, cells: Inline[][] }[]`                                  |
| `rule`      | Horizontal line                                                          |
| `html`      | Anything unrecognized, sanitized, so nothing is lost                     |

**Inlines** flow inside a block:

| Inline    | Fields                                                              |
| --------- | ------------------------------------------------------------------- |
| `text`    | `text`, `marks?`                                                    |
| `break`   | Line break                                                          |
| `mention` | `userId`, `username`                                                |
| `emoji`   | `alt`, `src?`, `shortname?`                                         |
| `image`   | `src`, `alt?`, `attachmentId?`, `width?`, `height?`, `inline: true` |

Marks are `bold`, `italic`, `underline`, `strike`, `code`, `color` (with `value`) and `link` (with `href` and `target`).

### Links

Every link mark carries a `target` from `resolveLink(href)`, so you can open site links in your own screens:

```ts
const target = resolveLink('https://scubaboard.com/community/threads/some-title.672070/post-8124709');
// { type: 'thread', id: 672070, postId: 8124709 }

switch (target.type) {
  case 'thread': return openThread(target.id, target.postId);
  case 'member': return openProfile(target.id);
  case 'external': return Linking.openURL(target.url);
  case 'unsupported': return; // not http(s) or malformed: don't open it
}
```

Targets: `thread` (`id`, `postId?`, `page?`), `post`, `forum`, `member`, `media`, `album`, `resource` (`id`, `reviewId?`), `attachment`, `conversation`, `site` (another page on ScubaBoard), `external` and `unsupported`.

### Other helpers

- `toPlainText(blocks)` gives text for notifications, previews and screen readers. Quotes are prefixed with `>`; pass `{ quotes: false }` to drop them.
- `sanitizeHtml(html)` is an allow-list cleaner, for when you do render HTML in a WebView.

## Search

```ts
const results = await db.search.query('nitrox', { order: 'date' });

results.items; // [{ title, url, kind, threadId?, postId?, snippet, author?, date?, forum?, replies? }] (replies: threads only)
results.totalPages;

const page2 = await db.search.page(results.url, 2);
```

`search.query` options:

| Option                   | Meaning                                                            |
| ------------------------ | ------------------------------------------------------------------ |
| `users`                  | Usernames                                                          |
| `titleOnly`              | Search titles only                                                 |
| `order`                  | `'relevance'`, `'date'` or `'replies'`                             |
| `threadId`               | Search inside one thread                                           |
| `forumIds`               | Search these forums                                                |
| `childForums`            | Include their sub-forums (default `true`)                          |
| `newerThan`, `olderThan` | A `Date` or `"YYYY-MM-DD"`                                         |
| `minReplies`             | Threads with at least this many replies                            |
| `prefixIds`              | Threads with one of these prefixes                                 |
| `type`                   | One content type, such as `"post"`, `"resource"` or `"xfmg_media"` |

`search.form()` lists what the site offers for those filters: `prefixes`, `forums` (with `depth`), `orders` and `types`. Use it to build a filter screen.

A member's recent content:

```ts
const recent = await db.search.byMember(12345);
const theirThreads = await db.search.byMember(12345, { threadsOnly: true });
```

New accounts that are awaiting approval can't search; the site refuses.

## Feeds

```ts
const latest = await db.feeds.newPosts();
for (const t of latest.items.slice(0, 5)) console.log(`- ${t.title} (${t.replies} replies)`);

// Page through the same snapshot by passing the returned url back
const more = await db.feeds.newPosts({ url: latest.url, page: 2 });
```

| Method                                | Returns                                                        |
| ------------------------------------- | -------------------------------------------------------------- |
| `feeds.newPosts({ page?, url? })`     | Threads with new posts, plus `url`                             |
| `feeds.unreadPosts({ page?, url? })`  | Threads with unread posts (logged in), plus `url`              |
| `feeds.latestActivity({ page? })`     | `ActivityItem[]`: `user?`, `text`, `url?`, `snippet?`, `date?` |
| `feeds.newMedia({ page?, url? })`     | New gallery items, plus `url`                                  |
| `feeds.newResources({ page?, url? })` | New resources, plus `url`                                      |

"What's new" results are a snapshot on the site. Pass `url` back to keep paging through the same one. Guests get no snapshot: their `url` is `/whats-new/posts/` itself, and paging it works the same way.

## Members

```ts
const member = await db.members.get(12345);
// { id, name, url, avatarUrl?, title?, location?, joined?, lastSeen?, messages?, reactionScore?, canMessage }

const { fields } = await db.members.about(12345); // profile fields from the About tab; needs a login
const matches = await db.members.find('crof'); // username autocomplete, 2+ characters

const followers = await db.members.followers(12345, { page: 1 });
const following = await db.members.following(12345);
```

`find` is meant for @mention and DM-recipient pickers. It returns `UserRef[]`, and an empty list for fewer than 2 characters.

## Reactions

```ts
const types = await db.reactions.list(); // [{ id, title, imageUrl? }], cached in db.reactionTypes

const who = await db.posts.reactions(8124709);
who.items; // [{ user, reaction, date? }]
who.counts; // [{ reactionId, count }]
```

`db.reactionTypes` also fills in by itself when you load a thread page.

## Media gallery

```ts
const recent = await db.media.list({ page: 1 });
const inCategory = await db.media.category(3);
const albums = await db.media.albums();
const album = await db.media.album(42);
const byMember = await db.media.byMember(12345);

const item = await db.media.get(98765);
item.imageUrl; // full size, for images
item.embedHtml; // for embeds such as YouTube
item.comments; // [{ id, author, date, html }]
```

List items are `MediaSummary`: `id`, `title`, `url`, `type` (`'image' | 'video' | 'audio' | 'embed' | 'album' | 'other'`), `thumbnailUrl?`, `author?`, `date?`.

## Resources

```ts
const resources = await db.resources.list();
const inCategory = await db.resources.category(5);
const byAuthor = await db.resources.byAuthor(12345);

const r = await db.resources.get(321); // needs a login on ScubaBoard
r.version;
r.descriptionHtml;
r.rating;
r.reviews; // latest reviews from the overview page

const updates = await db.resources.updates(321); // announcements, newest first
```

`resources.download(id)` returns `{ url, external }`: the file URL, or the external site to open in a browser. It isn't a pure read: it registers a download with the site, which the site requires before a member can review the resource. The client never follows the link off-site itself.

## Parsing HTML yourself

Every parser is exported, for HTML you fetched or cached yourself. They're pure functions from HTML to the same types the client returns:

```ts
import { parseForumList, parseSearchResults, parseThread } from 'scubatalk-client';

const thread = parseThread(cachedHtml);
const results = parseSearchResults(html, pageUrl);
```

Others include `parseForum`, `parsePosts`, `parseConversation`, `parseConversationList`, `parseAlerts`, `parseMember`, `parseMediaList`, `parseMediaItem`, `parseResource` and `parseResourceList`.

If the site changes its markup before an SDK release, swap a parser on the client:

```ts
const db = new ScubaTalk({ parsers: { thread: myParseThread } });
```

When a page is missing parts the client expects, it emits a `parse-issue` event. With `strict: true`, it throws `PARSE` instead.
