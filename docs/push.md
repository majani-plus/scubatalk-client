# Push notifications

ScubaBoard (XenForo 2.3) sends standard **Web Push** notifications: quotes, mentions, replies in watched threads, reactions, DMs. A browser normally subscribes through the site's service worker. A native app can subscribe the same way, because the subscription is just an HTTPS endpoint plus two public keys.

```ts
await db.push.subscribe({ endpoint, p256dh, auth }); // register
await db.push.unsubscribe({ endpoint, p256dh, auth }); // remove
```

These go to the same route the site's own script uses (`misc/update-push-subscription`). Both calls have been checked live.

## How it works

1. **ScubaBoard encrypts each notification** for the subscription's public key (`p256dh` + `auth`, [RFC 8291](https://www.rfc-editor.org/rfc/rfc8291), `aes128gcm`). It signs the request with its VAPID key (published in the page config as `pushAppServerKey`) and POSTs it to `endpoint`.
2. **The endpoint is yours.** A native app can't receive Web Push directly, so `endpoint` points at a small relay you run, for example a Cloudflare Worker at `https://push.scubatalk.app/<device-id>`.
3. **The relay forwards the still-encrypted payload** to Apple (APNs) or Google (FCM) as a data message for that device. It never has the private key, so it can't read the notification.
4. **The app decrypts on the device** with the private key it generated, and shows a local notification (iOS needs a Notification Service Extension for this).

```
ScubaBoard ──(Web Push, encrypted)──▶ relay ──(APNs/FCM, still encrypted)──▶ phone ──decrypt──▶ notification
```

On Android, [UnifiedPush](https://unifiedpush.org/) distributors accept Web Push directly, so no relay is needed.

## Device side

- Generate a P-256 key pair and a 16-byte `auth` secret per device, and keep the private key in secure storage.
- Subscribe after login. Unsubscribe on logout, or when the user turns notifications off.
- Notification types and per-type push settings: `db.account.preferences.get()` → `alerts[type].push`. Change them with `preferences.update({ alerts: { post_quote: { push: true } } })`.
- When a push arrives, refresh counts with `db.auth.refreshVisitor()` and load `db.alerts.list()` for details.

## Without push

If you don't run a relay, poll `db.auth.refreshVisitor()` (a small JSON call) with `{ priority: 'low' }` while the app is open. In background fetch, compare `db.alerts.list()` ids with the last ones you saw.

## Status

Subscribe and unsubscribe are verified against the live site. The relay ([scubatalk-push-relay](https://github.com/majani-plus/scubatalk-push-relay), a Cloudflare Worker) and device decryption ([scubatalk-app](https://github.com/majani-plus/scubatalk-app)) are separate projects, not part of this SDK.
