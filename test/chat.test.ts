// Site chat (Siropu Chat): parsers against saved replies, every method against the mock site.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isScubaTalkError, parseChatMessages, parseChatRoom, parseChatUpdate, ScubaTalk } from '../src/index.ts';
import { createMockSite, type MockRoute, page, reply } from '../src/testing.ts';

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const chatBody = fx('chat.html').replace(/^[\s\S]*?<body>|<\/body>[\s\S]*$/g, '');
const me = { id: 7, name: 'me' };
const make = (routes: MockRoute[]) => {
  const site = createMockSite([
    ['GET', '/misc/style', () => reply.html(page({ loggedIn: true, user: me }))],
    ['GET', '/chat/', () => reply.html(page({ loggedIn: true, user: me, body: chatBody }))],
    ...routes,
  ]);
  return { site, db: new ScubaTalk({ fetch: site.fetch, minIntervalMs: 100, timing: { sleep: async () => {} } }) };
};
const row = (id: number, userId: number, text: string, likeTitle = 'Like') =>
  `<li class="siropuChatMessageRow" data-id="${id}" data-user-id="${userId}"><div class="siropuChatMessageContentLeft"><a href="/community/members/u.${userId}/" class="username" data-user-id="${userId}">u${userId}</a>: <span class="siropuChatMessageText"><div class="bbWrapper">${text}</div></span></div><div class="siropuChatMessageContentRight"><span class="siropuChatMessageActions"><a href="/community/chat/message/${id}/like" title="${likeTitle}">x</a><a href="/community/chat/message/${id}/report" title="Report">x</a></span><time class="siropuChatDateTime u-dt" data-timestamp="1796789815">x</time></div></li>`;
const body = (r: Request) => r.formData();

// ---------------------------------------------------------------- parsers

test('chat page: room, messages oldest first, bot lines, permissions, last id', () => {
  const room = parseChatRoom(fx('chat.html'));
  assert.equal(room.id, 1);
  assert.equal(room.name, 'General chit-chat');
  assert.deepEqual(
    room.messages.map((m) => m.id),
    [79783, 79784, 79785, 79786, 79787],
  );
  const bot = room.messages[0];
  assert.equal(bot.bot, true);
  assert.equal(bot.user, undefined);
  assert.match(bot.html, /has left the room/);
  const last = room.messages.at(-1)!;
  assert.deepEqual(last.user, { id: 1030, name: 'member30', url: 'https://scubaboard.com/community/members/member30.1030/' });
  assert.equal(last.html, 'Distance boat a 5mm and I like my dry suit.');
  assert.equal(last.date, 1796789815);
  assert.equal(last.canLike, true);
  assert.equal(last.liked, false);
  assert.equal(last.canReport, true);
  assert.equal(bot.canReport, false);
  // Styled usernames keep the plain name.
  assert.equal(room.messages.find((m) => m.id === 79786)?.user?.name, 'member29');
  assert.equal(room.lastId, 79787);
  assert.equal(room.canPost, true);
  assert.deepEqual(room.users, []);
});

test('chat update: new rows, edits; empty poll (PHP [] maps) keeps the last id', () => {
  const u = parseChatUpdate(JSON.parse(fx('chat-update.json')), 1, 79785);
  assert.deepEqual(
    u.messages.map((m) => m.id),
    [79786, 79787],
  );
  assert.equal(u.lastId, 79787);
  assert.equal(u.active, false);
  assert.equal(u.edited[0].id, 79762);
  assert.match(u.edited[0].html, /knot scuba tank/);
  // Shape seen live when nothing is new.
  const empty = parseChatUpdate(
    { active: false, rooms: { 1: { messages: '', users: [], userCount: 0 } }, lastId: [], actions: [], userCount: 0 },
    1,
    79787,
  );
  assert.deepEqual(empty, { messages: [], lastId: 79787, userCount: 0, active: false, edited: [], deleted: [] });
  assert.deepEqual(parseChatUpdate({ actions: { rooms: { 1: { 5: { action: { delete: 1 } } } } } }).deleted, [5]);
  // Likes from others: `action.likes` is the `.siropuChatMessageLikes` HTML (the add-on's script swaps it in).
  const liked = parseChatUpdate({
    actions: {
      rooms: {
        1: {
          6: {
            action: { like: 1 },
            likes: '<div class="siropuChatMessageLikes"><a href="/members/ann.3/" class="username" data-user-id="3">Ann</a></div>',
          },
          7: { action: { like: 2 }, likes: '' },
        },
      },
    },
  });
  assert.deepEqual(
    liked.likes?.map((l) => [l.id, l.users.map((u) => u.name)]),
    [
      [6, ['Ann']],
      [7, []],
    ],
  );
});

test('chat rows: liked state and likers', () => {
  const [m] = parseChatMessages(
    row(9, 3, 'hi', 'Unlike').replace(
      '</span></div>',
      '</span><span class="siropuChatMessageLikes"><a class="username" data-user-id="4" href="/community/members/a.4/">a</a></span></div>',
    ),
  );
  assert.equal(m.liked, true);
  assert.deepEqual(
    m.likes.map((u) => u.id),
    [4],
  );
});

// ---------------------------------------------------------------- client

test('chat.room and chat.since poll with the room and last id', async () => {
  const { db, site } = make([['POST', '/chat/update', () => reply.json(JSON.parse(fx('chat-update.json')))]]);
  const room = await db.chat.room();
  assert.equal(room.messages.length, 5);
  const u = await db.chat.since(79785, { priority: 'low' });
  assert.equal(u.messages.length, 2);
  const sent = await body(site.calls('POST', '/chat/update')[0]);
  assert.equal(sent.get('room_id'), '1');
  assert.equal(sent.get('last_id[1]'), '79785');
  assert.equal(sent.get('channel'), 'room');
});

test('chat.room for guests: AUTH_REQUIRED', async () => {
  const site = createMockSite([['GET', '/chat/', () => reply.html(page({ error: 'You must be logged-in to do that.' }), { status: 403 })]]);
  const db = new ScubaTalk({ fetch: site.fetch, minIntervalMs: 100 });
  await assert.rejects(db.chat.room(), (e: unknown) => isScubaTalkError(e, 'AUTH_REQUIRED'));
});

test('chat.send posts HTML after the last seen id and returns the update', async () => {
  const { db, site } = make([
    [
      'POST',
      '/chat/submit',
      () =>
        reply.json({
          status: 'ok',
          action: 'submit',
          rooms: { 1: { messages: row(79788, 7, 'Hello all'), userCount: 1 } },
          lastId: { 1: 79788 },
        }),
    ],
  ]);
  await db.chat.room();
  const u = await db.chat.send('<p>Hello all</p>');
  assert.equal(u.messages[0].user?.id, 7);
  assert.equal(u.lastId, 79788);
  const sent = await body(site.calls('POST', '/chat/submit')[0]);
  assert.equal(sent.get('message_html'), '<p>Hello all</p>');
  assert.equal(sent.get('last_id[1]'), '79787');
  await assert.rejects(db.chat.send('<p>/join other</p>'), (e: unknown) => isScubaTalkError(e, 'VALIDATION'));
  await assert.rejects(db.chat.send('<p> </p>'), (e: unknown) => isScubaTalkError(e, 'VALIDATION'));
  assert.equal(site.calls('POST', '/chat/submit').length, 1);
});

test('chat.send: a lost reply that landed is found by polling, not sent twice', async () => {
  let sends = 0;
  const { db } = make([
    [
      'POST',
      '/chat/submit',
      () => {
        sends++;
        return reply.networkError();
      },
    ],
    ['POST', '/chat/update', () => reply.json({ rooms: { 1: { messages: row(79788, 7, 'Hello all') } }, lastId: { 1: 79788 } })],
  ]);
  await db.chat.room();
  const u = await db.chat.send('<p>Hello all</p>');
  assert.equal(sends, 1);
  assert.equal(u.messages[0].id, 79788);
});

test('chat.send: a lost reply whose echo reads differently is not resent', async () => {
  let sends = 0;
  const { db } = make([
    [
      'POST',
      '/chat/submit',
      () => {
        sends++;
        return reply.networkError();
      },
    ],
    ['POST', '/chat/update', () => reply.json({ rooms: { 1: { messages: row(79788, 7, 'Hello <img alt=":)">') } } })],
  ]);
  await db.chat.room();
  await assert.rejects(db.chat.send('<p>Hello :)</p>'), (e: unknown) => isScubaTalkError(e) && e.outcome === 'unknown');
  assert.equal(sends, 1);
});

test('chat.send: nothing of yours after a lost reply → sent again once', async () => {
  let sends = 0;
  const { db } = make([
    [
      'POST',
      '/chat/submit',
      () => (++sends === 1 ? reply.networkError() : reply.json({ rooms: { 1: { messages: row(79788, 7, 'Hi') } } })),
    ],
    ['POST', '/chat/update', () => reply.json({ rooms: { 1: { messages: row(79788, 3, 'someone else') } } })],
  ]);
  await db.chat.room();
  assert.equal((await db.chat.send('<p>Hi</p>')).messages[0].user?.id, 7);
  assert.equal(sends, 2);
});

test('chat.send: flood control is a refused write', async () => {
  const { db } = make([['POST', '/chat/submit', () => reply.floodControl(2)]]);
  await db.chat.room();
  await assert.rejects(db.chat.send('<p>again</p>', { timeout: 1000 }), (e: unknown) => isScubaTalkError(e) && e.outcome === 'not-sent');
});

test('chat.like returns the re-rendered row; chat.report and chat.older', async () => {
  const { db, site } = make([
    ['POST', '/chat/message/79787/like', () => reply.json({ status: 'ok', html: { content: row(79787, 1030, 'x', 'Unlike') } })],
    ['POST', '/chat/message/79787/report', () => reply.json({ status: 'ok', message: 'Thank you for reporting this content.' })],
    ['POST', '/chat/room/1/load-more-messages', () => reply.json({ status: 'ok', messages: row(70001, 3, 'older'), hasMore: false })],
  ]);
  assert.equal((await db.chat.like(79787))?.liked, true);
  await db.chat.report(79787, 'spam');
  assert.equal((await body(site.calls('POST', '/chat/message/79787/report')[0])).get('message'), 'spam');
  const older = await db.chat.older(79783);
  assert.deepEqual(
    older.messages.map((m) => m.id),
    [70001],
  );
  assert.equal(older.hasMore, false);
  assert.equal((await body(site.calls('POST', '/chat/room/1/load-more-messages')[0])).get('message_id'), '79783');
  await assert.rejects(db.chat.like(-1), (e: unknown) => isScubaTalkError(e, 'CONFIG'));
});
