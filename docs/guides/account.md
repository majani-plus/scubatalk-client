---
title: Account & settings
description: Read and change the logged-in member's profile, preferences, privacy, signature, avatar, banner, password, email and two-step settings.
sidebar:
  order: 8
---

`db.account` covers the settings pages a member sees under "Your account". Everything here needs a logged-in client (see [Authentication](./authentication.md)).

## How settings saves work

ScubaBoard has no settings API, so the SDK saves settings the way a browser does:

1. load the settings form;
2. change **only the fields you passed**, and send every other field exactly as the form had it;
3. submit;
4. reload the form and compare. If a field you changed didn't stick, the call throws `UNEXPECTED_RESPONSE`, with the field names in `e.details`.

So you never need to send the whole profile to change one field, and settings you didn't touch are kept. Rich-text fields (about, signature) keep their paragraph spacing.

Each save costs a few requests (load, submit, reload, then a fresh read for the return value). Batch changes into one `update` call instead of several.

## Profile

```ts
const profile = await db.account.profile.get();
// { location, website, aboutHtml, customFields: [{ id, label, type, value, options? }] }

const field = profile.customFields.find((f) => f.label === 'Dive classification');
const updated = await db.account.profile.update({
  location: 'Monterey, CA',
  ...(field && { customFields: { [field.id]: field.options?.[1]?.value ?? '' } }),
});
```

`customFields` are ScubaBoard's own profile fields (dive classification, years certified, number of dives…). Use `get()` to see their ids, labels and allowed `options`. Then pass `{ [id]: value }`, or an array for multi-choice fields. `update` returns the profile as saved.

## Preferences

```ts
const prefs = await db.account.preferences.get();

prefs.styleId;
prefs.languageId;
prefs.timezone;
prefs.choices.timezones; // [{ value, label }], also styles and languages
prefs.options; // { email_on_conversation: true, content_show_signature: true, … }
prefs.alerts; // { post_quote: { alert: true, push: false }, … }

await db.account.preferences.update({
  timezone: 'America/Los_Angeles',
  options: { content_show_signature: false },
  alerts: { post_reaction: { push: true } },
});
```

`choices` lists what the site accepts for `styleId`, `languageId` and `timezone`, so you can build pickers. `options` and `alerts` use the keys `get()` returned. An unknown option key throws `VALIDATION` before anything is sent. `alerts[type].push` controls Web Push per alert type (see [Alerts & push](./alerts-and-push.md)).

## Privacy

```ts
const privacy = await db.account.privacy.get();
// { visible, activityVisible, showDobDate, showDobYear,
//   allowViewProfile, allowReceiveNewsFeed, allowSendConversation, allowViewIdentities }

await db.account.privacy.update({ activityVisible: false });
```

The booleans are checkboxes. The `allow*` fields are strings holding the site's option values. Read them with `get()` and write back one of the values the site uses. `showDobYear` only applies when `showDobDate` is on. `update` returns the settings as saved.

## Signature

```ts
const html = await db.account.signature.get();
await db.account.signature.set('<p>Safe diving!</p>');
```

## Avatar and banner

```ts
const { urls, cropX, cropY } = await db.account.uploadAvatar(blob, 'me.jpg', { cropX: 0, cropY: 0 });
await db.account.setAvatarCrop(10, 20); // re-crop the current avatar without uploading

await db.account.uploadBanner(blob, 'reef.jpg', { positionY: 40 }); // vertical focus in percent
await db.account.setBannerPosition(60);
await db.account.removeBanner();
```

`uploadAvatar` and `setAvatarCrop` return the new avatar image URLs by size (`o`, `h`, `l`, `m`, `s`), plus the crop offsets. A size with no image (the default letter avatar) is left out. The crop offsets are what the site's drag-to-crop sends, and they default to 0. `positionY` runs from 0 (top) to 100 (bottom) and defaults to 50. There's no avatar removal method.

`setAvatarCrop` and `setBannerPosition` were built from the site's forms and tested on the mock site only.

## Password and email

```ts
await db.account.changePassword(currentPassword, newPassword);

const { confirmationRequired } = await db.account.changeEmail('new@example.com', currentPassword);
const status = await db.account.confirmationStatus(); // { pending, sentTo? }
await db.account.resendConfirmation();
```

:::caution
`changeEmail` takes effect immediately. Logging in by email uses the new address straight away (usernames keep working), and ScubaBoard puts the account into "awaiting confirmation" until the user clicks the link sent to the new address. Ask the user to confirm the address before you call it.
:::

`confirmationStatus` also reports a pending confirmation after sign-up. `db.accountStatus` and the `account-status` event tell you about the account's standing (`awaiting-email`, `awaiting-approval`…) from every page you load.

## Two-step verification

The site asks for the password again before showing security settings, so most two-step methods take an optional `password`. If the site wants it and you didn't pass it, the call throws `AUTH_REQUIRED`, without sending anything. Don't send users to the login screen for this one: ask for their password.

```ts
const methods = await db.account.twoStep.status(password);
// [{ id: 'totp' | 'email' | 'backup', title, description, enabled }]

// Authenticator app
const { secret, otpauthUrl } = await db.account.twoStep.setupTotp(password); // show as a QR code
const { backupCodes } = await db.account.twoStep.enableTotp(codeFromApp);

// Email codes
await db.account.twoStep.setupEmail(password); // the site emails a code
await db.account.twoStep.enableEmail(codeFromEmail);

await db.account.twoStep.disable('totp', password);
const codes = await db.account.twoStep.backupCodes(password);

await db.account.twoStep.confirmPassword(password); // confirm up front, if you prefer
```

A wrong code throws `TWO_STEP_FAILED`. `enableTotp` and `enableEmail` return the backup codes if the site issued them. Show them once and tell the user to keep them safe.

## Lists: following, ignored, bookmarks

```ts
const following = await db.account.following(); // Paged<MemberListItem>
const ignored = await db.account.ignored({ page: 2 }); // page is optional

const labels = await db.account.bookmarkLabels(); // string[]
const marks = await db.account.bookmarks({ label: labels[0], page: 2 });
// items: { title, url, postId?, snippet, author?, date?, labels, note? }
```

To change these lists, use the member and post methods:

```ts
await db.members.follow(userId); // no-op if already following
await db.members.unfollow(userId);
await db.members.ignore(userId); // no-op if already ignored
await db.members.unignore(userId);
```

The site's follow and ignore routes toggle. The SDK checks which way they went and corrects them, so these calls always end in the state you asked for. Following notifies the member, so only do it when the user asks. Bookmarking posts is covered in [Writing](./writing.md).

## Settings the SDK doesn't wrap

`db.forms` is the same machinery as the settings methods above, open for any XenForo form:

```ts
const form = await db.forms.load('/account/preferences', { action: '/preferences' });
form.fields; // [{ name, type, label?, value, options? }]: field names as the site sends them

const box = form.fields.find((f) => f.name.includes('content_show_signature'));
if (box) await db.forms.save('/account/preferences', { [box.name]: false }, { action: '/preferences' });
```

`save(path, changes)` changes only the named fields, submits, reloads and checks, like the methods above. `null` clears a field and `false` unchecks a box. When a page has several forms, pass `{ action: '/preferences' }` (the end of the form's `action` URL) to pick one.
