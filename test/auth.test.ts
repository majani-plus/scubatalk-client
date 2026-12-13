// Two-step setup/login, web-view session handoff (sign-up, password reset), polls.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isScubaTalkError, parseThread, ScubaTalk } from '../src/index.ts';
import { createMockSite, type MockRoute, page, reply } from '../src/testing.ts';

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const BASE = 'https://scubaboard.com/community';
const token: MockRoute = ['GET', '/misc/style', () => reply.html(page({ loggedIn: true }))];
const make = (routes: MockRoute[], opts = {}) => {
  const site = createMockSite([token, ...routes]);
  return { site, db: new ScubaTalk({ fetch: site.fetch, minIntervalMs: 100, timing: { sleep: async () => {} }, ...opts }) };
};

test('two-step: status asks for the password first, then lists methods', async () => {
  let confirmed = false;
  const { site, db } = make([
    [
      'GET',
      '/account/two-step',
      () =>
        reply.html(
          confirmed
            ? fx('account-two-step.html')
            : page({
                loggedIn: true,
                body: '<form action="/community/login/password-confirm" method="post"><input name="password"></form>',
              }),
        ),
    ],
    [
      'POST',
      '/login/password-confirm',
      () => {
        confirmed = true;
        return reply.json({ status: 'ok', redirect: `${BASE}/account/two-step` });
      },
    ],
  ]);
  await assert.rejects(db.account.twoStep.status(), (e: unknown) => isScubaTalkError(e, 'AUTH_REQUIRED'));
  const methods = await db.account.twoStep.status('pw');
  assert.deepEqual(
    methods.map((m) => [m.id, m.enabled]),
    [
      ['totp', false],
      ['email', false],
    ],
  );
  assert.equal((await site.calls('POST', '/login/password-confirm')[0].formData()).get('password'), 'pw');
});

test('two-step: TOTP setup returns the secret, enable maps a wrong code to TWO_STEP_FAILED', async () => {
  let attempt = 0;
  const { db } = make([
    ['GET', '/account/two-step', () => reply.html(fx('account-two-step.html'))],
    [
      'POST',
      '/account/two-step/totp/enable',
      async (r) => {
        const f = await r.formData();
        if (!f.get('code'))
          return reply.json({
            status: 'ok',
            html: {
              content:
                '<p>Alternatively, enter the secret: JBSWY3DPEHPK3PXP</p><form><input name="code"><input type="hidden" name="step" value="confirm"></form>',
            },
          });
        attempt++;
        return attempt === 1
          ? reply.xfError('Two factor authentication value could not be confirmed. Please try again.')
          : reply.json({ status: 'ok', redirect: `${BASE}/account/two-step` });
      },
    ],
    [
      'GET',
      '/account/two-step/backup/manage',
      () => reply.html(page({ loggedIn: true, body: '<ul><li>1234 5678</li><li>8765 4321</li></ul>' })),
    ],
  ]);
  const setup = await db.account.twoStep.setupTotp();
  assert.equal(setup.secret, 'JBSWY3DPEHPK3PXP');
  assert.match(setup.otpauthUrl, /^otpauth:\/\/totp\/.+secret=JBSWY3DPEHPK3PXP&issuer=ScubaBoard$/);
  await assert.rejects(db.account.twoStep.enableTotp('000000'), (e: unknown) => isScubaTalkError(e, 'TWO_STEP_FAILED'));
  assert.deepEqual((await db.account.twoStep.enableTotp('123456')).backupCodes, ['1234 5678', '8765 4321']);
});

test('two-step login: wrong code is TWO_STEP_FAILED', async () => {
  const { db } = make([
    ['POST', '/login/login', () => reply.json({ status: 'ok', redirect: `${BASE}/login/two-step?_xfRedirect=x&remember=1` })],
    [
      'GET',
      /^\/login\/two-step/,
      () => reply.html(page({ body: '<a href="?provider=totp">App</a><a href="?provider=backup">Backup</a>' })),
    ],
    ['POST', '/login/two-step', () => reply.xfError('Two factor authentication value could not be confirmed. Please try again.')],
  ]);
  assert.deepEqual(await db.auth.login('a', 'b'), { status: 'two-step', providers: ['totp', 'backup'] });
  await assert.rejects(db.auth.loginTwoStep('000000', 'totp'), (e: unknown) => isScubaTalkError(e, 'TWO_STEP_FAILED'));
});

test('sign-up / password reset: web-view URLs, completion check, session handoff', async () => {
  const { site, db } = make([
    [
      'GET',
      '/',
      (r) => reply.html(page({ loggedIn: !!r.headers.get('cookie')?.includes('xf_user=abc'), user: { id: 9, name: 'newdiver' } })),
    ],
  ]);
  assert.equal(db.auth.registerUrl, `${BASE}/register/`);
  assert.equal(db.auth.lostPasswordUrl, `${BASE}/lost-password/`);
  assert.equal(db.auth.isWebAuthDone(`${BASE}/register/`), false);
  assert.equal(db.auth.isWebAuthDone(`${BASE}/register/register`), false);
  assert.equal(db.auth.isWebAuthDone(`${BASE}/`), true);
  assert.equal(db.auth.isWebAuthDone('https://evil.example/community/'), false);
  await assert.rejects(db.auth.adoptSession('xf_session=nope'), (e: unknown) => isScubaTalkError(e, 'AUTH_REQUIRED'));
  const user = await db.auth.adoptSession('xf_user=abc; xf_session=s1');
  assert.deepEqual([user.id, user.name, db.loggedIn], [9, 'newdiver', true]);
  assert.match(site.requests.at(-1)!.headers.get('cookie')!, /xf_user=abc/);
});

test('polls: parsed from the thread, results, vote request', async () => {
  const { site, db } = make([
    ['GET', '/threads/529651/', () => reply.html(fx('poll-thread.html'))],
    ['GET', /^\/threads\/529651\/poll\/results\?/, () => reply.json(JSON.parse(fx('poll-results.json')))],
    ['POST', '/threads/529651/poll/vote', () => reply.json({ status: 'ok', redirect: `${BASE}/threads/x.529651/` })],
  ]);
  const t = await db.threads.get(529651);
  assert.equal(t.poll?.question, 'What is your average RMV?');
  assert.equal(t.poll?.multiple, false);
  assert.equal(t.poll?.canVote, true);
  assert.equal(t.poll?.responses.length, 9);
  assert.deepEqual(t.poll?.responses[3], { id: 14602, text: '0.5-0.59 cu ft/min, 14.2-16.9 l/min' });
  const results = await db.threads.pollResults(529651);
  assert.equal(results.length, 9);
  assert.equal(
    results.reduce((a, r) => a + r.votes, 0),
    1104,
  );
  await db.threads.vote(529651, [14602]);
  assert.deepEqual((await site.calls('POST', '/threads/529651/poll/vote')[0].formData()).getAll('responses[]'), ['14602']);
});

test('polls: after voting, the thread shows results with your choice flagged', () => {
  const t = parseThread(fx('poll-thread-voted.html'));
  assert.equal(t.poll?.canVote, false);
  assert.equal(t.poll?.results?.length, 9);
  assert.deepEqual(
    t.poll?.results?.filter((r) => r.voted).map((r) => r.text),
    ['0.5-0.59 cu ft/min, 14.2-16.9 l/min'],
  );
});

test('two-step login reports the method the screen opened with; requestTwoStepCode switches it', async () => {
  const { site, db } = make([
    ['POST', '/login/login', () => reply.json({ status: 'ok', redirect: `${BASE}/login/two-step?_xfRedirect=x&remember=1` })],
    [
      'GET',
      /^\/login\/two-step/,
      () =>
        reply.html(page({ body: '<form><input type="hidden" name="provider" value="email"></form><a href="?provider=backup">Backup</a>' })),
    ],
  ]);
  assert.deepEqual(await db.auth.login('a', 'b'), { status: 'two-step', providers: ['backup', 'email'], current: 'email' });
  await db.auth.requestTwoStepCode('backup');
  assert.match(site.requests.at(-1)!.url, /\/login\/two-step\?_xfRedirect=x&remember=1&provider=backup$/);
  await assert.rejects(make([]).db.auth.requestTwoStepCode('email'), (e: unknown) => isScubaTalkError(e, 'CONFIG'));
});

test('email change reports the confirmation state; resend; banner remove sends delete_banner', async () => {
  let pending = false;
  const notice = () =>
    pending
      ? '<ul class="notices"><li class="notice"><div class="notice-content">Your account is currently awaiting confirmation. Confirmation was sent to new@example.com. <br> <a href="/community/account-confirmation/resend">Resend confirmation email</a></div></li></ul>'
      : '';
  const { site, db } = make([
    [
      'POST',
      '/account/email',
      () => {
        pending = true;
        return reply.json({ status: 'ok', message: 'Your changes have been saved.' });
      },
    ],
    ['GET', '/account/account-details', () => reply.html(page({ loggedIn: true, body: notice() }))],
    ['POST', '/account-confirmation/resend', () => reply.json({ status: 'ok' })],
    ['POST', '/account/banner', () => reply.json({ userId: 1, banners: {} })],
  ]);
  assert.deepEqual(await db.account.confirmationStatus(), { pending: false });
  assert.deepEqual(await db.account.changeEmail('new@example.com', 'pw'), { confirmationRequired: true });
  assert.deepEqual(await db.account.confirmationStatus(), { pending: true, sentTo: 'new@example.com' });
  await db.account.resendConfirmation();
  await db.account.removeBanner();
  assert.equal((await site.calls('POST', '/account/banner')[0].formData()).get('delete_banner'), '1');
});
