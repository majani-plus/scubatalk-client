---
title: Chat
description: Load the site chat, poll it for new messages, and send, like, report and page back through messages.
sidebar:
  order: 7
---

ScubaBoard has a site chat, "General chit-chat" (the Siropu Chat add-on). `db.chat` wraps it: load the room, poll for new messages, post, like, report and load older messages.

The chat is for members. A guest gets `AUTH_REQUIRED` from `db.chat.room()`, so log in first (see [Authentication](./authentication.md)).

## Loading the room

Always start with `room()`. The other methods use the room id and user list it loads.

```ts
const room = await db.chat.room();

room.name; // "General chit-chat"
room.messages; // ChatMessage[], oldest first (the site shows the latest 25)
room.users; // ChatUser[]: members who joined and were recently active
room.canPost; // you may write here
room.lastId; // highest message id: pass it to since()
```

A `ChatMessage` looks like this:

| Field       | Meaning                                                  |
| ----------- | -------------------------------------------------------- |
| `id`        | Message id                                               |
| `user`      | Author (`UserRef`). Missing on system lines              |
| `html`      | Message body HTML. Feed it to `parseContent` like a post |
| `date`      | Unix timestamp in **seconds**                            |
| `bot`       | A line the chat wrote itself ("X has left the room.")    |
| `canLike`   | You can like it                                          |
| `liked`     | You already liked it                                     |
| `likes`     | Members who liked it, when the site lists them           |
| `canReport` | You can report it                                        |

A `ChatUser` is a `UserRef` plus `activity` (`'active'`, `'idle'` or `'inactive'`), `lastActive` (seconds) and `status` (their status line). Activity is bumped by posting, not by polling: a member goes from active to idle after about 10 minutes and then drops off the list.

## Polling for new messages

`since(lastId)` returns what changed after `lastId`:

```ts
const u = await db.chat.since(room.lastId);

u.messages; // new messages, oldest first
u.lastId; // pass this to the next since()
u.edited; // { id, html }[]: replace these bodies
u.deleted; // number[]: remove these ids
u.users; // the user list, only when it changed
u.userCount; // members active in the room
u.active; // the site's "someone is chatting" hint
u.joinedRooms; // rooms you're a member of, when sent
```

The site's own chat page polls every 5 seconds while someone is chatting and every 30 seconds when not. Do the same, only while the chat is on screen, and at low priority:

```ts title="chat-loop.ts"
import { isScubaTalkError } from 'scubatalk-client';

const ctl = new AbortController();
const room = await db.chat.room({ signal: ctl.signal });
let lastId = room.lastId;
show(room.messages);

while (!ctl.signal.aborted) {
  try {
    const u = await db.chat.since(lastId, { priority: 'low', signal: ctl.signal });
    lastId = u.lastId;
    append(u.messages);
    for (const e of u.edited) replaceBody(e.id, e.html);
    for (const id of u.deleted) remove(id);
    if (u.users) setUsers(u.users);
    await sleep(u.active ? 5_000 : 30_000);
  } catch (e) {
    if (isScubaTalkError(e, 'ABORTED')) break;
    await sleep(30_000); // back off; retryable failures were already retried
  }
}

// when the chat screen closes:
ctl.abort();
```

`show`, `append`, `replaceBody`, `remove`, `setUsers` and `sleep` are your own code.

## Sending a message

```ts
const u = await db.chat.send('<p>Anyone diving Catalina this weekend?</p>');
append(u.messages); // your message plus anything else new
lastId = u.lastId;
```

`send(html, opts)` takes editor HTML (`markdownToHtml` works too) and returns a `ChatUpdate`, just like `since()`. By default it reports everything new since the last id the client saw; pass `{ lastId }` to choose.

The SDK refuses two kinds of input before sending anything, with a `VALIDATION` error:

- an empty message;
- anything starting with `/`. The chat treats those as commands (`/join`, `/whisper`, …), which the SDK doesn't support.

Sending is a write that isn't safe to repeat. If the reply gets lost (network error, timeout, server error), the SDK checks the room first: if your message is there, `send` succeeds; if nothing of yours appeared, it sends once more; if it can't tell, it throws with `outcome: 'unknown'`. Turn this off with `{ verify: false }`. See [Errors & retries](./errors.md#writes-and-outcome).

:::caution
Chat messages are public. Don't send anything without the user asking for it, and don't post test messages to the real room.
:::

## Likes, reports and older messages

```ts
const updated = await db.chat.like(messageId); // toggles; returns the message as it now reads
await db.chat.report(messageId, 'Spam link'); // to the moderators

const { messages, hasMore } = await db.chat.older(room.messages[0].id);
```

`like` toggles, like the site: calling it on a liked message unlikes it. It returns the re-rendered `ChatMessage`, or `undefined` if the site didn't send one back. `older(beforeId)` loads up to a page of messages before `beforeId`, oldest first.

## Joining, leaving and your status

```ts
await db.chat.join(); // the current room; no request if you're already in it
await db.chat.leave(); // posts a public "<name> has left the room." line
await db.chat.setStatus('Surface interval'); // up to 80 characters; '' clears it
```

Members are joined to the default room automatically on ScubaBoard, so you rarely need `join`. `join(id, { password })` takes an optional room id and password.

`leave` is **public**: the site posts "has left the room" in the chat for everyone. It isn't a way to go offline. The user list already drops members who stop posting.

`setStatus` sets the text line under your name in the user list. It's not an online or offline switch.

## What's been checked live

| Method                                                          | Status                                         |
| --------------------------------------------------------------- | ---------------------------------------------- |
| `room`, `since`, the user list                                  | Verified against the live site                 |
| `send`, `like`, `report`, `older`, `join`, `leave`, `setStatus` | Built from the add-on's script, mock site only |

The untested methods are public or notify people, so they haven't been tried on the real chat. Treat them as best effort until they have.

## Types

`ChatRoom`, `ChatMessage`, `ChatUpdate` and `ChatUser` are exported from `scubatalk-client`, along with the parsers `parseChatRoom`, `parseChatMessages`, `parseChatUpdate` and `parseChatUsers` for HTML you fetched yourself.
