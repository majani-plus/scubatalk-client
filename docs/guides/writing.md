---
title: Writing safely
description: Replies, new threads, attachments, edits, reactions and bookmarks, and how the SDK avoids double posts.
sidebar:
  order: 4
---

Writes act as the logged-in member, in public. A reply shows up in the thread, a reaction notifies the author, a new thread lands in a forum. The SDK makes writes safe to retry, but it can't make them polite: that part is up to your app.

:::caution[Act only on the user's intent]
Post, react, vote, follow or send a message only when the user asked for it. Don't automate public actions, don't post on a timer, and don't repeat a write the user didn't repeat. Use [previews](#previews) to show what a message will look like without posting it. See [Being a good citizen](./good-citizen.md).
:::

## Replying

```ts
const { postId, posts } = await db.threads.reply(672070, '<p>Great answer, thanks!</p>');
```

`reply` returns the new post's id when the site reports it (`postId` is optional), and the parsed posts from the reply. Pass options as the third argument:

```ts
await db.threads.reply(672070, html, {
  attachmentHash: form.attachmentHash, // after uploading files, see below
  verify: { resend: false }, // see "Write verification"
  signal,
});
```

Check `thread.canReply` before showing a reply box. If the thread is locked or the member can't post, the site refuses and the call throws `FORBIDDEN` with the site's wording in `e.details`.

### Quoting

`posts.quote` returns attributed quote HTML that links back to the post. Put it in front of the user's text:

```ts
const quote = await db.posts.quote(8124709);
await db.threads.reply(672070, `${quote}<p>Agreed.</p>`);
```

## Message input

Messages are **editor HTML**, the same markup ScubaBoard's editor sends: `<p>`, `<b>`, `<i>`, lists, links, `<blockquote>` from `posts.quote()`. BBCode such as `[SPOILER]`, `[CODE]` and `[ATTACH]` also works, and @mentions are resolved by the site.

To let users write Markdown, convert it first:

```ts
import { markdownToHtml } from 'scubatalk-client';

await db.threads.reply(672070, markdownToHtml('Thanks **@divebuddy**!\n\n> quoted\n\n- one\n- two'));
```

`markdownToHtml` supports paragraphs and line breaks, `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, fenced code (common names like `js`, `py` and `sh` map to the site's highlighters), links, bare URLs, images, `#` headings, nested `>` quotes, `-` and `1.` lists, `---` and `||spoiler||`. HTML typed by the user is escaped.

The SDK runs every message through `normalizeMessageHtml` before sending. It turns empty `<p></p>` into `<p><br></p>`, which is what the browser editor sends; otherwise the site drops blank lines. It's exported if you build message bodies for `db.request()` yourself.

## Previews

`threads.preview` renders a message through the site without posting it, and returns the body HTML. Feed it to `parseContent` to show "what it will look like":

```ts
import { parseContent } from 'scubatalk-client';

const html = await db.threads.preview(672070, markdownToHtml(draft));
const blocks = parseContent(html);
```

It needs a thread id because the site previews in the context of a thread.

## Drafts

Save a reply draft on the site. It shows up in the reply box on any device, including the website:

```ts
await db.threads.saveDraft(672070, '<p>Half-written thoughts…</p>');
await db.threads.clearDraft(672070);
```

## New threads

```ts
const form = await db.threads.newThreadForm(265);
form.prefixes; // [{ id, title }]
form.threadTypes; // e.g. ['discussion', 'poll']

const { threadId, url } = await db.threads.create(265, {
  title: 'Best nitrox class in Florida?',
  message: '<p>Looking for recommendations.</p>',
  prefixId: form.prefixes[0]?.id,
  tags: ['nitrox', 'florida'],
});
```

`create` also takes `watch` (default `true`) and `attachmentHash`. Check `forum.canPostThread` before offering the button.

### With a poll

Where the forum allows polls (`threadTypes` includes `"poll"`), pass `poll`:

```ts
await db.threads.create(265, {
  title: 'Wetsuit thickness for Cozumel in March?',
  message: '<p>What do you wear?</p>',
  poll: {
    question: 'Thickness?',
    responses: ['3 mm', '5 mm', '7 mm'], // up to form.pollMaxResponses
    maxVotes: 1, // or a number, or 'unlimited'
    changeVote: true,
    viewResultsUnvoted: true,
    publicVotes: false,
    closeAfter: { length: 7, units: 'days' }, // omit to never close
  },
});
```

Polls come with the new thread; ScubaBoard doesn't let members add one later. Voting in a poll: `db.threads.vote(threadId, responseIds)` returns the updated results.

### Editing a thread

Thread starters can change the title and prefix within the site's edit time limit (`thread.canEditTitle`), and replace the tags (`thread.canEditTags`):

```ts
await db.threads.edit(672070, { title: 'Best nitrox class in Florida? (solved)' });
await db.threads.setTags(672070, ['nitrox', 'florida', 'training']);
```

Both read the site's form, change only what you pass, submit it, and reload to check the change stuck.

## Attachments and inline images

Uploads belong to a form. Open the form, upload into it, then send its `attachmentHash` with the message:

```ts
const form = await db.threads.replyForm(672070);
const img = await db.attachments.upload(form, photoBlob, 'reef.jpg');
// { id, filename, thumbnailUrl?, url?, width?, height? }

await db.threads.reply(672070, `<p>From last week:</p>${db.attachments.inlineHtml(img)}`, {
  attachmentHash: form.attachmentHash,
});
```

- `inlineHtml(img)` gives the markup for showing the image inside the message.
- The same works with `threads.newThreadForm(forumId)` for new threads, `posts.editForm(postId)` for edits, and the conversation forms (see [Conversations](./conversations.md)).
- `attachments.delete(form, attachmentId)` removes an upload that hasn't been posted yet.
- A form without an attachment hash can't take uploads; `upload` throws `VALIDATION`.
- `file` is a `Blob` or `File`. On React Native, expo-file-system `File` objects pass through as they are and are sent under their own file name.

## Editing posts

```ts
const form = await db.posts.editForm(8124709);
const newHtml = await openEditor(form.messageHtml ?? ''); // your editor screen
const updated = await db.posts.edit(8124709, newHtml, { reason: 'typo' });
```

`editForm` returns the current contents in `messageHtml`, with blank lines already normalized. `edit` replaces the whole post and returns the re-rendered `Post` when the site sends it back. It also takes `attachmentHash` for uploads made into the edit form.

Check `post.canEdit` first. On ScubaBoard, members can edit for 24 hours; after that the site refuses with `FORBIDDEN`. Regular members can't delete posts there either, so `posts.delete` exists but will be refused.

## Reactions

```ts
const { reactionId } = await db.posts.react(8124709, 1); // 1 = Like
// reactionId: the reaction now on the post, or null if this call removed it
```

`react` is a toggle: calling it again with the same reaction removes it. The reaction ids and names come from `db.reactions.list()`. `post.myReactionId` tells you what the member already gave. Reacting to your own post throws `FORBIDDEN`.

Media items work the same way: `db.media.react(mediaId, reactionId)`.

Question threads have votes and solutions:

```ts
const { vote, score } = await db.posts.vote(8124709, 'up'); // voting the same way again removes it
await db.posts.toggleSolution(8124709); // thread starter only
```

:::caution[Toggles and retries]
`react`, `vote`, `toggleSolution`, follow and ignore toggle on the site. If one fails with `outcome: 'unknown'`, it may have gone through, and repeating it could undo it. Reload the post or profile to see the current state before trying again.
:::

## Bookmarks

Bookmarks are private to the member:

```ts
await db.posts.bookmark(8124709, { note: 'Good gas planning tips', labels: ['training'] });

const { note, labels, allLabels } = await db.posts.bookmarkForm(8124709); // for a label picker
await db.posts.unbookmark(8124709);
```

`bookmark` adds or updates. Listing bookmarks is in [Account settings](./account.md).

## Watching

```ts
await db.threads.watch(672070, { email: false });
await db.threads.unwatch(672070);

await db.forums.watch(265, { notify: 'thread', alerts: true, email: false }); // notify: 'thread' | 'message' | 'none'
await db.forums.unwatch(265);

await db.resources.watch(321);
```

`notify: 'none'` lists the forum on the watched page without notifications. ScubaBoard only offers new-thread notifications for forums.

## Write verification

A reply that times out may still have been saved. Sending it again blindly would double-post. So for the writes where a duplicate matters, the SDK checks first when the outcome is unclear (`NETWORK`, `TIMEOUT`, `SERVER` or `UNEXPECTED_RESPONSE`):

- **It landed:** the call succeeds and returns the post, thread or message it found.
- **It didn't land:** the SDK sends it once more. If that fails too, it throws with `outcome: 'not-sent'`.
- **It can't tell:** it throws with `outcome: 'unknown'` and doesn't resend.

The check looks for the member's own post with the same text on the thread's last page (or the conversation, the forum's thread list, and so on), from around the time of the call.

These writes are verified:

| Method                                 | Checks                                                  |
| -------------------------------------- | ------------------------------------------------------- |
| `threads.reply`                        | Your post on the thread's last page                     |
| `threads.create`                       | Your thread with that title in the forum                |
| `messages.reply`                       | Your message in the conversation                        |
| `messages.start`                       | Your conversation with that title in the inbox          |
| `media.comment`                        | Your comment on the media item                          |
| `resources.postUpdate`                 | The update or new version on the resource               |
| `chat.send`, `chat.join`, `chat.leave` | The room, through the chat poll (see [Chat](./chat.md)) |

Other writes fall into two groups:

- **Repeatable writes** (edits, bookmarks, watching, drafts, marking read, leaving a conversation, settings saves) give the same result if sent twice. They're retried like reads and never carry an `outcome`.
- **Toggles and one-off actions** (`posts.react`, `posts.vote`, `toggleSolution`, `toggleStar`, `toggleRead`, `messages.invite`, `attachments.upload`, reports) have no check. An unclear failure throws right away with `outcome: 'unknown'`.

### Options

```ts
new ScubaTalk({ verifyWrites: false }); // off everywhere: unclear failures throw outcome 'unknown'

await db.threads.reply(id, html, { verify: false }); // off for one call
await db.threads.reply(id, html, { verify: { resend: false } }); // check, but never resend
```

`verify` is part of `WriteOptions`, which every write accepts; its type is `VerifyOption` (`boolean | { resend?: boolean }`). It only changes anything on the verified writes above. The `verify` event reports each check: `{ operation, result: 'landed' | 'not-landed' | 'unknown', ms }`.

### Handling the outcome

```ts
import { isScubaTalkError } from 'scubatalk-client';

try {
  await db.threads.reply(672070, html);
} catch (e) {
  if (!isScubaTalkError(e)) throw e;
  if (e.outcome === 'unknown') return showToast('Not sure it was posted. Check the thread before trying again.');
  if (e.outcome === 'not-sent') return keepDraftAndOfferRetry(e.message); // safe to retry
  throw e;
}
```

When the site refuses a write (flood control, permissions, validation), nothing was saved, so the error has `outcome: 'not-sent'` and a retry is safe.

## Flood control

ScubaBoard makes members wait between posts. When the site says "you must wait at least N seconds", the call fails with `RATE_LIMITED` and `e.retryAfter` set to N.

- Waits up to `retry.maxRetryAfter` (30 seconds by default) are waited out automatically.
- Longer waits throw `RATE_LIMITED` right away with `outcome: 'not-sent'`.
- The wait also counts against the call's `timeout` (30 seconds by default). If it doesn't fit, the call throws `TIMEOUT` instead, still with `outcome: 'not-sent'` on writes, so handle both.

```ts
try {
  await db.threads.reply(672070, html);
} catch (e) {
  if (isScubaTalkError(e, 'RATE_LIMITED')) startCountdown(e.retryAfter ?? 30);
  else throw e;
}
```

The SDK doesn't enforce the site's rules itself; the site does, and its wording is in `e.details`. Never work around flood control. See [Errors](./errors.md) for every code.

## Other forms

`db.forms` reads, changes and saves any XenForo form the SDK doesn't wrap yet. It submits exactly what a browser would, keeping every field you didn't touch, then reloads the form and checks that your changes stuck:

```ts
// `action` picks the form whose action URL ends with it (pages often have several forms)
const form = await db.forms.load('/account/preferences', { action: '/preferences' });
form.fields; // [{ name, type, label?, value, options? }]

const saved = await db.forms.save(
  '/account/preferences',
  { 'option[content_show_signature]': false }, // false unchecks, null clears
  { action: '/preferences' },
);
```

If a change didn't stick, `save` throws `UNEXPECTED_RESPONSE` and lists the field names in `e.details`. Rich-text fields (names ending in `_html`) keep their blank lines. Without `action`, the first form on the page that has an action (other than the search box) is used.

Most settings already have typed methods in [Account settings](./account.md).
