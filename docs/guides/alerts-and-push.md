---
title: Alerts & push
description: Read and mark alerts, keep unread badges current without hammering the site, and register a device for Web Push.
sidebar:
  order: 6
---

Alerts are the site's notifications: quotes, mentions, replies in watched threads, reactions, follows. This page covers reading them, keeping badge counts up to date, and registering for push so the site can tell your app when something new arrives.

All of it needs a logged-in client (see [Authentication](./authentication.md)).

## Reading alerts

```ts
const { items, page, totalPages } = await db.alerts.list();
const older = await db.alerts.list({ page: 2 });

for (const a of items) {
  console.log(a.unread ? '●' : ' ', a.text, a.url);
}
```

Each `Alert` has:

| Field    | Meaning                                                                 |
| -------- | ----------------------------------------------------------------------- |
| `id`     | Alert id (for `setRead` and `toggleRead`)                               |
| `unread` | Not read yet                                                            |
| `user`   | Who caused it (`{ id, name, url, avatarUrl? }`), when there is someone  |
| `text`   | Plain text, e.g. "divebuddy updated the resource Reef Planner." |
| `html`   | The same line as the site renders it                                    |
| `url`    | Where it points (a post, a profile…), if it has a link                  |
| `date`   | Unix timestamp in **seconds** (`new Date(a.date * 1000)`)               |

Pass `url` to `resolveLink` to open the right screen in your app (see [Reading](./reading.md)).

`db.alerts.popup()` returns the recent alerts the header popup shows, in the same `{ items, page, totalPages }` shape. Like the site, opening the popup **marks those alerts viewed**, so only call it when the user actually opens the alerts panel.

## Marking alerts read

```ts
await db.alerts.markAllRead(); // everything
await db.alerts.setRead(a.id, true); // one alert read (false: unread)
await db.alerts.toggleRead(a.id); // flip one between read and unread
```

All three return nothing. `setRead` sets the state you ask for, like the site's own alert list, so it's safe to repeat and is retried like a read: use it when someone opens an alert. `toggleRead` flips whatever the site has, so an alert the site has already marked read flips back to unread.

## Unread counts and the `visitor` event

Every JSON reply from the site carries the visitor's unread counts. The client keeps the latest in `db.visitor` and emits a `visitor` event whenever they change:

```ts
const off = db.on('visitor', (v) => {
  setBadge(v.alertsUnviewed + v.conversationsUnread);
});
// later: off()
```

`Visitor` is `{ alertsUnviewed, conversationsUnread, totalUnread }`. The event fires only when a number changes, and only after a JSON reply (actions such as posting or reacting). Reading HTML pages doesn't update it.

To ask for fresh counts, call `db.auth.refreshVisitor()`. It's a small JSON call and returns the updated `db.visitor`:

```ts
const v = await db.auth.refreshVisitor();
```

## Polling politely

If you don't use push, poll the counts while the app is open, not in a tight loop and not while it's in the background:

```ts title="badge-poll.ts"
import { isScubaTalkError } from 'scubatalk-client';

const ctl = new AbortController();

async function poll() {
  while (!ctl.signal.aborted) {
    try {
      await db.auth.refreshVisitor({ signal: ctl.signal }); // already low priority
    } catch (e) {
      if (isScubaTalkError(e, 'ABORTED')) return;
      // network blips are retried for you; anything left over can wait for the next round
    }
    await new Promise((r) => setTimeout(r, 60_000));
  }
}

poll();
// when the app goes to the background or logs out:
ctl.abort();
```

`refreshVisitor` defaults to `priority: 'low'`, so taps and screen loads go first in the request queue. Pass `{ priority: 'low' }` yourself on any other background call (prefetching alerts, for example). When the counts go up, load `db.alerts.list()` for the details. In a background fetch, compare alert ids with the last ones you saw.

See [Being a good citizen](./good-citizen.md) for request pacing.

## Web Push

ScubaBoard (XenForo 2.3) sends standard Web Push notifications. A browser normally subscribes through the site's service worker. A native app can subscribe the same way, because a subscription is just an HTTPS endpoint plus two public keys:

```ts
import type { PushSubscription } from 'scubatalk-client';

const sub: PushSubscription = {
  endpoint: 'https://push.example.app/device/abc123', // your relay, see below
  p256dh: devicePublicKeyBase64, // P-256 public key, uncompressed point, base64
  auth: deviceAuthSecretBase64, // 16 random bytes, base64
  // encoding: 'aes128gcm' (default) or 'aesgcm'
};

await db.push.subscribe(sub); // after login
await db.push.unsubscribe(sub); // on logout, or when the user turns notifications off
```

Both calls post to the same route the site's own script uses and return nothing. Both are verified against the live site. They're safe to repeat, so the SDK retries them like reads.

### What the SDK does and doesn't do

The SDK only **registers** the subscription with ScubaBoard. Receiving, forwarding and decrypting notifications is your app's job.

1. ScubaBoard encrypts each notification for the subscription's public key (`p256dh` + `auth`, RFC 8291), signs the request with its VAPID key, and POSTs it to `endpoint`.
2. **The endpoint is yours.** A native app can't receive Web Push directly, so `endpoint` points at a small relay you run (a Cloudflare Worker, for example).
3. The relay forwards the **still-encrypted** payload to APNs or FCM as a data message for that device. It never has the private key, so it can't read the notification.
4. The app decrypts on the device with the private key it generated and shows a local notification. On iOS this needs a Notification Service Extension.

```
ScubaBoard ──(Web Push, encrypted)──▶ your relay ──(APNs/FCM, still encrypted)──▶ device ──decrypt──▶ notification
```

On Android, UnifiedPush distributors accept Web Push directly, so you may not need a relay there.

:::note
The relay belongs to the app, not the SDK. The SDK never sends anything anywhere but ScubaBoard.
:::

### On the device

- Generate a P-256 key pair and a 16-byte `auth` secret per device. Keep the private key in secure storage.
- Subscribe after login. Unsubscribe on logout.
- When a push arrives, call `db.auth.refreshVisitor()` for the counts and `db.alerts.list()` for the details.

### Choosing what gets pushed

Push is set per alert type in the account preferences. `alerts[type].push` says whether that type is pushed:

```ts
const prefs = await db.account.preferences.get();
console.log(prefs.alerts.post_quote); // { alert: true, push: false }

await db.account.preferences.update({ alerts: { post_quote: { push: true } } });
```

See [Account & settings](./account.md#preferences) for how preference saves work.
