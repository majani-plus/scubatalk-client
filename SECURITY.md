# Security Policy

## Reporting a vulnerability

Please don't open a public issue. Use GitHub's **Report a vulnerability** button (Security > Advisories) on this repository, or email **hello@scubatalk.app**. You'll get a reply within a week.

Relevant reports include:

- Credential or cookie leaks: logging, error messages, or cookies sent to the wrong host.
- Unsafe handling of HTML returned by the site that could lead to script injection in apps that render it.
- Dependency vulnerabilities that affect the SDK.

## Notes for apps using the ScubaTalk SDK

- `client.cookies` contains a long-lived login token (`xf_user`, valid for one year). Store it in the platform keychain or keystore, never in plain storage or logs.
- `post.html` and other HTML fields are the site's rendered HTML. Sanitize them, or render them with a safe renderer, before showing them in a WebView or browser.
