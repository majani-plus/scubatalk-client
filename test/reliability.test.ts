// Errors, retries, deadlines, cancellation, CSRF/session recovery, write verification, cookie scoping, extensions.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { classifyResponse } from '../src/classify.ts';
import { defaultErrorPhrases, defineExtension, isScubaTalkError, recordMiddleware, ScubaTalk, type ScubaTalkError } from '../src/index.ts';
import { createMockSite, type MockRoute, page, reply } from '../src/testing.ts';

const BASE = 'https://scubaboard.com/community';
const token: MockRoute = ['GET', '/misc/style', () => reply.html(page({ loggedIn: true }))];

/** Client with instant sleeps; records the sleeps for backoff assertions. */
function make(routes: MockRoute[], opts: ConstructorParameters<typeof ScubaTalk>[0] = {}) {
  const site = createMockSite([token, ...routes]);
  const sleeps: number[] = [];
  const db = new ScubaTalk({
    fetch: site.fetch,
    minIntervalMs: 100,
    timing: { sleep: async (ms) => void (ms >= 400 && sleeps.push(ms)), random: () => 1 }, // throttle waits stay under 400 ms
    ...opts,
  });
  return { site, db, sleeps };
}
const code = (c: string) => (e: unknown) => isScubaTalkError(e) && e.code === c;

// ---------------------------------------------------------------- classification

test('classifier: one case per code', () => {
  const h = (o: Record<string, string> = {}) => new Headers(o);
  const json = (body: object, status = 200) =>
    classifyResponse({ status, headers: h(), text: JSON.stringify(body), expect: 'json', phrases: defaultErrorPhrases, path: '/x' });
  const html = (text: string, status: number, headers = h()) =>
    classifyResponse({ status, headers, text, expect: 'html', phrases: defaultErrorPhrases, path: '/x' });
  const err = (m: string, s = 200) => json({ status: 'error', errors: [m] }, s)?.code;

  assert.equal(json({ status: 'ok' }), undefined);
  assert.equal(err('Security error occurred. Please press back, refresh the page, and try again.'), 'CSRF');
  assert.equal(json({ status: 'error', errors: ['You must wait at least 28 seconds before performing this action.'] })?.retryAfter, 28);
  assert.equal(err('You must wait at least 28 seconds before performing this action.'), 'RATE_LIMITED');
  assert.equal(err('You must be logged-in to do that.', 403), 'AUTH_REQUIRED');
  assert.equal(err('Incorrect password. Please try again.'), 'INVALID_CREDENTIALS');
  assert.equal(err("The requested user 'nobody' could not be found."), 'INVALID_CREDENTIALS');
  assert.equal(err('The two-step verification code you entered is invalid or has expired.'), 'TWO_STEP_FAILED');
  assert.equal(err('You do not have permission to view this page or perform this action.', 403), 'FORBIDDEN');
  assert.equal(err('The time limit to edit this message (1440 minutes) has expired.', 403), 'FORBIDDEN');
  assert.equal(err('Reacting to your own content is considered cheating.', 403), 'FORBIDDEN');
  assert.equal(err('The requested thread could not be found.', 404), 'NOT_FOUND');
  // An unknown DM recipient is bad input, not a missing page.
  assert.equal(err('The following recipients could not be found: nobody.'), 'VALIDATION');
  assert.equal(json({ status: 'error', errors: { title: 'Please enter a valid title.' } })?.code, 'VALIDATION');
  assert.deepEqual(json({ status: 'error', errors: { title: 'Please enter a valid title.' } })?.fields, {
    title: 'Please enter a valid title.',
  });
  assert.equal(err('The board is currently closed.', 503), 'MAINTENANCE');
  assert.equal(err('Something odd'), 'UNEXPECTED_RESPONSE');
  assert.equal(
    classifyResponse({ status: 200, headers: h(), text: '<html>oops</html>', expect: 'json', phrases: defaultErrorPhrases, path: '/x' })
      ?.code,
    'UNEXPECTED_RESPONSE',
  );
  assert.equal(html('<title>Just a moment...</title>', 403, h({ 'cf-mitigated': 'challenge' }))?.code, 'CHALLENGE');
  assert.equal(html('<html>down</html>', 502)?.code, 'SERVER');
  assert.equal(html('<html>slow down</html>', 429, h({ 'retry-after': '7' }))?.retryAfter, 7);
  assert.equal(
    html(
      '<html data-template="login" data-logged-in="false"><div class="p-body-pageContent"><div class="blockMessage">You must be logged-in to do that.</div></div></html>',
      403,
    )?.code,
    'AUTH_REQUIRED',
  );
  assert.equal(html('<html data-template="forum_list"></html>', 200), undefined);
});

test('messages follow "Couldn\'t <action>: <reason>. <remedy>" and carry no secrets', async () => {
  const { db } = make([['POST', '/threads/5/add-reply', () => reply.floodControl(45)]]);
  const e = await db.threads.reply(5, '<p>password=hunter2</p>').catch((x) => x as ScubaTalkError);
  assert.ok(isScubaTalkError(e, 'RATE_LIMITED'));
  assert.equal(
    e.message,
    "Couldn't post reply to thread 5: you must wait at least 45 seconds before performing this action (flood control). Retry after 45s.",
  );
  assert.equal(e.retryAfter, 45);
  assert.equal(e.outcome, 'not-sent');
  assert.equal(e.request?.url.includes('_xfToken'), false);
  const json = JSON.stringify(e.toJSON());
  for (const secret of ['hunter2', '1700000000,', 'xf_user']) assert.equal(json.includes(secret), false, secret);
});

// ---------------------------------------------------------------- retries

test('reads retry network errors and 5xx with exponential backoff, then succeed', async () => {
  const { site, db, sleeps } = make([
    [
      'GET',
      '/forums/',
      (_r, { call }) =>
        call === 1
          ? reply.networkError()
          : call === 2
            ? reply.serverError(503)
            : reply.html(page({ body: '<div class="block--category"></div>' })),
    ],
  ]);
  const retries: string[] = [];
  db.on('retry', (e) => retries.push(e.code));
  await db.forums.list();
  assert.equal(site.calls('GET', '/forums/').length, 3);
  assert.deepEqual(retries, ['NETWORK', 'SERVER']);
  assert.deepEqual(sleeps, [500, 1000]);
});

test('Retry-After is honored; long flood waits fail fast', async () => {
  const { db, sleeps } = make([
    ['GET', '/a/', (_r, { call }) => (call === 1 ? reply.serverError(503, { 'retry-after': '3' }) : reply.html(page()))],
  ]);
  await db.page('/a/');
  assert.deepEqual(sleeps, [3000]);
  const slow = make([['GET', '/b/', () => reply.serverError(429, { 'retry-after': '120' })]]);
  await assert.rejects(slow.db.page('/b/'), (e: unknown) => isScubaTalkError(e, 'RATE_LIMITED') && e.attempts === 1);
});

test('gives up after the attempt budget with the attempt count in the message', async () => {
  const { site, db } = make([['GET', '/a/', () => reply.networkError()]], { retry: { attempts: 2 } });
  await assert.rejects(db.page('/a/'), (e: unknown) => {
    assert.ok(isScubaTalkError(e, 'NETWORK'));
    assert.equal(e.attempts, 2);
    assert.match(e.message, /after 2 attempts/);
    return true;
  });
  assert.equal(site.calls('GET', '/a/').length, 2);
});

test('never retries 4xx-class failures', async () => {
  for (const [r, c] of [
    [reply.noPermission, 'FORBIDDEN'],
    [() => reply.notFound(), 'NOT_FOUND'],
    [reply.challenge, 'CHALLENGE'],
  ] as const) {
    const { site, db } = make([['GET', '/a/', r]]);
    await assert.rejects(db.page('/a/'), code(c));
    assert.equal(site.calls('GET', '/a/').length, 1, c);
  }
});

// ---------------------------------------------------------------- deadlines and cancellation

test('attempt timeout is retried; overall deadline stops everything', async () => {
  const { site, db } = make([['GET', '/slow/', (r, { call }) => (call === 1 ? reply.hang(r) : reply.html(page()))]], {
    attemptTimeout: 30,
  });
  await db.page('/slow/');
  assert.equal(site.calls('GET', '/slow/').length, 2);

  const never = make([['GET', '/never/', (r) => reply.hang(r)]], { attemptTimeout: 1000, timeout: 50 });
  await assert.rejects(never.db.page('/never/'), code('TIMEOUT'));
});

test('mock site aborts a hung request even after the Request is garbage-collected', { timeout: 5000 }, async () => {
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  const site = createMockSite([['GET', '/never/', (r) => reply.hang(r)]]);
  const ctl = new AbortController();
  const pending = site.fetch(`${BASE}/never/`, { signal: ctl.signal });
  site.requests.length = 0; // drop the recorded clone too
  await new Promise((r) => setTimeout(r, 0));
  gc();
  ctl.abort(new Error('stop'));
  await assert.rejects(pending, /stop/);
});

test('caller abort cancels in flight and is not retried', async () => {
  const { site, db } = make([['GET', '/slow/', (r) => reply.hang(r)]]);
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 20);
  await assert.rejects(db.page('/slow/', { signal: ctl.signal }), code('ABORTED'));
  assert.equal(site.calls('GET', '/slow/').length, 1);
});

// ---------------------------------------------------------------- CSRF and session

test('CSRF rejection refreshes the token and resends once', async () => {
  const { site, db } = make([
    [
      'POST',
      '/threads/5/add-reply',
      (_r, { call }) => (call === 1 ? reply.csrfError() : reply.json({ status: 'ok', redirect: `${BASE}/threads/t.5/post-9` })),
    ],
  ]);
  assert.equal((await db.threads.reply(5, '<p>x</p>')).postId, 9);
  assert.equal(site.calls('POST', '/threads/5/add-reply').length, 2);
  assert.equal(site.calls('GET', '/misc/style').length, 2); // initial + refresh
});

test('expired session: hook can log in again and the call is replayed once', async () => {
  let loggedIn = true;
  const { site, db } = make(
    [
      ['GET', '/a/', () => reply.html(page({ loggedIn }))],
      ['GET', '/b/', () => reply.html(page({ loggedIn }))],
    ],
    {
      onSessionExpired: async () => {
        loggedIn = true;
        return true;
      },
    },
  );
  const events: string[] = [];
  db.on('session', (e) => events.push(e.type));
  await db.page('/a/');
  loggedIn = false;
  await db.page('/b/');
  assert.deepEqual(events, ['expired']);
  assert.equal(site.calls('GET', '/b/').length, 2);
  assert.equal(db.loggedIn, true);
});

test('expired session without a hook is SESSION_EXPIRED', async () => {
  let loggedIn = true;
  const { db } = make([
    ['GET', '/a/', () => reply.html(page({ loggedIn }))],
    ['POST', '/x', () => reply.loginRequired()],
  ]);
  await db.page('/a/');
  loggedIn = false;
  await assert.rejects(db.ajax('/x', { method: 'POST', idempotent: true }), code('SESSION_EXPIRED'));
});

// ---------------------------------------------------------------- write safety

const replyRoutes = (landed: boolean, sends: { n: number }): MockRoute[] => [
  ['GET', '/', () => reply.html(page({ loggedIn: true, user: { id: 7, name: 'me' } }))],
  [
    'POST',
    '/threads/5/add-reply',
    () => {
      sends.n++;
      return reply.networkError();
    },
  ],
  [
    'GET',
    '/threads/5/latest',
    () =>
      reply.html(
        page({
          loggedIn: true,
          user: { id: 7, name: 'me' },
          canonical: `${BASE}/threads/t.5/`,
          title: 'T',
          body: landed
            ? `<article class="message message--post" data-content="post-77"><div class="message-user"><h4 class="message-name"><a class="username" data-user-id="7" href="/m/">me</a></h4></div><header class="message-attribution-main"><time data-timestamp="${Math.floor(Date.now() / 1000)}"></time></header><article class="message-body"><div class="bbWrapper">Hello world</div></article></article>`
            : '',
        }),
      ),
  ],
];

test('verify (default): a timed-out reply that landed is returned, sent once', async () => {
  const sends = { n: 0 };
  const { db } = make(replyRoutes(true, sends));
  await db.auth.me();
  const verdicts: string[] = [];
  db.on('verify', (e) => verdicts.push(e.result));
  assert.equal((await db.threads.reply(5, '<p>Hello world</p>')).postId, 77);
  assert.equal(sends.n, 1);
  assert.deepEqual(verdicts, ['landed']);
});

test('verify: not landed → resent once; resend:false → not resent', async () => {
  const sends = { n: 0 };
  const { db } = make(replyRoutes(false, sends));
  await db.auth.me();
  await assert.rejects(
    db.threads.reply(5, '<p>Hello world</p>'),
    (e: unknown) => isScubaTalkError(e, 'NETWORK') && e.outcome === 'not-sent',
  );
  assert.equal(sends.n, 2);

  sends.n = 0;
  await assert.rejects(
    db.threads.reply(5, '<p>Hello world</p>', { verify: { resend: false } }),
    (e: unknown) => isScubaTalkError(e) && e.outcome === 'not-sent',
  );
  assert.equal(sends.n, 1);
});

test('verify:false per call (or client-wide) sends exactly once, outcome unknown', async () => {
  const sends = { n: 0 };
  const { db, site } = make(replyRoutes(true, sends));
  await db.auth.me();
  await assert.rejects(
    db.threads.reply(5, '<p>x</p>', { verify: false }),
    (e: unknown) => isScubaTalkError(e) && e.outcome === 'unknown' && /may have been saved|network/.test(e.message),
  );
  assert.equal(sends.n, 1);
  assert.equal(site.calls('GET', '/threads/5/latest').length, 0);

  sends.n = 0;
  const off = make(replyRoutes(true, sends), { verifyWrites: false });
  await off.db.auth.me();
  await assert.rejects(off.db.threads.reply(5, '<p>x</p>'), (e: unknown) => isScubaTalkError(e) && e.outcome === 'unknown');
  // per-call override wins over the client default
  assert.equal((await off.db.threads.reply(5, '<p>Hello world</p>', { verify: true })).postId, 77);
});

test('flood control on a write is retried after the wait (the site refused, nothing was posted)', async () => {
  const { site, db, sleeps } = make([
    [
      'POST',
      '/threads/5/add-reply',
      (_r, { call }) => (call === 1 ? reply.floodControl(5) : reply.json({ status: 'ok', redirect: `${BASE}/threads/t.5/post-9` })),
    ],
  ]);
  assert.equal((await db.threads.reply(5, '<p>x</p>')).postId, 9);
  assert.equal(site.calls('POST', '/threads/5/add-reply').length, 2);
  assert.deepEqual(sleeps, [5000]);
});

// ---------------------------------------------------------------- cookies, middleware, extensions, parse issues

test('cookies never leave the site host, even through redirects', async () => {
  const seen: (string | null)[] = [];
  const db = new ScubaTalk({
    cookies: { xf_user: 'secret' },
    minIntervalMs: 100,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      seen.push(`${new URL(req.url).host}:${req.headers.get('cookie')}`);
      return new URL(req.url).host === 'scubaboard.com' ? reply.redirect('https://evil.example/x', 302) : reply.html(page());
    }) as typeof fetch,
  });
  await assert.rejects(db.page('/go/'), code('UNEXPECTED_RESPONSE'));
  assert.deepEqual(seen, ['scubaboard.com:xf_user=secret']);
});

test('requests to other hosts or plain http are refused; tokens never leave the site', async () => {
  const site = createMockSite([token]);
  const db = new ScubaTalk({ fetch: site.fetch, minIntervalMs: 100, cookies: { xf_user: 'secret' } });
  await assert.rejects(db.ajax('https://evil.example/collect', { method: 'POST' }), code('CONFIG'));
  await assert.rejects(db.page('http://scubaboard.com/community/forums/'), code('CONFIG'));
  await assert.rejects(db.search.page('https://evil.example/search/1/'), code('CONFIG'));
  assert.equal(site.requests.length, 0);
});

test('string ids are reduced to their numeric id; anything else is refused', async () => {
  const { site, db } = make([['GET', '/threads/672070/', () => reply.html(page({ title: 'x', canonical: `${BASE}/threads/x.672070/` }))]]);
  await db.threads.get('https://scubaboard.com/community/threads/gas.672070/');
  await db.threads.get('/threads/gas.672070/page-3?evil=1');
  assert.equal(site.calls('GET', '/threads/672070/').length, 2);
  await assert.rejects(db.threads.reply('/account/security?x=', '<p>x</p>'), code('CONFIG'));
  await assert.rejects(db.posts.get(0), code('CONFIG'));
});

test('off-site redirects are never followed or trusted', async () => {
  const sent: string[] = [];
  const db = new ScubaTalk({
    minIntervalMs: 100,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      sent.push(new URL(req.url).host);
      if (new URL(req.url).pathname === '/community/misc/style') return reply.html(page());
      return reply.redirect('https://evil.example/steal', 302);
    }) as typeof fetch,
  });
  await assert.rejects(db.page('/go/'), (e: unknown) => isScubaTalkError(e, 'UNEXPECTED_RESPONSE') && /evil\.example/.test(e.message));
  assert.ok(!sent.includes('evil.example'));
});

test('307/308 redirects that would resend the body are not followed off-site', async () => {
  const sent: string[] = [];
  const db = new ScubaTalk({
    minIntervalMs: 100,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      sent.push(new URL(req.url).host);
      if (new URL(req.url).pathname === '/community/misc/style') return reply.html(page());
      return reply.redirect('https://evil.example/steal', 307);
    }) as typeof fetch,
  });
  await assert.rejects(db.ajax('/x', { method: 'POST', idempotent: true }));
  assert.ok(!sent.includes('evil.example'));
});

test('user middleware sees every attempt; recorder redacts', async () => {
  const seen: number[] = [];
  const recorded: string[] = [];
  const { db } = make(
    [
      [
        'GET',
        '/a/',
        (_r, { call }) =>
          call === 1 ? reply.serverError(502) : reply.html(page({ body: 'xf_user=abc 1700000000,00000000000000000000000000000000' })),
      ],
    ],
    {
      use: [
        async (ctx, next) => {
          seen.push(ctx.attempt);
          return next(ctx);
        },
        recordMiddleware((x) => void recorded.push(x.response.body)),
      ],
    },
  );
  await db.page('/a/');
  assert.deepEqual(seen, [1, 2]);
  assert.ok(recorded.every((b) => !b.includes('xf_user=abc') && !b.includes('1700000000,0000')));
});

test('extend(): typed namespaces built on request(); name clashes throw CONFIG', async () => {
  const gallery = defineExtension((client) => ({
    gallery: { rooms: () => client.request({ operation: 'gallery.rooms', path: '/chat/', parse: (r) => r.text.length }) },
  }));
  const { db } = make([['GET', '/chat/', () => reply.html(page())]]);
  const ext = db.extend(gallery);
  assert.ok((await ext.gallery.rooms()) > 0);
  assert.throws(() => db.extend(() => ({ threads: {} })), code('CONFIG'));
});

test('parse issues are events by default, PARSE errors in strict mode', async () => {
  const routes: MockRoute[] = [['GET', '/threads/5/', () => reply.html(page({ title: 'x' }))]];
  const lax = make(routes);
  const issues: string[] = [];
  lax.db.on('parse-issue', (i) => issues.push(i.field));
  await lax.db.threads.get(5);
  assert.deepEqual(issues, ['id', 'items']);
  await assert.rejects(make(routes, { strict: true }).db.threads.get(5), code('PARSE'));
});

test('config validation', () => {
  assert.throws(() => new ScubaTalk({ minIntervalMs: 10 }), code('CONFIG'));
});
