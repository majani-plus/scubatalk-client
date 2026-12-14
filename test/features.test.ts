// Polls on new threads, thread/conversation editing, search filters, resource updates, bookmark labels, watch modes,
// avatar crop and banner position, reaction counts, chat presence: parsers against saved pages, methods against the mock site.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  isScubaTalkError,
  parseChatRoom,
  parseChatUpdate,
  parseChatUsers,
  parseConversation,
  parseReplyForm,
  parseThread,
  parseThreadList,
  ScubaTalk,
} from '../src/index.ts';
import {
  parseBookmarkForm,
  parseBookmarkLabels,
  parseBookmarks,
  parseReactionCounts,
  parseResource,
  parseResourceUpdates,
  parseSearchForm,
} from '../src/parse-site.ts';
import { createMockSite, type MockRoute, page, reply } from '../src/testing.ts';

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const BASE = 'https://scubaboard.com/community';
const me = { id: 7, name: 'me' };
const make = (routes: MockRoute[]) => {
  const site = createMockSite([['GET', '/misc/style', () => reply.html(page({ loggedIn: true, user: me }))], ...routes]);
  return { site, db: new ScubaTalk({ fetch: site.fetch, minIntervalMs: 100, timing: { sleep: async () => {} } }) };
};
const form = (r: Request) => r.formData();
const ok = () => reply.json({ status: 'ok' });
const now = () => Math.floor(Date.now() / 1000);
// A user-list row as the chat page renders it (the name is a span inside a menu button, not a link).
const chatUserRow = (id: number, name: string, status = 'active', extra = '') =>
  `<li data-user-id="${id}" data-username="${name}" data-last-active="1797181446"><a href="/community/members/${name}.${id}/" class="avatar avatar--xxs" data-user-id="${id}"><span role="img">${name[0]}</span></a><a role="button" data-xf-click="menu"><span class="username " dir="auto" data-user-id="${id}">${name}</span></a><span class="siropuChatActivityStatus" data-status="${status}" title="Last activity"></span>${extra}</li>`;

// ---------------------------------------------------------------- parsers

test('new-thread form: thread types and poll answer limit; thread and conversation permission flags', () => {
  const f = parseReplyForm(fx('new-thread-form.html'));
  assert.deepEqual(f.threadTypes, ['discussion', 'poll']);
  assert.equal(f.pollMaxResponses, 10);
  assert.equal(parseReplyForm(fx('edit-form.json')).threadTypes, undefined);

  const t = parseThread(fx('thread.html')); // the starter's own thread, past the edit window
  assert.equal(t.canEditTags, true);
  assert.equal(t.canEditTitle, undefined);
  const editable = parseThread(
    fx('thread.html').replace('</h1>', '</h1><a href="/community/threads/x.672070/edit" data-xf-click="overlay">Edit thread</a>'),
  );
  assert.equal(editable.canEditTitle, true);

  const c = parseConversation(fx('dm-view.html'));
  assert.equal(c.canInvite, undefined);
  assert.equal(c.canEdit, undefined);
  const owned = parseConversation(
    fx('dm-view.html').replace(
      '</h1>',
      '</h1><a href="/community/direct-messages/welcome-to-scubaboard.2172549/edit">Edit</a><a href="/community/direct-messages/welcome-to-scubaboard.2172549/invite">Invite</a>',
    ),
  );
  assert.deepEqual([owned.canEdit, owned.canInvite], [true, true]);
});

test('watched lists: thread email flag; reaction counts; bookmark labels and form', () => {
  const watched = parseThreadList(fx('watched-threads.html')).items;
  assert.equal(watched.filter((t) => t.watchEmail).length, 4);
  assert.ok(watched.every((t) => typeof t.watchEmail === 'boolean'));
  assert.equal(parseThreadList(fx('forum.html')).items[0].watchEmail, undefined);

  assert.deepEqual(parseReactionCounts(fx('post-reactions.html')), [{ reactionId: 1, count: 2 }]);

  const b = parseBookmarkForm(JSON.parse(fx('bookmark-form.json')).html.content);
  assert.deepEqual(b, { note: 'anchorage sand boat', labels: ['scubatalk-test'], allLabels: ['scubatalk-test'] });
  assert.deepEqual(parseBookmarkLabels(fx('bookmarks.html')), []);
  assert.equal(parseBookmarks(fx('bookmarks.html')).items[0].postId, 10859737); // from the row's Edit link
});

test('resources: updates tab, post-update permission; search form choices', () => {
  const u = parseResourceUpdates(fx('resource-updates.html')).items;
  assert.equal(u.length, 1);
  assert.equal(u[0].id, 43);
  assert.equal(u[0].title, 'Dive Kit 3.2.1 is out on the Fog Swell and Spring Fish');
  assert.equal(u[0].url, `${BASE}/resources/dive-kit.35/update/43/`);
  assert.equal(u[0].date, 1795961200);
  assert.match(u[0].html, /^Dive Kit 3\.2\.1 is now shipwreck/);
  assert.equal(parseResource(fx('resource.html')).canPostUpdate, true);
  assert.equal(parseResource(fx('resource-rated.html')).canPostUpdate, undefined);
  assert.equal(parseResource(fx('resource.html')).canEdit, true);
  // A link in someone else's description that happens to end in /edit isn't an edit permission.
  const rated = fx('resource-rated.html').replace(
    /(<div class="bbWrapper">)/,
    '$1<a href="https://docs.google.com/document/d/abc/edit">notes</a>',
  );
  assert.equal(parseResource(rated).canEdit, false);

  const s = parseSearchForm(fx('search-form.html'));
  assert.deepEqual(s.prefixes[0], { id: 47, title: 'Unknown', group: 'Accidents & Incidents' });
  assert.deepEqual(
    s.prefixes.find((p) => p.id === 44),
    { id: 44, title: 'Suggestion' },
  );
  assert.deepEqual(s.forums.slice(0, 3), [
    { id: 1169, title: 'Best of ScubaBoard', depth: 0 },
    { id: 1170, title: 'ScubaBoard Articles', depth: 1 },
    { id: 1054, title: 'ScubaBoard Articles Discussions', depth: 2 },
  ]);
  assert.deepEqual(
    s.orders.map((o) => o.value),
    ['relevance', 'date', 'replies'],
  );
  assert.deepEqual(
    s.types.map((t) => t.value),
    ['post', 'xfmg_media', 'xfmg_album', 'xfmg_comment', 'resource', 'conversation_message'],
  );
});

test('chat users: page rows (span usernames), status lines, the poll users map, inactive members dropped', () => {
  const rows = parseChatUsers(chatUserRow(5, 'ann') + chatUserRow(6, 'bo', 'idle', '<div class="siropuChatUserStatus">diving</div>'));
  assert.deepEqual(rows[0], { id: 5, name: 'ann', url: `${BASE}/members/ann.5/`, activity: 'active', lastActive: 1797181446 });
  assert.deepEqual([rows[1].activity, rows[1].status], ['idle', 'diving']);

  // The saved page had nobody in the list; put a live-shaped row in it.
  const room = parseChatRoom(fx('chat.html').replace(/(siropuChatUsers" data-room-id="1"[^>]*>)/, `$1${chatUserRow(5, 'ann')}`));
  assert.deepEqual(
    room.users.map((u) => u.name),
    ['ann'],
  );
  assert.equal(room.joined, true);

  const known = [{ id: 1001, name: 'member', url: `${BASE}/members/1001/` }];
  const u = parseChatUpdate(JSON.parse(fx('chat-update-users.json')), 1, 79788, known);
  assert.deepEqual(u.users, [{ ...known[0], activity: 'idle' }]);
  assert.deepEqual(u.joinedRooms, [1]);
  const gone = parseChatUpdate(
    {
      updateUsers: true,
      rooms: { 1: { users: { 1001: { activity: 'inactive', html: '' }, 9: { activity: 'active', html: chatUserRow(9, 'new') } } } },
    },
    1,
    0,
    known,
  );
  assert.deepEqual(
    gone.users?.map((x) => [x.id, x.activity]),
    [[9, 'active']],
  );
  assert.equal(parseChatUpdate({ rooms: { 1: { users: [] } } }).users, undefined); // list unchanged: not sent
});

// ---------------------------------------------------------------- threads: polls, edit

test('threads.create with a poll sends the form poll fields; defaults match the form', async () => {
  const bodies: FormData[] = [];
  const { db } = make([
    [
      'POST',
      '/forums/265/post-thread',
      async (r) => {
        bodies.push(await form(r));
        return reply.json({ status: 'ok', redirect: `${BASE}/threads/which-fins.700001/` });
      },
    ],
  ]);
  const r = await db.threads.create(265, {
    title: 'Which fins?',
    message: '<p>Vote</p>',
    poll: { question: 'Fins?', responses: ['Jets', 'Splits'], maxVotes: 2, closeAfter: { length: 7, units: 'days' } },
  });
  assert.equal(r.threadId, 700001);
  const f = bodies[0];
  assert.equal(f.get('discussion_type'), 'poll');
  assert.equal(f.get('poll[question]'), 'Fins?');
  assert.deepEqual(f.getAll('poll[new_responses][]'), ['Jets', 'Splits']);
  assert.deepEqual([f.get('poll[max_votes_type]'), f.get('poll[max_votes_value]')], ['number', '2']);
  assert.deepEqual([f.get('poll[change_vote]'), f.get('poll[view_results_unvoted]'), f.get('poll[public_votes]')], ['1', '1', '0']);
  assert.deepEqual([f.get('poll[close]'), f.get('poll[close_length]'), f.get('poll[close_units]')], ['1', '7', 'days']);

  await db.threads.create(265, { title: 'Q', message: '<p>x</p>', poll: { question: 'Q?', responses: ['a', 'b'], maxVotes: 'unlimited' } });
  assert.equal(bodies[1].get('poll[max_votes_type]'), 'unlimited');
  assert.equal(bodies[1].get('poll[max_votes_value]'), null);
  assert.equal(bodies[1].get('poll[close]'), '0');
  await db.threads.create(265, { title: 'D', message: '<p>x</p>' });
  assert.equal(bodies[2].get('discussion_type'), 'discussion');
  assert.equal(bodies[2].get('poll[question]'), null);
});

test('threads.edit changes only title/prefix through the edit form, then checks', async () => {
  let title = 'Old';
  let posted: FormData | undefined;
  const { db } = make([
    [
      'GET',
      '/threads/5/edit',
      () =>
        reply.html(
          page({
            loggedIn: true,
            body: `<form action="/community/threads/t.5/edit" method="post"><select name="prefix_id"><option value="0">(No prefix)</option><option value="4" selected>For Sale</option></select><input type="text" name="title" value="${title}"></form>`,
          }),
        ),
    ],
    [
      'POST',
      '/threads/t.5/edit',
      async (r) => {
        posted = await form(r);
        title = String(posted.get('title'));
        return reply.json({ status: 'ok', redirect: `${BASE}/threads/t.5/` });
      },
    ],
  ]);
  await db.threads.edit(5, { title: 'New title' });
  assert.equal(posted?.get('title'), 'New title');
  assert.equal(posted?.get('prefix_id'), '4'); // untouched field re-sent
});

// ---------------------------------------------------------------- conversations

test('messages: reply form with the conversation upload context, invite, edit (checkboxes verified)', async () => {
  const combined = JSON.stringify({ type: 'conversation_message', context: { conversation_id: 9 }, hash: 'h' }).replace(/"/g, '&quot;');
  let state = { title: 'Trip', open: false, locked: false };
  const editForm = () =>
    reply.html(
      page({
        loggedIn: true,
        body: `<form action="/community/direct-messages/trip.9/edit" method="post"><input type="text" name="title" value="${state.title}"><input type="checkbox" name="open_invite" value="1"${state.open ? ' checked' : ''}><input type="checkbox" name="conversation_locked" value="1"${state.locked ? ' checked' : ''}></form>`,
      }),
    );
  const { site, db } = make([
    [
      'GET',
      '/direct-messages/9/',
      () =>
        reply.html(
          page({
            loggedIn: true,
            body: `<form action="/community/direct-messages/trip.9/add-reply" class="js-quickReply"><input type="hidden" name="attachment_hash" value="h"><input type="hidden" name="attachment_hash_combined" value="${combined}"></form>`,
          }),
        ),
    ],
    [
      'POST',
      /^\/attachments\/upload\?/,
      () => reply.json({ attachment: { attachment_id: 3, filename: 'a.png', link: '/community/attachments/a.3/' } }),
    ],
    ['POST', '/direct-messages/9/invite', ok],
    ['GET', '/direct-messages/9/edit', editForm],
    [
      'POST',
      '/direct-messages/trip.9/edit',
      async (r) => {
        const f = await form(r);
        state = { title: String(f.get('title')), open: f.get('open_invite') === '1', locked: f.get('conversation_locked') === '1' };
        return ok();
      },
    ],
  ]);
  const rf = await db.messages.replyForm(9);
  assert.equal(rf.attachmentHash, 'h');
  await db.attachments.upload(rf, new Blob(['x'], { type: 'image/png' }), 'a.png');
  assert.match(site.calls('POST', /^\/attachments\/upload\?/)[0].url, /type=conversation_message&hash=h&context%5Bconversation_id%5D=9$/);

  await db.messages.invite(9, ['ann', 'bo']);
  assert.equal((await form(site.calls('POST', '/direct-messages/9/invite')[0])).get('recipients'), 'ann, bo');

  await db.messages.edit(9, { openInvite: true });
  assert.deepEqual(state, { title: 'Trip', open: true, locked: false });
  await db.messages.edit(9, { title: 'Trip 2', openInvite: false, locked: true });
  assert.deepEqual(state, { title: 'Trip 2', open: false, locked: true });
  assert.deepEqual(await db.messages.editForm(9), { title: 'Trip 2', openInvite: false, locked: true });
});

// ---------------------------------------------------------------- search

test('search.query: date, prefix, reply and sub-forum filters; thread filters imply search_type=post; search.form', async () => {
  const bodies: FormData[] = [];
  const { db } = make([
    [
      'POST',
      '/search/search',
      async (r) => {
        bodies.push(await form(r));
        return reply.json({ status: 'ok', redirect: `${BASE}/search/123/?q=x` });
      },
    ],
    ['GET', /^\/search\/123\//, () => reply.html(fx('search.html'))],
    ['GET', '/search/?type=post', () => reply.html(fx('search-form.html'))],
  ]);
  await db.search.query('nitrox', {
    newerThan: new Date(Date.UTC(2026, 0, 31)),
    olderThan: '2026-06-01',
    prefixIds: [36, 41],
    minReplies: 5,
    forumIds: [94],
    childForums: false,
    order: 'replies',
  });
  const f = bodies[0];
  assert.deepEqual(
    [f.get('search_type'), f.get('c[newer_than]'), f.get('c[older_than]'), f.get('c[min_reply_count]'), f.get('order')],
    ['post', '2026-01-31', '2026-06-01', '5', 'replies'],
  );
  assert.deepEqual(f.getAll('c[prefixes][]'), ['36', '41']);
  assert.deepEqual([f.getAll('c[nodes][]'), f.get('c[child_nodes]')], [['94'], '0']);

  await db.search.query('reg', { type: 'resource', newerThan: '2026-01-01' });
  assert.deepEqual(
    [bodies[1].get('search_type'), bodies[1].get('c[newer_than]'), bodies[1].get('c[child_nodes]')],
    ['resource', '2026-01-01', null],
  );
  await db.search.query('x', { forumIds: [94] });
  assert.equal(bodies[2].get('c[child_nodes]'), '1');

  assert.equal((await db.search.form()).orders.length, 3);
});

// ---------------------------------------------------------------- watching, bookmarks, avatar, banner, reactions

test('watch modes: forum notify none, watched forums report how; bookmark labels and form; avatar crop; banner position', async () => {
  const { site, db } = make([
    ['POST', '/forums/5/watch', ok],
    ['GET', '/watched/forums', () => reply.html(fx('watched-forums.html'))],
    [
      'GET',
      '/account/bookmarks',
      () => reply.html(fx('bookmarks.html').replace('data-list-data="[]"', 'data-list-data="{&quot;gear&quot;:&quot;gear&quot;}"')),
    ],
    ['GET', '/posts/8/bookmark', () => reply.json(JSON.parse(fx('bookmark-form.json')))],
    [
      'POST',
      '/account/avatar',
      () =>
        reply.json({
          userId: 7,
          avatars: {
            o: '<a href="/community/members/me.7/" class="avatar avatar--o"><img src="/community/data/avatars/o/0/7.jpg?2" alt="me" /></a>',
          },
          cropX: 12,
          cropY: 30,
        }),
    ],
    ['POST', '/account/banner', ok],
    ['GET', '/posts/8/reactions', () => reply.html(fx('post-reactions.html'))],
  ]);
  await db.forums.watch(5, { notify: 'none', alerts: false, email: true });
  const w = await form(site.calls('POST', '/forums/5/watch')[0]);
  assert.deepEqual([w.get('notify'), w.get('send_alert'), w.get('send_email')], ['', '0', '1']);
  const watched = await db.forums.watched();
  assert.ok(watched.length > 0);
  // The saved page: one forum watched with alerts only.
  assert.deepEqual(watched.find((n) => n.watch?.alerts)?.watch, { notify: 'none', alerts: true, email: false });

  assert.deepEqual(await db.account.bookmarkLabels(), ['gear']);
  assert.equal((await db.posts.bookmarkForm(8)).note, 'anchorage sand boat');

  const a = await db.account.setAvatarCrop(12, 30);
  assert.deepEqual([a.cropX, a.cropY, a.urls.o], [12, 30, `${BASE}/data/avatars/o/0/7.jpg?2`]);
  const af = await form(site.calls('POST', '/account/avatar')[0]);
  assert.deepEqual([af.get('use_custom'), af.get('avatar_crop_x'), af.get('avatar_crop_y'), af.get('upload')], ['1', '12', '30', null]);
  await db.account.setBannerPosition(35);
  const bf = await form(site.calls('POST', '/account/banner')[0]);
  assert.deepEqual([bf.get('banner_position_y'), bf.get('upload')], ['35', null]);

  const r = await db.posts.reactions(8);
  assert.deepEqual(r.counts, [{ reactionId: 1, count: 2 }]);
  assert.equal(r.items.length, 2);
  assert.equal(site.calls('GET', '/posts/8/reactions').length, 1);
});

// ---------------------------------------------------------------- resources

test('resources: update form hashes, post an update + version, verify an uncertain post on the updates tab', async () => {
  let sends = 0;
  const updates = (withNew: boolean) =>
    fx('resource-updates.html').replace(
      '<div class="message message--simple js-resourceUpdate"',
      withNew
        ? `<div class="message message--simple js-resourceUpdate" id="js-resourceUpdate-50"><div class="message-attribution"><h2 class="message-attribution-main"><a href="/community/resources/r.35/update/50/">v4 is out</a></h2><time data-timestamp="${now()}"></time></div><blockquote class="message-body"><div class="bbWrapper">News</div></blockquote></div><div class="message message--simple js-resourceUpdate"`
        : '<div class="message message--simple js-resourceUpdate"',
    );
  const { site, db } = make([
    [
      'GET',
      '/resources/35/post-update',
      () =>
        reply.html(
          page({
            loggedIn: true,
            body: '<form action="/community/resources/r.35/post-update"><input type="hidden" name="version_attachment_hash" value="v"><input type="hidden" name="version_attachment_hash_combined" value="{&quot;type&quot;:&quot;resource_version&quot;,&quot;context&quot;:{&quot;resource_id&quot;:35},&quot;hash&quot;:&quot;v&quot;}"><input type="hidden" name="attachment_hash" value="u"><input type="hidden" name="attachment_hash_combined" value="{&quot;type&quot;:&quot;resource_update&quot;,&quot;context&quot;:{&quot;resource_id&quot;:35},&quot;hash&quot;:&quot;u&quot;}"></form>',
          }),
        ),
    ],
    [
      'POST',
      '/resources/35/post-update',
      () => {
        sends++;
        return reply.networkError();
      },
    ],
    ['GET', '/resources/35/updates', () => reply.html(updates(sends > 0))],
  ]);
  const f = await db.resources.updateForm(35);
  assert.equal(f.update.attachmentHash, 'u');
  assert.equal(f.version?.attachmentHash, 'v');
  assert.match(f.version?.attachmentHashCombined ?? '', /resource_version/);

  await db.resources.postUpdate(35, { title: 'v4 is out', message: '<p>News</p>', version: '4.0', versionAttachmentHash: 'v' });
  assert.equal(sends, 1); // landed: not resent
  const body = await form(site.calls('POST', '/resources/35/post-update')[0]);
  assert.deepEqual(
    ['new_update', 'update_title', 'new_version', 'version_string', 'version_type', 'version_attachment_hash'].map((k) => body.get(k)),
    ['1', 'v4 is out', '1', '4.0', 'local', 'v'],
  );
  await assert.rejects(db.resources.postUpdate(35, { message: '<p>x</p>' }), (e: unknown) => isScubaTalkError(e, 'VALIDATION'));
});

// ---------------------------------------------------------------- chat presence

test('chat: the poll sends the users it shows and the last user-list time; join/leave/status', async () => {
  const polls: FormData[] = [];
  const chatPage = fx('chat.html')
    .replace(/^[\s\S]*?<body>|<\/body>[\s\S]*$/g, '')
    .replace(/(siropuChatUsers" data-room-id="1"[^>]*>)/, `$1${chatUserRow(5, 'ann')}`);
  const { site, db } = make([
    ['GET', '/chat/', () => reply.html(page({ loggedIn: true, user: me, body: chatPage }))],
    [
      'POST',
      '/chat/update',
      async (r) => {
        polls.push(await form(r));
        return reply.json({
          updateUsers: polls.length === 1,
          serverTime: 1797200000,
          joinedRooms: [1],
          rooms: {
            1: {
              messages: '',
              users: { 5: { activity: 'idle', status: '', html: '' }, 9: { activity: 'active', html: chatUserRow(9, 'new') } },
              userCount: 2,
            },
          },
          lastId: [],
        });
      },
    ],
    ['POST', '/chat/room/1/leave', ok],
    ['POST', '/chat/room/1/join', ok],
    ['POST', '/chat/update-status', ok],
  ]);
  const room = await db.chat.room();
  assert.equal(room.joined, true);
  const u1 = await db.chat.since(room.lastId);
  assert.deepEqual(polls[0].getAll('users[1][]'), ['5']);
  assert.equal(polls[0].get('user_last_update'), fx('chat.html').match(/serverTime: (\d+)/)?.[1]); // the page's time
  assert.deepEqual(
    u1.users?.map((u) => [u.name, u.activity]),
    [
      ['ann', 'idle'],
      ['new', 'active'],
    ],
  );
  const u2 = await db.chat.since(u1.lastId);
  assert.equal(u2.users, undefined);
  assert.deepEqual(polls[1].getAll('users[1][]'), ['5', '9']);
  assert.equal(polls[1].get('user_last_update'), '1797200000');

  await db.chat.join(); // already a member: no request
  assert.equal(site.calls('POST', '/chat/room/1/join').length, 0);
  await db.chat.leave();
  await db.chat.join();
  assert.equal(site.calls('POST', '/chat/room/1/join').length, 1);
  await db.chat.setStatus('Surface interval');
  assert.equal((await form(site.calls('POST', '/chat/update-status')[0])).get('status'), 'Surface interval');
});

test('chat: an uncertain leave is checked with the poll, not resent; members missing from the map stay listed', async () => {
  let leaves = 0;
  const { db } = make([
    [
      'GET',
      '/chat/',
      () => reply.html(page({ loggedIn: true, user: me, body: fx('chat.html').replace(/^[\s\S]*?<body>|<\/body>[\s\S]*$/g, '') })),
    ],
    [
      'POST',
      '/chat/room/1/leave',
      () => {
        leaves++;
        return reply.networkError();
      },
    ],
    ['POST', '/chat/update', () => reply.json({ joinedRooms: [], rooms: { 1: { messages: '' } }, lastId: [] })],
  ]);
  await db.chat.room();
  await db.chat.leave();
  assert.equal(leaves, 1);

  const known = [
    { id: 5, name: 'ann', url: `${BASE}/members/5/` },
    { id: 6, name: 'bo', url: `${BASE}/members/6/` },
  ];
  const u = parseChatUpdate(
    { updateUsers: true, rooms: { 1: { users: { 6: { activity: 'idle', html: '' } }, userCount: 2 } } },
    1,
    0,
    known,
  );
  assert.deepEqual(
    u.users?.map((x) => [x.name, x.activity]),
    [
      ['ann', undefined],
      ['bo', 'idle'],
    ],
  );
  assert.deepEqual(parseChatUpdate({ updateUsers: true, rooms: { 1: { users: [], userCount: 0 } } }, 1, 0, known).users, []);
});

test('forms.save: an empty value for a field the form lacks counts as saved', async () => {
  const { db } = make([
    [
      'GET',
      '/account/signature',
      () =>
        reply.html(
          page({
            loggedIn: true,
            body: '<form action="/community/account/signature" method="post"><textarea name="signature_html">x</textarea></form>',
          }),
        ),
    ],
    ['POST', '/account/signature', ok],
  ]);
  await db.forms.save('/account/signature', { not_on_form: '' }, { action: '/signature' });
});

// ---------------------------------------------------------------- avatar and banner state

test('account avatar form: default avatar, and a custom one with its crop', async () => {
  const { parseAvatarForm } = await import('../src/api.ts');
  const { readFileSync } = await import('node:fs');
  const def = parseAvatarForm(readFileSync(new URL('./fixtures/account-avatar.html', import.meta.url), 'utf8'));
  assert.deepEqual(def, { custom: false, cropX: 0, cropY: 0, size: 96 });
  const custom = parseAvatarForm(
    '<div class="avatarCropper"><span class="avatar avatar--o js-avatarCropper" data-x="12" data-y="30" data-size="96"><img src="/community/data/avatars/o/1/1.jpg?5" class="js-croppedAvatar"></span></div>',
  );
  assert.equal(custom.custom, true);
  assert.equal(custom.cropX, 12);
  assert.equal(custom.cropY, 30);
  assert.match(custom.originalUrl ?? '', /\/avatars\/o\/1\/1\.jpg/);
});

test('member url falls back to /members/{id}/ when the page has no canonical link', async () => {
  const { parseMember } = await import('../src/parse.ts');
  const head = '<div class="memberHeader"><span class="memberHeader-name"><a class="username" data-user-id="7">ann</a></span></div>';
  assert.equal(parseMember(head).url, 'https://scubaboard.com/community/members/7/');
  assert.equal(parseMember('<div class="memberHeader"></div>').url, '');
});

test('member banner from the banner inline style (absent when there is none)', async () => {
  const { parseMember } = await import('../src/parse.ts');
  const head = '<div class="memberHeader"><span class="memberHeader-name"><a class="username" data-user-id="7">ann</a></span></div>';
  assert.equal(parseMember(`<div class="memberProfileBanner">${head}</div>`).banner, undefined);
  const m = parseMember(
    `<div class="memberProfileBanner" style="background-image: url(/community/data/profile_banners/l/0/7.jpg?1); background-position-y: 35%">${head}</div>`,
  );
  assert.deepEqual(m.banner, { url: 'https://scubaboard.com/community/data/profile_banners/l/0/7.jpg?1', positionY: 35 });
});

test('alerts.setRead sends the state (unread=0|1) and is retried like a read; toggleRead sends none', async () => {
  const { site, db } = make([
    ['POST', /^\/account\/alert-toggle\?alert_id=5$/, (_r, { call }) => (call === 1 ? reply.serverError() : ok())],
    ['POST', /^\/account\/alert-toggle\?alert_id=6$/, () => ok()],
  ]);
  await db.alerts.setRead(5, true);
  const five = site.calls('POST', /alert_id=5$/);
  assert.equal(five.length, 2, 'retried after a 503');
  assert.equal((await form(five[1])).get('unread'), '0');
  await db.alerts.setRead(6, false);
  await db.alerts.toggleRead(6);
  const [unread, toggle] = site.calls('POST', /alert_id=6$/);
  assert.equal((await form(unread)).get('unread'), '1');
  assert.equal((await form(toggle)).get('unread'), null);
  await assert.rejects(db.alerts.setRead(0, true), { code: 'CONFIG' });
});

test('feeds.newPosts: guests page /whats-new/posts/ itself; members use the saved result, one request for page 1', async () => {
  const html = fx('whats-new-posts.html');
  const guest = make([
    ['GET', '/whats-new/posts/', () => reply.html(html)],
    ['GET', '/whats-new/posts/page-2', () => reply.html(html)],
  ]);
  const g = await guest.db.feeds.newPosts();
  assert.equal(g.url, '/whats-new/posts/');
  assert.ok(g.items.length > 0);
  await guest.db.feeds.newPosts({ url: g.url, page: 2 });
  assert.deepEqual(
    guest.site.requests.map((r) => new URL(r.url).pathname),
    ['/community/whats-new/posts/', '/community/whats-new/posts/page-2'],
  );

  const member = make([
    ['GET', '/whats-new/posts/', () => reply.redirect(`${BASE}/whats-new/posts/123/`)],
    ['GET', /^\/whats-new\/posts\/123\/(page-2)?$/, () => reply.html(html)],
  ]);
  const m = await member.db.feeds.newPosts();
  assert.equal(m.url, '/whats-new/posts/123/');
  await member.db.feeds.newPosts({ url: m.url, page: 2 });
  assert.equal(member.site.calls('GET', /^\/whats-new\/posts\/123\//).length, 2, 'page 1 not fetched twice');
  await assert.rejects(member.db.feeds.newPosts({ url: '/forums/1/' }), { code: 'CONFIG' });
});

test('account.changePassword is not resent after an uncertain failure (a resend would carry the old password)', async () => {
  const { site, db } = make([['POST', '/account/security', () => reply.serverError()]]);
  await assert.rejects(db.account.changePassword('old', 'new'), (e: unknown) => isScubaTalkError(e, 'SERVER') && e.outcome === 'unknown');
  assert.equal(site.calls('POST', '/account/security').length, 1);
});
