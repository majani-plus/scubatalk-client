import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as p from '../src/parse.ts';

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const fxJson = (name: string) => JSON.parse(fx(name)).html.content as string;

test('helpers', () => {
  assert.equal(p.num('3,608'), 3608);
  assert.equal(p.num('6.8K'), 6800);
  assert.equal(p.num('1.2M'), 1200000);
  assert.equal(p.num(''), undefined);
  assert.equal(p.routeId('/community/threads/night-dive.671670/page-2'), 671670);
  assert.equal(p.routeId('/community/threads/a.672070/post-10859737'), 672070);
  assert.equal(p.routeId('/community/forums/feedback.265/'), 265);
  assert.equal(p.absUrl('/community/forums/'), 'https://scubaboard.com/community/forums/');
});

test('session markers', () => {
  const html = fx('thread.html');
  assert.equal(p.parseCsrf(html), '1700000000,00000000000000000000000000000000');
  assert.equal(p.parseLoggedIn(html), true);
  assert.equal(p.parseLoggedIn(fx('guest-home.html')), false);
  assert.deepEqual(p.parseCurrentUser(p.dom(html))?.id, 1003);
  assert.equal(p.parseCurrentUser(p.dom(fx('guest-home.html'))), undefined);
});

test('forum list', () => {
  const cats = p.parseForumList(fx('forum-list.html'));
  assert.ok(cats.length >= 10);
  const f = cats[0].forums[0];
  assert.equal(cats[0].title, 'Best of ScubaBoard');
  assert.equal(f.id, 1170);
  assert.equal(f.type, 'forum');
  assert.equal(f.title, 'ScubaBoard Articles');
  assert.ok(f.threads! > 0 && f.messages! > f.threads!);
  assert.equal(f.subforums[0].id, 1054);
  assert.equal(f.lastPost?.threadTitle, 'How to Cavern a Waterline');
  assert.ok(f.lastPost!.date > 1.7e9);
  const ids = cats.flatMap((c) => c.forums.map((x) => x.id));
  assert.equal(new Set(ids).size, ids.length, 'no duplicate forums');
});

test('forum page', () => {
  const f = p.parseForum(fx('forum.html'));
  assert.equal(f.id, 265);
  assert.equal(f.title, 'Feedback');
  assert.equal(f.canPostThread, true);
  assert.ok(f.totalPages > 1);
  assert.ok(f.items.length >= 20);
  const sticky = f.items.find((t) => t.id === 464705)!;
  assert.equal(sticky.sticky, true);
  assert.equal(sticky.title, 'Visibility: An seagrass');
  assert.equal(sticky.author?.name, 'member115');
  assert.equal(sticky.views, 6795);
  const t = f.items.find((x) => !x.sticky)!;
  assert.ok(t.lastPost?.date && t.lastPost.user?.id);
  assert.ok(t.url.startsWith('https://scubaboard.com/community/threads/') && t.url.endsWith('/'));
});

test('thread page', () => {
  const t = p.parseThread(fx('thread.html'));
  assert.equal(t.id, 672070);
  assert.equal(t.prefix, 'Question');
  assert.equal(t.title, 'Gas octopus mussel (5.2 / 6.2 g/L): should temperature pier into it?');
  assert.equal(t.forum?.id, 94);
  assert.equal(t.author?.name, 'member3');
  assert.ok(t.tags.includes('gas density'));
  assert.equal(t.canReply, true);
  assert.equal(t.items[0].id, 10859737);
  assert.equal(t.items[0].position, 1);
  assert.equal(t.items[0].author.extras['# of dives'], '200 - 499');
  assert.equal(t.items[0].reactions[0].title, 'Like');
  assert.match(t.items[0].html, /^Fog all,/);
  assert.deepEqual(
    t.items.map((x) => x.position),
    [...t.items.keys()].map((i) => i + 1),
  );
  // "Similar threads" under the thread: full rows, none of them the thread itself or its posts.
  assert.deepEqual(
    t.similar?.map((x) => x.id),
    [646938, 667370, 630731, 618924, 603369],
  );
  assert.ok(t.similar?.every((x) => x.title && x.url.includes('/threads/') && x.forum?.id && x.replies !== undefined));
  assert.equal(t.similar?.[0].forum?.id, 94);
  assert.equal(p.parseThread(fx('thread-article.html')).similar, undefined);
});

test('new posts since a date', () => {
  const html = fxJson('new-posts.json');
  assert.deepEqual(
    p.parsePosts(html).map((x) => x.id),
    [10860875, 10861824, 10864101],
  );
  assert.equal(p.parseNewPostsMore(html), true);
  assert.equal(p.parseNewPostsMore(p.parsePosts(html)[0].html), false);
  assert.equal(p.parseNewPostsMore('\n\n'), false);
});

test('thread page 2 (guest)', () => {
  const t = p.parseThread(fx('thread-page2.html'));
  assert.equal(t.page, 2);
  assert.equal(t.totalPages, 2);
  assert.equal(t.canReply, false);
  assert.ok(t.items.length > 0);
  assert.ok(t.items.every((x) => x.id && x.author.name && x.date));
});

test('reply form, edit form, new-thread form', () => {
  const reply = p.parseReplyForm(fx('thread.html'));
  assert.match(reply.attachmentHash!, /^[0-9a-f]{32}$/);
  assert.equal(JSON.parse(reply.attachmentHashCombined!).context.thread_id, 672070);
  // An empty hash field is no hash, not ''.
  const empty = p.parseReplyForm('<form><input name="attachment_hash" value=""><input name="attachment_hash_combined" value=""></form>');
  assert.equal(empty.attachmentHash, undefined);
  assert.equal(empty.attachmentHashCombined, undefined);
  const edit = p.parseReplyForm(fxJson('edit-form.json'));
  assert.match(edit.messageHtml!, /Turtle for the chart seahorse/);
  const nt = p.parseReplyForm(fx('new-thread-form.html'));
  assert.deepEqual(
    nt.prefixes.find((x) => x.title === 'Question'),
    { id: 40, title: 'Question' },
  );
});

test('JSON fragments: new reply and edited post', () => {
  const [post] = p.parsePosts(fxJson('add-reply.json'));
  assert.equal(post.author.name, 'member3');
  assert.equal(post.canEdit, true);
  assert.equal(p.parsePosts(fxJson('edit-save.json'))[0].id, 10860871);
});

test('search results', () => {
  const s = p.parseSearchResults(fx('search.html'), 'https://scubaboard.com/community/search/56262071/?q=nitrox&o=relevance');
  assert.equal(s.searchId, 56262071);
  assert.equal(s.items.length, 20);
  assert.ok(s.totalPages > 1);
  const thread = s.items[0];
  assert.equal(thread.kind, 'Thread');
  assert.equal(thread.prefix, 'Info');
  assert.equal(thread.title, 'Nitrox and Air tank island');
  assert.equal(thread.threadId, 671624);
  assert.match(thread.snippet, /nitrox/i);
  assert.equal(thread.replies, 5);
  const post = s.items.find((x) => x.kind.startsWith('Post'))!;
  assert.ok(post.postId && post.threadId);
  assert.equal(post.replies, undefined);
});

test('alerts page and popup', () => {
  const a = p.parseAlerts(fx('alerts.html'));
  assert.equal(a.items.length, 9);
  assert.equal(a.items[0].id, 13371967);
  assert.equal(a.items[0].unread, true);
  assert.equal(a.items[0].text, 'member21 updated the resource SEA Temperature.');
  assert.match(a.items[0].url!, /resources\/sea-temperature/);
  assert.equal(p.parseAlerts(fxJson('alerts-popup.json')).items.length, 9);
});

test('direct messages', () => {
  const list = p.parseConversationList(fx('dm-list.html'));
  assert.equal(list.items[0].id, 2172549);
  assert.equal(list.items[0].locked, true);
  assert.equal(list.items[0].participants.length, 2);
  const c = p.parseConversation(fx('dm-view.html'));
  assert.equal(c.id, 2172549);
  assert.equal(c.title, 'Sponges to ScubaBoard!');
  assert.equal(c.canReply, false);
  assert.equal(c.items[0].author.name, 'member35');
  assert.ok(c.items[0].id && c.items[0].html);
});

test('member profile', () => {
  const m = p.parseMember(fx('member.html'));
  assert.equal(m.id, 1184);
  assert.equal(m.name, 'member184');
  assert.equal(m.messages, 177038);
  assert.equal(m.location, 'WE');
  assert.ok(m.joined! < m.lastSeen!);
  assert.equal(m.canMessage, true);
});

test("what's new and watched threads", () => {
  const w = p.parseThreadList(fx('whats-new-posts.html'));
  assert.equal(w.items.length, 20);
  assert.ok(w.totalPages > 1);
  assert.ok(p.parseThreadList(fx('watched-threads.html')).items.some((t) => t.id === 672070));
});

test('member About tab: profile fields without contact links', () => {
  const { fields } = p.parseMemberAbout(fx('member-about.html'));
  assert.equal(fields['Dive Classification'], 'Experienced Diver');
  assert.equal(fields['Years Certified'], 'Ten Or More Years');
  assert.equal(fields['Direct message'], undefined);
  assert.equal(fields.Facebook, undefined);
});

test('account status from the site notices', () => {
  const s = p.parseAccountStatus(fx('notices-awaiting-approval.html'));
  assert.equal(s.state, 'awaiting-approval');
  assert.match(s.notices[0], /awaiting approval by an administrator/);
  assert.equal(p.parseAccountStatus(fx('forum-list.html')).state, 'valid');
});

test('article threads: the first post (message--article) is position 1 with its author', () => {
  const t = p.parseThread(fx('thread-article.html'));
  assert.equal(t.items[0].id, 9622088);
  assert.equal(t.items[0].position, 1);
  assert.equal(t.items[0].author.name, 'member9');
  assert.ok(t.items[0].author.avatarUrl);
  assert.ok(t.items[0].html.length > 100);
  assert.equal(t.items[1].author.name, 'member9');
});
