# Contributing to the ScubaTalk SDK

Also read [AGENTS.md](AGENTS.md): the rules for live testing, security, fixtures and content edits apply to everyone.

Thanks for helping. ScubaTalk is an unofficial, open-source project by Majani Plus, not affiliated with or endorsed by ScubaBoard. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md). By contributing, you agree that your contributions are licensed under the [MIT license](LICENSE).

Report security issues privately, as described in [SECURITY.md](SECURITY.md), not in a public issue.

## Setup

```sh
git clone https://github.com/majani-plus/scubatalk-client && cd scubatalk-client
npm install
npm test          # offline, no network
```

You need Node 22.18 or newer for development, because tests run TypeScript directly. The published package supports Node 20+.

## How the code is organized

| Path             | What it holds                                                                                   |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| `src/parse.ts`   | Pure HTML → data parsers. One function per page type. No network.                               |
| `src/client.ts`  | `ScubaTalk` class: cookies, CSRF, redirects, XenForo JSON mode, and one method per site action. |
| `src/types.ts`   | Public types. Changing these is a breaking change.                                              |
| `test/fixtures/` | Real pages saved from the site, with tokens scrubbed and members anonymised.                    |
| `test/*.test.ts` | Parser tests against fixtures; client tests against a fake site.                                |
| `test/live.ts`   | Opt-in check against the real site.                                                             |
| `docs/SPEC.md`   | Design and roadmap.                                                                             |

## Adding a capability

1. Find the route. Record a HAR file in your browser (DevTools > Network > _Save all as HAR_) while you do the action on ScubaBoard. HAR files contain your password and cookies: never commit or share them.
2. Save the relevant page or JSON reply as a fixture with `scripts/refresh-fixtures.ts` (it scrubs tokens and anonymises members), or run `node scripts/anonymise-fixtures.ts <name>` on one you saved yourself.
3. Write the parser and a test against the fixture first. Then add the method to `src/resources.ts` using `db.request()`, with `idempotent`, an `action` phrase for error messages, and a `verify` function if it's a non-idempotent write.
4. If the action writes to the site, test it live on your own account, in a thread you own. Say in the PR that you did.
5. Run `npx changeset` to describe the change for the changelog.

## Rules for fixtures

- Never include CSRF tokens, cookies, attachment hashes, or private messages between real people.
- Never commit real member data: usernames, ids, profile links, locations or what members wrote. Run fixtures through `scripts/anonymise-fixtures.ts` (see [AGENTS.md](AGENTS.md#rules-learned-the-hard-way)).
- Prefer public pages. When a page is private by nature (alerts, DMs), use an account with nothing personal in it.

## Being a good citizen

The SDK spaces requests at least 300 ms apart by default. Keep it that way. Live tests and fixture refreshes use 1–1.5 s. Don't add bulk crawling, scraping helpers, or anything that works around rate limits, captchas or bans.

## Style

`npm run lint` (Biome) and `npm run typecheck` must pass. Keep `src/` free of Node-only APIs, because the library runs in React Native and browsers too.
