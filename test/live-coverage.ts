// Live check for 0.3 coverage. Reads, plus (with --writes) private no-op or reversible saves.
// SB_LOGIN=... SB_PASSWORD=... node test/live-coverage.ts [--writes]
import assert from 'node:assert/strict';
import { isScubaTalkError, ScubaTalk } from '../src/index.ts';

const db = new ScubaTalk({ minIntervalMs: 1000, strict: true });
const check = async (name: string, fn: () => Promise<unknown>) => {
  try {
    const out = await fn();
    console.log('ok  ', name, out === undefined ? '' : JSON.stringify(out).slice(0, 150));
  } catch (e) {
    console.log('FAIL', name, isScubaTalkError(e) ? `${e.code}: ${e.message}` : (e as Error).stack);
    process.exitCode = 1;
  }
};
if (!process.env.SB_LOGIN || !process.env.SB_PASSWORD) throw new Error('set SB_LOGIN and SB_PASSWORD');
await db.auth.login(process.env.SB_LOGIN, process.env.SB_PASSWORD);
const me = (await db.auth.me())!;

await check('profile', async () => {
  const p = await db.account.profile.get();
  return { location: p.location, custom: p.customFields.map((f) => f.label ?? f.id).slice(0, 5) };
});
await check('preferences', async () => {
  const p = await db.account.preferences.get();
  return { tz: p.timezone, alertTypes: Object.keys(p.alerts).length, options: Object.keys(p.options).length };
});
await check('privacy', () => db.account.privacy.get());
await check('signature', async () => (await db.account.signature.get()).length);
await check('following', async () => (await db.account.following()).items.map((u) => u.name));
await check('ignored', async () => (await db.account.ignored()).items.length);
await check('bookmarks', async () => (await db.account.bookmarks()).items.map((b) => b.title.slice(0, 40)));
await check('members.find', async () => (await db.members.find('crof')).map((u) => u.name));
await check('members.followers', async () => (await db.members.followers(me.id)).items.length);
await check('posts.reactions', async () => (await db.posts.reactions(10859737)).items.map((r) => `${r.user.name}:${r.reaction.title}`));
await check('reactions.list', async () => (await db.reactions.list()).map((r) => r.title));
await check('thread by votes', async () =>
  (await db.threads.get(672070, { order: 'vote_score' })).items.slice(0, 3).map((p) => p.votes?.score ?? '-'),
);
await check('forum filtered', async () =>
  (await db.forums.get(94, { order: 'reply_count', direction: 'desc' })).items.slice(0, 2).map((t) => t.replies),
);
await check('watched forums', async () => (await db.forums.watched()).length);
await check('feeds.latestActivity', async () => (await db.feeds.latestActivity()).items.length);
await check('feeds.unreadPosts', async () => (await db.feeds.unreadPosts()).items.length);
await check('feeds.newMedia + page 2', async () => {
  const f = await db.feeds.newMedia();
  return [f.items.length, (await db.feeds.newMedia({ page: 2, url: f.url })).page];
});
await check('feeds.newResources', async () => (await db.feeds.newResources()).items.length);
await check('media.list', async () => (await db.media.list()).items.length);
await check('media.albums', async () => (await db.media.albums()).items.length);
await check('media.category', async () => (await db.media.category(500)).items.length);
await check('media.byMember', async () => (await db.media.byMember(me.id)).items.map((m) => m.title));
await check('media.get (mine)', async () => {
  const m = await db.media.get(213440);
  return { title: m.title, type: m.type, img: !!m.imageUrl, cat: m.category?.title };
});
await check('resources.list', async () => (await db.resources.list()).items.length);
await check('resources.category', async () => (await db.resources.category(11)).items.length);
await check('resources.byAuthor', async () => (await db.resources.byAuthor(me.id)).items.map((r) => r.title));
await check('resources.get', async () => {
  const r = await db.resources.get(35);
  return { title: r.title, version: r.version, tabs: r.tabs };
});
await check('messages starred filter', async () => (await db.messages.list({ starred: true })).items.length);

if (process.argv.includes('--writes')) {
  await check('preferences: save unchanged timezone', async () => {
    const p = await db.account.preferences.get();
    return (await db.account.preferences.update({ timezone: p.timezone })).timezone;
  });
  await check('privacy: save unchanged', async () => {
    const p = await db.account.privacy.get();
    await db.account.privacy.update({ allowViewProfile: p.allowViewProfile });
  });
  await check('profile: save unchanged location', async () => {
    const p = await db.account.profile.get();
    await db.account.profile.update({ location: p.location });
    const after = await db.account.profile.get();
    assert.equal(after.aboutHtml.replace(/\s+/g, ''), p.aboutHtml.replace(/\s+/g, ''));
  });
  await check('signature: save unchanged', async () => {
    await db.account.signature.set(await db.account.signature.get());
  });
  await check('DM star toggle x2', async () => {
    const c = (await db.messages.list()).items[0];
    await db.messages.toggleStar(c.id);
    const starred = (await db.messages.list({ starred: true })).items.some((x) => x.id === c.id);
    await db.messages.toggleStar(c.id);
    return { starredInBetween: starred, starredAfter: (await db.messages.list({ starred: true })).items.some((x) => x.id === c.id) };
  });
  await check('ignore / unignore', async () => {
    // Someone else who posted in the feedback thread (private and undone straight away).
    const other = (await db.threads.get(672070)).items.find((p) => p.author.id && p.author.id !== db.user?.id)!.author.id!;
    await db.members.ignore(other);
    const during = (await db.account.ignored()).items.some((u) => u.id === other);
    await db.members.unignore(other);
    return { during, after: (await db.account.ignored()).items.some((u) => u.id === other) };
  });
  await check('tags: save unchanged', async () => {
    const t = await db.threads.get(672070);
    await db.threads.setTags(672070, t.tags);
    return (await db.threads.get(672070)).tags.length === t.tags.length;
  });
}

await check('markdown → preview → content tree', async () => {
  const { markdownToHtml, parseContent } = await import('../src/index.ts');
  const blocks = parseContent(
    await db.threads.preview(672070, markdownToHtml('**b** *i*\n\n> q\n\n- a\n- b\n\n```py\nx = 1\n```\n\n@divebuddy')),
  );
  const types = blocks.map((b) => b.type).join(',');
  assert.equal(types, 'paragraph,quote,list,code,paragraph');
  return types;
});
