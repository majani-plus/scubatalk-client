---
title: Conversations
description: List, read, start and reply to direct messages, with attachments, stars, read state and unread counts.
sidebar:
  order: 5
---

Direct messages ("conversations" in XenForo) live under `db.messages`. They need a login. A conversation can have more than two participants.

:::caution[Real people get these]
Every message you send lands in a real member's inbox and may notify them by email or push. Send messages only when your user wrote and sent them. Never start conversations automatically or in bulk.
:::

## Listing the inbox

```ts
const inbox = await db.messages.list();
const page2 = await db.messages.list({ page: 2 });
const starred = await db.messages.list({ starred: true });
const unread = await db.messages.list({ unread: true });
```

Only one filter applies at a time; if you pass both, `starred` wins.

Each item is a `ConversationSummary`:

| Field                           | Meaning                   |
| ------------------------------- | ------------------------- |
| `id`, `title`, `url`            | The conversation          |
| `starter?`, `participants`      | `UserRef`s                |
| `startDate?`                    | Unix timestamp in seconds |
| `replies?`, `participantCount?` | Counts                    |
| `lastMessage?`                  | `{ date, user? }`         |
| `unread`, `locked`              | Flags                     |

## Reading a conversation

```ts
const convo = await db.messages.get(4321, { page: 1 });

convo.title;
convo.items; // [{ id, author, date, html }]
convo.page;
convo.totalPages;
convo.canReply;
convo.canInvite; // you can add members
convo.canEdit; // you can change the title and options
```

Message bodies are rendered HTML, like posts. Use `parseContent(message.html)` to render them natively (see [Reading](./reading.md#post-content)).

## Replying

```ts
await db.messages.reply(4321, '<p>Sounds good, see you at the dock at 8.</p>');
```

`reply` returns nothing. It's a [verified write](./writing.md#write-verification): if the outcome is unclear, the SDK looks for your message in the conversation before sending it again. Options are the same as for thread replies: `attachmentHash`, `verify`, `signal`, `timeout`.

## Starting a conversation

```ts
const { conversationId, url } = await db.messages.start(
  ['divebuddy'], // usernames
  'Boat dive on Saturday',
  '<p>Still have a spot on the boat if you want it.</p>',
  { openInvite: false, locked: false },
);
```

Recipients are usernames, not ids. Use `db.members.find(prefix)` for a recipient picker, and `member.canMessage` to decide whether to show a "Message" button. If the site refuses a recipient, the call throws with the site's wording in `e.details` (an unknown username is `VALIDATION`).

`start` is verified too: it looks for a conversation you started with the same title.

| Option           | Meaning                           |
| ---------------- | --------------------------------- |
| `openInvite`     | Participants may invite others    |
| `locked`         | Nobody can reply                  |
| `attachmentHash` | Files uploaded into `startForm()` |

## Attachments

Like thread replies, uploads go into a form first:

```ts
// Reply with an image
const form = await db.messages.replyForm(4321);
const img = await db.attachments.upload(form, photoBlob, 'site-map.jpg');
await db.messages.reply(4321, `<p>Here's the site map:</p>${db.attachments.inlineHtml(img)}`, {
  attachmentHash: form.attachmentHash,
});

// New conversation with a file
const startForm = await db.messages.startForm();
await db.attachments.upload(startForm, pdfBlob, 'gear-list.pdf');
await db.messages.start(['divebuddy'], 'Gear list', '<p>Attached.</p>', {
  attachmentHash: startForm.attachmentHash,
});
```

See [Attachments and inline images](./writing.md#attachments-and-inline-images) for details.

## Managing conversations

```ts
await db.messages.toggleStar(4321); // star or unstar
await db.messages.toggleRead(4321); // mark read or unread
await db.messages.leave(4321); // leave it
await db.messages.leave(4321, { ignoreFuture: true }); // leave and ignore new messages in it
```

`toggleStar` and `toggleRead` flip the current state. If one fails with `outcome: 'unknown'`, reload the list to see where it ended up instead of calling it again.

Where the conversation allows it (`canEdit`, `canInvite`):

```ts
await db.messages.edit(4321, { title: 'Boat dive: Sunday instead', openInvite: true, locked: false });
await db.messages.invite(4321, ['another_diver']);
```

`edit` changes only the fields you pass and checks that they stuck.

:::note
On ScubaBoard, regular members can't invite people into an existing conversation, so `invite` will be refused there. `invite`, `edit`, `replyForm` and `startForm` are built from the site's forms and tested on a mock site only.
:::

## Unread counts

The number of unread conversations comes with every JSON reply, in `db.visitor.conversationsUnread`. Listen for changes, and poll lightly while the app is open:

```ts
db.on('visitor', (v) => setInboxBadge(v.conversationsUnread));

await db.auth.refreshVisitor(); // low priority by default
```

With push notifications set up, refresh on each push instead of polling. See [Alerts and push](./alerts-and-push.md).
