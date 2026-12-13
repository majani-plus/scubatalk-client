---
title: Authentication
description: Log in (with two-step), keep the session between launches, and handle sign-up in a web view.
sidebar:
  order: 2
---

Login is native: you send a username and password, and the client keeps the session cookies. Sign-up and password reset are protected by reCAPTCHA on ScubaBoard, so they happen in a web view, and the client takes over the session afterwards.

## Logging in

```ts
import { ScubaTalk, isScubaTalkError } from 'scubatalk-client';

const db = new ScubaTalk();

try {
  const result = await db.auth.login(username, password);
  if (result.status === 'ok') console.log('logged in as', db.user?.name);
} catch (e) {
  if (isScubaTalkError(e, 'INVALID_CREDENTIALS')) showError(e.details[0] ?? e.message);
  else throw e;
}
```

`login()` returns `{ status: 'ok' }` or, for accounts with two-step verification, `{ status: 'two-step', providers, current }`. A wrong username or password throws `INVALID_CREDENTIALS`, with the site's own wording in `e.details`.

:::caution
Repeated failed logins can get the account locked by the site. Don't retry a login in a loop.
:::

## Two-step verification

When `login()` returns `status: 'two-step'`, ask the user for a code and finish with `loginTwoStep(code, provider)`:

```ts
const result = await db.auth.login(username, password);

if (result.status === 'two-step') {
  // `current` is the method the site's two-step screen opened with.
  // If it's 'email', the site has already sent a code.
  const provider = result.current ?? result.providers[0];
  const code = await askUserForCode(provider);
  await db.auth.loginTwoStep(code, provider);
}
```

| Provider | What the user enters                          |
| -------- | --------------------------------------------- |
| `totp`   | The 6-digit code from their authenticator app |
| `email`  | The code the site just emailed them           |
| `backup` | One of their backup codes                     |

To switch methods, for example to have a new email sent, call `requestTwoStepCode`. It only works after `login()` returned `two-step`:

```ts
await db.auth.requestTwoStepCode('email'); // the site sends a fresh code
await db.auth.loginTwoStep(code, 'email');
```

`loginTwoStep` asks the site to trust this device by default, so the next login skips two-step. Pass `{ trustDevice: false }` to opt out. A wrong or expired code throws `TWO_STEP_FAILED`.

Turning two-step on and off for an account is covered in [Account settings](./account.md).

## Who's logged in

```ts
db.loggedIn; // true while the site renders pages for a logged-in user
db.user; // { id, name, url, avatarUrl? } once a page has shown it
const me = await db.auth.me(); // loads a page if needed; undefined for guests
```

`db.user` and `db.loggedIn` update from every page the client loads. If a logged-in session turns into a guest session, the next call fails with `SESSION_EXPIRED`.

### Unread counts

`db.visitor` holds unread counts: `{ conversationsUnread, alertsUnviewed, totalUnread }`. It updates from every JSON reply, and emits a `visitor` event when the numbers change:

```ts
db.on('visitor', (v) => setBadge(v.alertsUnviewed + v.conversationsUnread));

await db.auth.refreshVisitor(); // a small JSON call; low priority by default
```

Poll `refreshVisitor()` while the app is open if you don't use push. See [Alerts and push](./alerts-and-push.md).

## Logging out

```ts
await db.auth.logout();
```

This logs out on the site, clears the session cookies and calls your session store's `clear()`. Unsubscribe from push before logging out if you registered for it.

## Keeping the login

Pass a `session` store to keep the login between launches. It has three methods, sync or async. Back it with your platform's secure storage (`secrets` below stands in for it):

```ts title="session.ts"
import { ScubaTalk } from 'scubatalk-client';

const db = new ScubaTalk({
  session: {
    load: async () => JSON.parse((await secrets.get('scubaboard-session')) ?? 'null') ?? undefined,
    save: (cookies) => secrets.set('scubaboard-session', JSON.stringify(cookies)),
    clear: () => secrets.delete('scubaboard-session'),
  },
});
```

- `load()` runs once, before the first request. If it returns cookies, the client emits `session` with `type: 'restored'`.
- `save(cookies)` runs whenever the cookies change.
- `clear()` runs on logout, or when no cookies are left.

`memorySession(initial?)` is the default store, exported for tests and scripts.

There's no separate "restore" call. Create the client with the store, then check whether the saved session is still good:

```ts
const user = await db.auth.me();
if (!user) showLogin();
```

:::note[Jar mode only]
The session store and `db.cookies` only work when `db.cookieMode === 'jar'`. In platform mode (the default on React Native), the runtime keeps the cookies and the client never sees them, so `save()` isn't called after login and the runtime's own cookie store has to keep the login. See [Cookie modes](./getting-started.md#cookie-modes).
:::

### Protect the login token

The `xf_user` cookie is a one-year login token. Anyone who has it is logged in as that member. Keep it in the keychain or keystore, never in plain storage, and never log it. The SDK's errors, events and logs are redacted, and `error.toJSON()` holds no cookies or tokens.

## When the session expires

Sessions end: the user logs out on another device, or the token expires. When a call finds that a logged-in session is no longer logged in, the client emits `session` with `type: 'expired'` and calls `onSessionExpired` if you set it. Log in again there and return `true`, and the call is replayed once:

```ts
const db = new ScubaTalk({
  onSessionExpired: async (db) => (await promptLogin(db)) === 'ok',
});
```

Return `false` (or don't set the hook) and the call throws `SESSION_EXPIRED`.

## Sign-up and password reset

Registration and "forgot password" use reCAPTCHA, so open the site's own pages in an in-app web view and take over the session when the user is done:

```ts
db.auth.registerUrl; // https://scubaboard.com/community/register/
db.auth.lostPasswordUrl; // https://scubaboard.com/community/lost-password/
db.auth.isWebAuthDone(url); // true once the web view leaves register, login and lost-password pages
await db.auth.adoptSession(cookies); // returns the new user, or throws AUTH_REQUIRED
```

`adoptSession` takes the web view's cookies as an object or a `name=value; …` string. In platform mode, where the web view shares cookies with `fetch`, call it with no arguments.

```tsx title="SignUp.tsx"
import CookieManager from '@react-native-cookies/cookies';
import { WebView } from 'react-native-webview';

<WebView
  source={{ uri: db.auth.registerUrl }}
  sharedCookiesEnabled // iOS: share cookies with the app's fetch
  thirdPartyCookiesEnabled // Android
  onNavigationStateChange={async ({ url }) => {
    if (!db.auth.isWebAuthDone(url)) return;
    if (db.cookieMode === 'platform') {
      await db.auth.adoptSession();
    } else {
      const jar = await CookieManager.get('https://scubaboard.com');
      await db.auth.adoptSession(Object.fromEntries(Object.entries(jar).map(([k, c]) => [k, c.value])));
    }
    close();
  }}
/>;
```

- **After sign-up**, the site may ask the member to confirm their email address. They can keep browsing while logged in.
- **After a password reset**, the site emails a link. Once the member has set a new password, log in natively as usual.

## Account status

New accounts can be logged in but not yet allowed to post. `db.accountStatus` reflects the notices the site shows on every page:

```ts
db.accountStatus; // { state: 'valid' | 'awaiting-approval' | 'awaiting-email' | 'banned', notices: string[] }

db.on('account-status', (s) => {
  if (s.state !== 'valid') showBanner(s.notices.join(' ')); // the site's own sentences
});
```

Accounts `awaiting-approval` can read but not post or search. `awaiting-email` means the email address isn't confirmed yet. Guests always read as `valid`.

## State and events at a glance

| State              | Meaning                                                                        |
| ------------------ | ------------------------------------------------------------------------------ |
| `db.loggedIn`      | The site renders pages for a logged-in user                                    |
| `db.user`          | `UserRef` of the logged-in member                                              |
| `db.visitor`       | Unread counts from the latest JSON reply                                       |
| `db.accountStatus` | The account's standing                                                         |
| `db.cookies`       | Current cookies (jar mode). Persist through `session` instead of reading this. |

| Event            | Payload                                                    |
| ---------------- | ---------------------------------------------------------- |
| `session`        | `{ type: 'login' \| 'logout' \| 'expired' \| 'restored' }` |
| `visitor`        | `Visitor`                                                  |
| `account-status` | `AccountStatus`                                            |
