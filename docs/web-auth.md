# Sign-up, password reset and two-step

## Logging in

Log-in is native: `db.auth.login(username, password)`. For accounts with two-step verification, it returns `{ status: 'two-step', providers, current }`, where `current` is the method the site's two-step screen opened with. If it's `email`, the site has already emailed a code. Ask for the code and finish with `db.auth.loginTwoStep(code, provider)`. To switch methods (for example, to have a new email sent), call `db.auth.requestTwoStepCode('email')`.

| Provider | What the user does                                   |
| -------- | ---------------------------------------------------- |
| `totp`   | enters the 6-digit code from their authenticator app |
| `email`  | enters the code the site just emailed them           |
| `backup` | enters one of their backup codes                     |

A wrong or expired code throws `TWO_STEP_FAILED`. `loginTwoStep(code, provider, { trustDevice: true })` (the default) asks the site to skip two-step on this device next time.

## Sign-up and password reset: in a web view

ScubaBoard protects registration and "forgot password" with reCAPTCHA, so neither can be done natively. Open the site's own page in an in-app web view, and take over the session when it's done:

```ts
db.auth.registerUrl; // https://scubaboard.com/community/register/
db.auth.lostPasswordUrl; // https://scubaboard.com/community/lost-password/
db.auth.isWebAuthDone(url); // true once the web view leaves register/login/lost-password
await db.auth.adoptSession(cookies); // returns the new user; throws AUTH_REQUIRED if not logged in
```

### React Native (react-native-webview)

```tsx
import { WebView } from 'react-native-webview';
import CookieManager from '@react-native-cookies/cookies';

<WebView
  source={{ uri: db.auth.registerUrl }}
  sharedCookiesEnabled // iOS: share cookies with the app's fetch
  thirdPartyCookiesEnabled // Android
  onNavigationStateChange={async ({ url }) => {
    if (!db.auth.isWebAuthDone(url)) return;
    if (db.cookieMode === 'platform') {
      await db.auth.adoptSession(); // cookies are already shared with fetch
    } else {
      const jar = await CookieManager.get('https://scubaboard.com');
      await db.auth.adoptSession(Object.fromEntries(Object.entries(jar).map(([k, c]) => [k, c.value])));
    }
    close();
  }}
/>;
```

- **After sign-up**, the site may ask the member to confirm their email address. They can keep browsing logged in meanwhile.
- **After a password reset**, the site emails a link. When the member has set a new password (in the web view or a browser), log in natively as usual.

## Managing two-step from the app

The site asks for the password again before showing security settings. Pass it to these calls; it's only sent to scubaboard.com.

```ts
await db.account.twoStep.status(password);
// [{ id: 'totp', title: 'Verification code via app', enabled: false }, { id: 'email', … }]

// Authenticator app
const { secret, otpauthUrl } = await db.account.twoStep.setupTotp(password); // show otpauthUrl as a QR code
const { backupCodes } = await db.account.twoStep.enableTotp(codeFromApp); // show these once, ask the user to save them

// Email codes
await db.account.twoStep.setupEmail(password); // the site emails a code
await db.account.twoStep.enableEmail(codeFromEmail);

await db.account.twoStep.backupCodes(password);
await db.account.twoStep.disable('totp', password);
```

ScubaBoard offers an authenticator app (`totp`) and email codes (`email`). Backup codes (`backup`) appear automatically once one of them is on.

**Verified live:**

- authenticator app: setup (10 backup codes issued), logging in through the two-step screen including a wrong code, then turning it off again;
- email: setup with the emailed code, logging in with a second emailed code (the screen opens on email and sends the code by itself), then turning it off again.
