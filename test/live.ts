// Live check against scubaboard.com. Not part of `npm test`.
// SB_LOGIN=... SB_PASSWORD=... node test/live.ts [--writes]
// --writes also runs reversible actions on your own account (bookmark, watch, alert read state, draft), each undone right after.
import assert from 'node:assert/strict';
import { isScubaTalkError, ScubaTalk } from '../src/index.ts';

const db = new ScubaTalk({ minIntervalMs: 1000, strict: true });
const check = async (name: string, fn: () => Promise<unknown>) => {
  try {
    const out = await fn();
    console.log('ok  ', name, out === undefined ? '' : JSON.stringify(out).slice(0, 140));
  } catch (e) {
    console.log('FAIL', name, isScubaTalkError(e) ? `${e.code}: ${e.message}` : (e as Error).message);
    process.exitCode = 1;
  }
};

await check('guest forum list', async () => {
  const cats = await db.forums.list();
  return { categories: cats.length, forums: cats.reduce((n, c) => n + c.forums.length, 0) };
});
await check('guest error: resource page needs login', async () => {
  await assert.rejects(db.request({ operation: 'live.resource', path: '/resources/35/' }), (e: unknown) =>
    isScubaTalkError(e, 'AUTH_REQUIRED'),
  );
});

if (!process.env.SB_LOGIN || !process.env.SB_PASSWORD) throw new Error('set SB_LOGIN and SB_PASSWORD');
await check('wrong password', async () => {
  const bad = new ScubaTalk({ minIntervalMs: 1000 });
  await assert.rejects(bad.auth.login(process.env.SB_LOGIN!, 'definitely-wrong-password'), (e: unknown) =>
    isScubaTalkError(e, 'INVALID_CREDENTIALS'),
  );
});
await check('login', () => db.auth.login(process.env.SB_LOGIN!, process.env.SB_PASSWORD!));
const me = (await db.auth.me())!;
await check('me', async () => {
  assert.ok(me?.id);
  return me.name;
});
await check('visitor', () => db.auth.refreshVisitor());

const forum = await db.forums.get(265);
await check('forum by id', async () => ({ title: forum.title, pages: forum.totalPages, threads: forum.items.length }));
await check('forum page 2', async () => (await db.forums.get(265, { page: 2 })).page);
const threadId = forum.items.find((t) => !t.sticky && (t.replies ?? 0) > 0)!.id;
await check('thread', async () => {
  const t = await db.threads.get(threadId);
  return { title: t.title, posts: t.items.length };
});
await check('thread unread focus', async () => (await db.threads.unread(672070)).focusPostId);
await check('post permalink', async () => (await db.posts.get(10859737)).id);
await check("what's new + page 2", async () => {
  const w = await db.feeds.newPosts();
  return (await db.feeds.newPosts({ page: 2, url: w.url })).page;
});
await check('watched threads', async () => (await db.threads.watched()).items.length);
await check('search + page 2', async () => {
  const s = await db.search.query('rebreather', { order: 'date' });
  return (await db.search.page(s.url, 2)).page;
});
await check(
  'search in thread',
  async () => new Set((await db.search.query('temperature', { threadId: 672070 })).items.map((i) => i.threadId)).size,
);
await check('member', async () => (await db.members.get(me.id)).name);
await check('member content', async () => (await db.search.byMember(me.id)).items.length);
await check('alerts', async () => (await db.alerts.list()).items.length);
await check('DMs', async () => (await db.messages.list()).items.length);
await check('DM view', async () => (await db.messages.get((await db.messages.list()).items[0].id)).items.length);
await check('reply form', async () => !!(await db.threads.replyForm(672070)).attachmentHash);
await check('new thread form prefixes', async () => (await db.threads.newThreadForm(265)).prefixes.length);
await check('edit form', async () => (await db.posts.editForm(10860875)).messageHtml?.slice(0, 40));
await check('quote', async () => (await db.posts.quote(10859737)).slice(0, 40));
await check('preview', async () => db.threads.preview(672070, '<p><b>bold</b> @divebuddy</p>'));
await check('error: edit time limit is FORBIDDEN', async () => {
  await assert.rejects(db.posts.edit(10859737, '<p>x</p>'), (e: unknown) => isScubaTalkError(e, 'FORBIDDEN'));
});
await check('error: react to own post is FORBIDDEN', async () => {
  await assert.rejects(db.posts.react(10860875, 1), (e: unknown) => isScubaTalkError(e, 'FORBIDDEN'));
});
await check('error: missing thread is NOT_FOUND', async () => {
  await assert.rejects(db.threads.get(1), (e: unknown) => isScubaTalkError(e, 'NOT_FOUND'));
});

if (process.argv.includes('--writes')) {
  await check('draft save/clear', async () => {
    await db.threads.saveDraft(672070, '<p>live draft</p>');
    await db.threads.clearDraft(672070);
  });
  await check('bookmark add/remove (on a post not bookmarked)', async () => {
    const t = await db.threads.get(672070);
    const target = t.items.find((x) => !x.bookmarked && x.author.id !== me.id);
    if (!target) return 'skipped';
    await db.posts.bookmark(target.id, { labels: ['scubatalk-live'] });
    await db.posts.unbookmark(target.id);
  });
  await check('unwatch/watch thread', async () => {
    await db.threads.unwatch(672070);
    assert.equal((await db.threads.get(672070)).watched, false);
    await db.threads.watch(672070);
    assert.equal((await db.threads.get(672070)).watched, true);
  });
  await check('alert read toggle', async () => {
    const a = (await db.alerts.list()).items[0];
    await db.alerts.toggleRead(a.id);
    await db.alerts.toggleRead(a.id);
  });
}
