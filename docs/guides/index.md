---
title: Introduction
description: What scubatalk-client is, what it covers, and where to start.
---

`scubatalk-client` is an **unofficial** TypeScript SDK for [ScubaBoard](https://scubaboard.com/community/). It lets an app do what a logged-in member does in a browser: log in, browse forums, read threads, post and react, search, upload media, and handle alerts and direct messages.

:::caution[Unofficial, as is]
Provided as is under the MIT license, with no warranty and no liability for its use or misuse. ScubaTalk is an open-source community project published by Majani Plus, with no ads, no tracking and no product promotion, and isn't affiliated with or endorsed by ScubaBoard; the SDK can break whenever the site changes. You're responsible for how you use it: following ScubaBoard's terms and rules and the law, your accounts and credentials, and anything you post. It isn't for spam, scraping, automated posting or getting around the site's limits. Majani Plus runs no service for SDK users: the SDK talks directly to ScubaBoard. Read the [disclaimer and responsible use](https://github.com/majani-plus/scubatalk-client/blob/main/DISCLAIMER.md). Use the SDK the way a person uses the site.
:::

## How it works

ScubaBoard runs XenForo 2.3. XenForo has a REST API, but it needs an admin-issued key, so community apps can't use it. The SDK talks to the site the same way your browser does:

- **Pages** are fetched as HTML and turned into typed objects by tested parsers.
- **Actions** (login, posting, reactions, uploads, search, alerts) go through XenForo's JSON mode, the same routes the site's own scripts call.

Every call goes through one request pipeline that spaces requests out, retries safe reads, refreshes expired security tokens, classifies failures into typed errors, and checks whether an uncertain write landed before sending it again.

## Status

- Version **0.4.0**. It is **not on npm yet**: it will be published once the ScubaTalk app ships. Until then the app uses it from the repository as a git submodule.
- The API may still change before 1.0.
- MIT licensed.

Most features are verified against the live site with a real account. A few (reports, poll threads, `threads.edit`, conversation invites and edits) are built from the site's own forms and tested against a mock site only.

## Scope

**Goals**

- Everything a logged-in member can do that an app needs: reading, writing, account settings, media, resources, alerts, DMs, two-step.
- One codebase for React Native (Hermes), Node, Bun, Deno, and browsers behind a proxy.
- Typed results, typed errors with readable messages, and no silent failures.
- Native rendering of post content, without a WebView.
- Polite by default: requests spaced at least 300 ms apart, nothing sent off-site, no circumvention of site protections.

**Non-goals**

- Bulk scraping, archiving or crawling.
- Moderator and admin tools.
- Working around captchas, bans, Cloudflare challenges or rate limits. Sign-up and password reset happen in a web view.
- A hosted backend run by the project.

## Runtimes

| Runtime      | Notes                                                                         |
| ------------ | ----------------------------------------------------------------------------- |
| Node 20+     | Cookies kept by the client (`cookieMode: 'jar'`)                              |
| Bun, Deno    | Same as Node                                                                  |
| React Native | The platform keeps cookies (`cookieMode: 'platform'`, detected automatically) |
| Browsers     | Only behind a proxy: ScubaBoard sends no CORS headers                         |

The only runtime dependency is `node-html-parser`, which is plain JavaScript.

## A short tour

```ts
import { ScubaTalk, isScubaTalkError } from 'scubatalk-client';

const db = new ScubaTalk();

await db.auth.login('username', 'password');

const categories = await db.forums.list();
const thread = await db.threads.get(672070);

try {
  await db.threads.reply(672070, '<p>Great answer, thanks!</p>');
} catch (e) {
  if (isScubaTalkError(e, 'RATE_LIMITED')) console.log(`Try again in ${e.retryAfter}s`);
  else throw e;
}
```

Where to go next:

- [Getting started](./getting-started.md): install, client options, cookie modes, your first call.
- [Authentication](./authentication.md): login, two-step, sessions, sign-up in a web view.
- [Reading](./reading.md): forums, threads, posts, content blocks, search, feeds, members, media, resources.
- [Writing safely](./writing.md): replies, new threads, attachments, reactions, and how writes are verified.
- [Conversations](./conversations.md): direct messages.
- [Alerts and push](./alerts-and-push.md), [Chat](./chat.md), [Account settings](./account.md).
- [Errors](./errors.md) and [Testing your app](./testing.md).
- [Being a good citizen](./good-citizen.md): read this before you ship.

:::note[Be polite]
Anything public, such as posting, reacting or sending a DM, acts as a real member and may notify real people. Only do it when your user asked for it. Don't automate public actions.
:::
