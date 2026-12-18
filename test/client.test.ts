// Resource API against saved pages and replies, through the fake site.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isScubaTalkError, markdownToHtml, ScubaTalk } from '../src/index.ts';
import { createMockSite, type MockRoute, page, reply } from '../src/testing.ts';

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const BASE = 'https://scubaboard.com/community';
const token = ['GET', '/misc/style', () => reply.html(page())] as MockRoute;
const make = (routes: MockRoute[], opts = {}) => {
  const site = createMockSite([token, ...routes]);
  return { site, db: new ScubaTalk({ fetch: site.fetch, minIntervalMs: 100, ...opts }) };
};

test('threads.newPosts: posts after a date, the next date, and whether some were left out', async () => {
  const saved = JSON.parse(fx('new-posts.json'));
  const { site, db } = make([
    ['GET', /^\/threads\/672070\/new-posts\?after=1796000000/, () => reply.json(saved)],
    [
      'GET',
      /^\/threads\/672070\/new-posts\?after=1796449261/,
      () => reply.json({ status: 'ok', html: { content: '\n\n' }, lastDate: null }),
    ],
  ]);
  const fresh = await db.threads.newPosts(672070, 1796000000.7, { priority: 'low' });
  assert.deepEqual(
    fresh.items.map((x) => x.id),
    [10860875, 10861824, 10864101],
  );
  assert.equal(fresh.lastDate, 1796449261);
  assert.equal(fresh.more, true);
  assert.equal(site.calls('GET', /new-posts/)[0].headers.get('x-requested-with'), 'XMLHttpRequest');
  assert.deepEqual(await db.threads.newPosts(672070, fresh.lastDate!), { items: [], more: false });
  await assert.rejects(db.threads.newPosts(672070, 0), (e) => isScubaTalkError(e) && e.code === 'CONFIG');
});

test('login: JSON-mode post, cookies kept and scoped, user and token picked up', async () => {
  const { site, db } = make([
    [
      'POST',
      '/login/login',
      () =>
        reply.json(
          { status: 'ok', redirect: `${BASE}/`, visitor: { conversations_unread: '2', alerts_unviewed: '5', total_unread: '7' } },
          {
            cookies: [
              'xf_user=1%2Csecret; expires=Mon, 29 Nov 2099 09:54:59 GMT; path=/; secure; HttpOnly',
              'xf_session=sess; path=/; secure; HttpOnly',
            ],
          },
        ),
    ],
    ['GET', '/', () => reply.html(fx('thread.html'))],
  ]);
  const sessions: string[] = [];
  db.on('session', (e) => sessions.push(e.type));
  assert.deepEqual(await db.auth.login('diver', 'hunter2'), { status: 'ok' });
  assert.equal(db.loggedIn, true);
  assert.equal(db.user?.id, 1003);
  assert.deepEqual(db.visitor, { conversationsUnread: 2, alertsUnviewed: 5, totalUnread: 7 });
  assert.deepEqual(Object.keys(db.cookies).sort(), ['xf_session', 'xf_user']);
  assert.deepEqual(sessions, ['login']);

  const post = site.calls('POST', '/login/login')[0];
  assert.equal(post.headers.get('x-requested-with'), 'XMLHttpRequest');
  const body = await post.formData();
  assert.equal(body.get('login'), 'diver');
  assert.equal(body.get('_xfResponseType'), 'json');
  assert.equal(body.get('_xfToken'), '1700000000,00000000000000000000000000000000');
  assert.match(site.calls('GET', '/').at(-1)!.headers.get('cookie')!, /xf_user=1%2Csecret; xf_session=sess/);
});

test('login: wrong password is INVALID_CREDENTIALS with the site wording', async () => {
  const { db } = make([['POST', '/login/login', () => reply.xfError('Incorrect password. Please try again.')]]);
  await assert.rejects(db.auth.login('diver', 'bad'), (e: unknown) => {
    assert.ok(isScubaTalkError(e, 'INVALID_CREDENTIALS'));
    assert.equal(e.message, "Couldn't log in: incorrect password. Please try again.");
    assert.deepEqual(e.details, ['Incorrect password. Please try again.']);
    return true;
  });
});

test('login: wrong password re-rendered inside an "ok" reply is still INVALID_CREDENTIALS', async () => {
  const { db } = make([
    [
      'POST',
      '/login/login',
      () =>
        reply.json({
          status: 'ok',
          html: {
            content: '<div class="blockMessage blockMessage--error">Incorrect password. Please try again.</div><form></form>',
            title: 'Log in',
          },
        }),
    ],
  ]);
  await assert.rejects(
    db.auth.login('diver', 'bad'),
    (e: unknown) => isScubaTalkError(e, 'INVALID_CREDENTIALS') && e.message === "Couldn't log in: incorrect password. Please try again.",
  );
});

test('login: two-step accounts report providers, then verify', async () => {
  const { site, db } = make([
    ['POST', '/login/login', () => reply.json({ status: 'ok', redirect: `${BASE}/login/two-step?_xfRedirect=x&remember=1` })],
    ['GET', /^\/login\/two-step/, () => reply.html(page({ body: '<a href="?provider=totp">App</a><a href="?provider=email">Email</a>' }))],
    ['POST', '/login/two-step', () => reply.json({ status: 'ok', redirect: `${BASE}/` })],
    ['GET', '/', () => reply.html(page({ loggedIn: true }))],
  ]);
  assert.deepEqual(await db.auth.login('diver', 'pw'), { status: 'two-step', providers: ['totp', 'email'] });
  await db.auth.loginTwoStep('123456', 'totp');
  const body = await site.calls('POST', '/login/two-step')[0].formData();
  assert.equal(body.get('code'), '123456');
  assert.equal(body.get('provider'), 'totp');
  assert.equal(db.loggedIn, true);
});

test('session store: restored on first request, saved on change, cleared on logout', async () => {
  let saved: Record<string, string> | undefined = { xf_user: 'restored' };
  const store = {
    load: () => saved,
    save: (c: Record<string, string>) => {
      saved = c;
    },
    clear: () => {
      saved = undefined;
    },
  };
  const { site, db } = make(
    [
      [
        'GET',
        '/',
        (r) => reply.html(page({ loggedIn: r.headers.get('cookie')?.includes('xf_user') }), { cookies: ['xf_session=s2; path=/'] }),
      ],
      ['GET', /^\/logout\//, () => reply.redirect(`${BASE}/`, 303, ['xf_user=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/'])],
    ],
    { session: store },
  );
  await db.page('/');
  assert.equal(db.loggedIn, true);
  assert.match(site.requests[0].headers.get('cookie')!, /xf_user=restored/);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(saved, { xf_user: 'restored', xf_session: 's2' });
  await db.auth.logout();
  assert.equal(db.loggedIn, false);
  assert.equal(saved, undefined);
});

test('browse: forums, forum, thread, permalink focus, search', async () => {
  const { db } = make([
    ['GET', '/forums/', () => reply.html(fx('forum-list.html'))],
    ['GET', '/forums/265/', () => reply.redirect(`${BASE}/forums/feedback.265/`, 301)],
    ['GET', '/forums/feedback.265/', () => reply.html(fx('forum.html'))],
    ['GET', '/posts/10859737/', () => reply.redirect(`${BASE}/threads/gas.672070/post-10859737`, 301)],
    ['GET', '/threads/gas.672070/post-10859737', () => reply.html(fx('thread.html'))],
    ['POST', '/search/search', () => reply.json({ status: 'ok', redirect: `${BASE}/search/56262071/?q=nitrox&o=relevance` })],
    ['GET', /^\/search\/56262071\//, () => reply.html(fx('search.html'))],
  ]);
  assert.ok((await db.forums.list()).length > 5);
  assert.equal((await db.forums.get(265)).title, 'Feedback');
  const t = await db.posts.get(10859737);
  assert.equal(t.id, 672070);
  assert.equal(t.focusPostId, 10859737);
  const s = await db.search.query('nitrox', { forumIds: [94] });
  assert.equal(s.searchId, 56262071);
  assert.equal(s.items.length, 20);
});

test('reply: rendered post, or id from redirect; blank lines normalized', async () => {
  let withHtml = true;
  const { site, db } = make([
    [
      'POST',
      '/threads/672070/add-reply',
      () =>
        reply.json(withHtml ? JSON.parse(fx('add-reply.json')) : { status: 'ok', redirect: `${BASE}/threads/gas.672070/post-10860875` }),
    ],
  ]);
  const a = await db.threads.reply(672070, '<p>hi</p><p></p><p>there</p>');
  assert.equal(a.postId, a.posts[0].id);
  assert.equal(
    (await site.calls('POST', '/threads/672070/add-reply')[0].formData()).get('message_html'),
    '<p>hi</p><p><br></p><p>there</p>',
  );
  withHtml = false;
  assert.deepEqual(await db.threads.reply(672070, '<p>hi</p>'), { postId: 10860875, posts: [] });
});

test('reply: BBCode typed in Markdown is sent as text, brackets intact (quotes as &quot;)', async () => {
  const { site, db } = make([['POST', '/threads/672070/add-reply', () => reply.json(JSON.parse(fx('add-reply.json')))]]);
  await db.threads.reply(672070, markdownToHtml('[QUOTE="Bob, post: 10859737, member: 1003"]\nnitrox\n[/QUOTE]\n\nAgreed.'));
  // Pins what the SDK sends. Whether XenForo turns BBCode typed into editor HTML into a quote isn't checked live;
  // the app sends quotes as `<blockquote data-quote …>` instead (verified through the site's preview).
  assert.equal(
    (await site.calls('POST', '/threads/672070/add-reply')[0].formData()).get('message_html'),
    '<p>[QUOTE=&quot;Bob, post: 10859737, member: 1003&quot;]<br>nitrox<br>[/QUOTE]</p><p><br></p><p>Agreed.</p>',
  );
});

test('react, edit form, edit, follow reads the state and toggles only when needed', async () => {
  let following = false;
  let shown: boolean | undefined; // what the profile page says, when it's stale
  const profile = () =>
    `<div class="memberHeader"><span class="memberHeader-name"><a class="username" data-user-id="1022">ann</a></span>` +
    `<a href="/community/members/ann.1022/follow" data-xf-click="switch" data-sk-follow="Follow" data-sk-unfollow="Unfollow">` +
    `<span class="button-text">${(shown ?? following) ? 'Unfollow' : 'Follow'}</span></a></div>`;
  const { site, db } = make([
    ['GET', '/members/1022/', () => reply.html(profile())],
    ['POST', '/posts/10860010/react', () => reply.json(JSON.parse(fx('react.json')))],
    ['GET', /^\/posts\/10860871\/edit\?/, () => reply.json(JSON.parse(fx('edit-form.json')))],
    ['POST', '/posts/10860871/edit', () => reply.json(JSON.parse(fx('edit-save.json')))],
    [
      'POST',
      '/members/1022/follow',
      () => {
        following = !following;
        return reply.json({ status: 'ok', switchKey: following ? 'unfollow' : 'follow' });
      },
    ],
  ]);
  assert.deepEqual(await db.posts.react(10860010, 1), { reactionId: 1 });
  assert.match((await db.posts.editForm(10860871)).messageHtml!, /Turtle for the chart/);
  assert.equal((await db.posts.edit(10860871, '<p>x</p>'))?.id, 10860871);
  await db.members.follow(1022);
  await db.members.follow(1022); // already following: no request, so no second "followed you" alert
  assert.equal(following, true);
  assert.equal(site.calls('POST', '/members/1022/follow').length, 1);
  await db.members.unfollow(1022);
  await db.members.unfollow(1022);
  assert.equal(following, false);
  assert.equal(site.calls('POST', '/members/1022/follow').length, 2);
  // Changed on another device between the read and the toggle: one more toggle lands on the requested state.
  following = true;
  shown = false;
  await db.members.follow(1022);
  assert.equal(following, true);
  assert.equal(site.calls('POST', '/members/1022/follow').length, 4);
});

test('attachments: upload into a form, inline markup, delete', async () => {
  const { site, db } = make([
    [
      'POST',
      /^\/attachments\/upload\?type=post/,
      async (r) => {
        const f = await r.formData();
        return f.get('delete')
          ? reply.json({ status: 'ok', delete: f.get('delete') })
          : reply.json({
              status: 'ok',
              attachment: {
                attachment_id: 9,
                filename: 'a.png',
                link: '/community/attachments/a-png.9/',
                thumbnail_url: '/t.jpg',
                width: 4,
                height: 4,
              },
            });
      },
    ],
  ]);
  const form = { attachmentHash: 'h', attachmentHashCombined: '{"type":"post","context":{"thread_id":5},"hash":"h"}', prefixes: [] };
  const a = await db.attachments.upload(form, new Blob(['x'], { type: 'image/png' }), 'a.png');
  assert.equal(a.id, 9);
  assert.equal(a.url, `${BASE}/attachments/a-png.9/`);
  assert.match(db.attachments.inlineHtml(a), /data-attachment="full:9"/);
  assert.match(site.requests.at(-1)!.url, /context%5Bthread_id%5D=5/);
  await db.attachments.delete(form, 9);
});

// The reply's `avatars` are rendered snippets by size, not URLs (shape from a live upload, anonymised).
const avatarHtml = (size: string, img: string) =>
  `<a href="/community/members/member7.1007/" class="avatar avatar--${size}" data-user-id="1007" data-xf-init="member-tooltip">\n\t\t\t${img} \n\t\t</a>`;

test('avatar upload reads the reply without a status field; image URLs come out of the avatar snippets', async () => {
  const { db } = make([
    [
      'POST',
      '/account/avatar',
      () =>
        reply.json({
          userId: 1007,
          avatars: {
            o: avatarHtml('o', '<img src="/community/data/avatars/o/1/1007.jpg?5" alt="member7" width="384" height="384" />'),
            m: avatarHtml(
              'm',
              '<img src="/community/data/avatars/m/1/1007.jpg?5" srcset="/community/data/avatars/l/1/1007.jpg?5 2x" alt="member7" />',
            ),
            l: avatarHtml(
              'l',
              '<img srcset="/community/data/avatars/l/1/1007.jpg?5 1x, /community/data/avatars/h/1/1007.jpg?5 2x" alt="member7" />',
            ),
            h: avatarHtml('h', '<img src="javascript:alert(1)" alt="member7" />'),
            s: '<span class="avatar avatar--s avatar--default avatar--default--dynamic" data-user-id="1007"><span class="avatar-u1007-s" role="img" aria-label="member7">M</span></span>',
          },
          cropX: 35,
          cropY: 0,
        }),
    ],
  ]);
  const r = await db.account.uploadAvatar(new Blob(['x'], { type: 'image/jpeg' }), 'me.jpg', { cropX: 35 });
  assert.deepEqual(r.urls, {
    o: `${BASE}/data/avatars/o/1/1007.jpg?5`,
    m: `${BASE}/data/avatars/m/1/1007.jpg?5`,
    // No src: the largest srcset entry.
    l: `${BASE}/data/avatars/h/1/1007.jpg?5`,
  });
  assert.equal(r.cropX, 35);
});

test('platform cookie mode leaves cookies and redirects to the runtime', async () => {
  const site = createMockSite([['GET', '/forums/', () => reply.html(fx('forum-list.html'))]]);
  const db = new ScubaTalk({ fetch: site.fetch, cookieMode: 'platform', cookies: { xf_user: 'x' }, minIntervalMs: 100 });
  await db.forums.list();
  assert.equal(site.requests[0].headers.get('cookie'), null);
  assert.equal(site.requests[0].redirect, 'follow');
});

test('asFile passes an expo-file-system File through and names plain Blobs', async () => {
  const { asFile } = await import('../src/resources.ts');
  const native = Object.assign(new Blob(['x'], { type: 'image/jpeg' }), {
    uri: 'file:///cache/photo.jpg',
    name: 'photo.jpg',
    bytes: async () => new Uint8Array([120]),
  });
  assert.equal(asFile(native, 'other.jpg'), native);
  const named = asFile(new Blob(['x'], { type: 'image/png' }), 'a.png') as File;
  assert.equal(named.name, 'a.png');
  assert.equal(named.type, 'image/png');
});

test('members.about: AJAX About tab parsed into profile fields', async () => {
  const { db } = make([['GET', '/members/1184/about', () => reply.json({ status: 'ok', html: { content: fx('member-about.html') } })]]);
  const { fields } = await db.members.about(1184);
  assert.equal(fields['Dive Classification'], 'Experienced Diver');
  assert.equal(fields['Direct message'], undefined);
});

test('accountStatus follows the notices on pages seen while logged in', async () => {
  const { db } = make([['GET', '/forums/', () => reply.html(fx('notices-awaiting-approval.html'))]]);
  const seen: string[] = [];
  db.on('account-status', (s) => seen.push(s.state));
  await db.page('/forums/');
  assert.equal(db.accountStatus.state, 'awaiting-approval');
  assert.deepEqual(seen, ['awaiting-approval']);
});
