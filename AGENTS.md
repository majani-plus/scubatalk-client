# AGENTS.md

Guidance for AI coding agents (and humans) working in this repo. Read `README.md`, `CONTRIBUTING.md` and `docs/SPEC.md` first.

## Commands

```sh
npm install
npm run lint          # Biome
npm run typecheck     # tsc, src + tests + scripts + examples
npm test              # offline: parsers vs fixtures, client vs mock site (Node ≥ 22.18)
npm run check:package # build + publint + attw
npm run build         # dist/ (src only, no Node types, so the library stays runtime-neutral)
```

All four (lint, typecheck, test, check:package) must pass before a commit.

## Layout

- `src/client.ts`: `ScubaTalk`, the `request()` executor (retries, deadlines, CSRF, session expiry, write verification), events, `extend()`.
- `src/resources.ts` (core namespaces) and `src/api.ts` (account, media, resources, push, additions). Build every endpoint on `db.request()`, `db.page()` or `db.ajax()`.
- `src/parse.ts`, `src/parse-site.ts`: pure HTML → data. `src/content.ts`: post content tree, links, Markdown, sanitizer.
- `src/forms.ts`: generic form read/modify/submit. `src/transport.ts`: middleware, cookie jar, redirects, queue.
- `src/errors.ts`, `src/classify.ts`: error codes, message format, classifier. `src/testing.ts`: the public mock site.
- `test/fixtures/`: real pages from the site, scrubbed and anonymised. `docs/site-map.md`: every known route and form.

## Rules learned the hard way

**Talking to the live site**

- Live scripts (`test/live*.ts`, `scripts/*.ts`) take `SB_LOGIN` / `SB_PASSWORD` from the environment. Never print, log, commit or write credentials into files in the repo.
- Use `minIntervalMs` of at least 1000 for live runs. No bulk scraping, no crawling, no loops over many pages.
- Live tests use your own account. Anything public or that notifies someone (posts, threads, DMs, reactions, votes, follows, reviews, reports) needs a maintainer's explicit approval and wording first. Prefer previews (`threads.preview`, `resources.preview`) and reversible or private actions.
- Watch out for repeated failed logins: the site may lock the account.

**Security**

- Never send a request off-site. `request()` refuses other hosts and plain http. Redirects are never followed off-site; `reportRedirects` returns them without fetching.
- Only `http(s)` URLs in parsed output (`safeUrl`), and `absUrl` never throws.
- IDs are numbers. Build routes with `route()` / `int()`, never by interpolating strings.
- Request URLs in errors and events go through `redactUrl`, and recorded bodies through `redactText`. Keep it that way. `e.details` and `e.fields` carry the site's own messages verbatim and aren't redacted, so never put tokens or cookies in them.

**Fixtures**

Refresh, then anonymise. Never commit real member data.

- `npm run fixtures:refresh [name ...]` (`scripts/refresh-fixtures.ts`) re-saves pages from the live site, scrubs them and anonymises them before writing. Add new pages to its list.
- A fixture saved any other way (by hand, a HAR, `recordMiddleware`) goes through `node scripts/anonymise-fixtures.ts <name>` before it's committed.
- Scrubbing removes CSRF tokens in both forms (`\d{10},hex32` and `\d{10}%2C hex32`, including logout `?t=` links), `attachment_hash` values (also inside `attachment_hash_combined`), `hash=` query values (`?`, `&`, `&amp;`) and WebAuthn challenges.
- Anonymising turns every member into `memberN` with id `1000 + N` (names, ids, profile slugs, avatar paths, quotes, mentions), rewrites what members wrote (posts, DMs, chat, reviews, signatures, titles, custom titles, locations, link paths, URL slugs) word for word into placeholder prose, and replaces email addresses with `user@example.com`. Markup, site chrome, forum names, prefixes, reactions, numbers and search highlights stay, so parsers see the same structure. Running it again changes nothing.
- It fails (and the refresh writes nothing) if any username, "liked by" name, author/quote attribute or `to=`/`username=` query value is not a `memberN` placeholder. It also prints any real name or id still present; check each one. Then update tests to the new placeholders (change expected values, never weaken assertions), and read `git diff test/fixtures` before committing.
- No private messages between real people, ever.

**Editing content**

- Rich-text fields lose blank lines on a naive round trip. Always send them through `normalizeMessageHtml` (`<p></p>` → `<p><br></p>`). For anything that edits existing content, dry-run through the site's preview first, then compare the rendered result after saving.

**Site quirks**

- A failed login returns `status: "ok"` with the login form re-rendered; the error is inside `html.content`.
- The avatar upload reply has no `status` field.
- Toggles (follow, ignore, bookmark) return `switchKey`, which names the _next_ action.
- Banner removal uses `delete_banner=1`. There's no avatar removal.
- Thread search needs `search_type=post` alongside `c[thread]`.
- Changing the email changes the email login address immediately (usernames keep working) and puts the account into "awaiting confirmation".
- You can only review a resource after downloading it.
- Members can't delete their posts or their media comments.

## Adding an endpoint

1. Find the form or route (`docs/site-map.md`, or `scripts/survey-site.ts`), and save a scrubbed fixture.
2. Write the parser and its test against the fixture first.
3. Add the method on `db.request()`. Set `idempotent` correctly, write an `action` phrase for error messages, and add a `verify` function for non-idempotent writes that can be checked (without one, an uncertain failure throws `outcome: 'unknown'`).
4. Add a mock-site test, and, with approval, a live check. Update `docs/site-map.md`, the README API table and the changelog.

## Brand (standing rule)

Names and wording follow `scubatalk-app/design/brand/BRAND.md` (https://github.com/majani-plus/scubatalk-app/blob/main/design/brand/BRAND.md). In short: **ScubaTalk** (one word, never "Scuba Talk"), **ScubaTalk SDK** (package `scubatalk-sdk`), **ScubaBoard** (never "Scuba Board"), **Majani Plus** (legal pages: Majani Plus for Wholesale and Retail Trade LLC). Lowercase `scubatalk` only in identifiers. Always say the app is unofficial and not affiliated with ScubaBoard.
