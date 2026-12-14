// 0.3 coverage: new parsers against saved pages, forms engine, account settings, media, resources, push, additions.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { formBody, parseForm } from '../src/forms.ts';
import { isScubaTalkError, parseReactionTypes, parseThread, ScubaTalk } from '../src/index.ts';
import {
  parseActivity,
  parseBookmarks,
  parseMediaItem,
  parseMediaList,
  parseMemberFind,
  parseMemberList,
  parseReactionList,
  parseResource,
  parseResourceList,
} from '../src/parse-site.ts';
import { createMockSite, type MockRoute, page, reply } from '../src/testing.ts';

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const BASE = 'https://scubaboard.com/community';
const token: MockRoute = ['GET', '/misc/style', () => reply.html(page({ loggedIn: true }))];
const make = (routes: MockRoute[]) => {
  const site = createMockSite([token, ...routes]);
  return { site, db: new ScubaTalk({ fetch: site.fetch, minIntervalMs: 100, timing: { sleep: async () => {} } }) };
};

// ---------------------------------------------------------------- parsers

test('reaction types, votes, solutions and my reaction on question threads', () => {
  assert.deepEqual(
    parseReactionTypes(fx('thread.html')).map((r) => r.title),
    ['Like', 'Brilliant!', 'Bullseye!', 'Thanks', 'Funny', 'Sadness', 'Confusing', 'Disagree'],
  );
  const posts = parseThread(fx('thread-votes.html')).items;
  const op = posts[0];
  assert.equal(op.votes, undefined);
  const answer = posts.find((p) => p.id === 10859916)!;
  assert.deepEqual(answer.votes, { score: 1, mine: 'up', canVote: true });
  assert.equal(answer.canMarkSolution, true);
  assert.equal(answer.isSolution, false);
  assert.equal(answer.myReactionId, 1);
});

test('member lists, member find, who reacted', () => {
  const following = parseMemberList(fx('members-following.html')).items;
  assert.equal(following[0].name, 'member195');
  assert.match(following[0].blurb!, /From Pebble/);
  assert.ok(parseMemberList(fx('members-followers.html')).items.length > 0);
  const found = parseMemberFind(JSON.parse(fx('member-find.json')));
  assert.equal(found[0].name, 'member22');
  assert.equal(found[0].id, 1022);
  const reacted = parseReactionList(fx('post-reactions.html')).items;
  assert.equal(reacted[0].user.name, 'member24');
  assert.equal(reacted[0].reaction.title, 'Like');
});

test('bookmarks and latest activity', () => {
  const b = parseBookmarks(fx('bookmarks.html')).items;
  assert.ok(b.length > 0);
  assert.match(b[0].url, /threads\/gas-octopus/);
  const a = parseActivity(fx('activity.html')).items;
  assert.equal(a.length, 15);
  assert.ok(a[0].user && a[0].text && a[0].url && a[0].date);
});

test('media gallery: lists, image item, embed item with comments', () => {
  const list = parseMediaList(fx('media-list.html'));
  assert.ok(list.items.length >= 20);
  assert.ok(list.totalPages > 100);
  assert.equal(list.items[0].type, 'image');
  assert.ok(list.items[0].thumbnailUrl);
  assert.equal(parseMediaList(fx('media-albums.html')).items[0].type, 'album');

  const img = parseMediaItem(fx('media-item-image.html'));
  assert.equal(img.id, 213440);
  assert.equal(img.title, 'Cave dive');
  assert.equal(img.type, 'image');
  assert.equal(img.imageUrl, `${BASE}/media/cave-dive.213440/full`);
  assert.deepEqual([img.width, img.height], [1280, 720]);
  assert.equal(img.category?.id, 500);
  assert.equal(img.canComment, true);

  const embed = parseMediaItem(fx('media-item-embed.html'));
  assert.equal(embed.type, 'embed');
  assert.match(embed.embedHtml!, /youtube/);
  assert.equal(embed.comments[0].author.name, 'member66');
  assert.equal(embed.comments[0].author.id, 1066);
});

test('resources: list and detail', () => {
  const list = parseResourceList(fx('resources-list.html'));
  assert.equal(list.items.length, 20);
  assert.equal(list.items[0].title, 'SEA Temperature');
  assert.ok(list.items[0].tagLine);
  const r = parseResource(fx('resource.html'));
  assert.equal(r.id, 35);
  assert.equal(r.title, 'Dive Kit');
  assert.equal(r.version, '3.2.1');
  assert.equal(r.category?.id, 11);
  assert.equal(r.author?.name, 'member3');
  assert.match(r.descriptionHtml, /seahorses&#039;s current/);
  assert.ok(r.downloadUrl?.endsWith('/download'));
});

// ---------------------------------------------------------------- forms engine

test('forms: parse, change only what was asked, unchecked boxes are omitted', () => {
  const m = parseForm(fx('account-preferences.html'), '/preferences')!;
  assert.ok(m.fields.length > 50);
  const tz = m.fields.find((f) => f.name === 'user[timezone]')!;
  assert.ok(tz.options!.length > 50);
  const untouched = formBody(m);
  const changed = formBody(m, { 'user[timezone]': 'Asia/Dubai', 'alert[post_quote]': false });
  assert.equal(changed['user[timezone]'], 'Asia/Dubai');
  assert.equal('alert[post_quote]' in changed, false);
  for (const k of Object.keys(untouched))
    if (k !== 'user[timezone]' && k !== 'alert[post_quote]') assert.deepEqual(changed[k], untouched[k], k);
});

test('account.privacy: typed view of the real form, birthday options included', async () => {
  const { db } = make([['GET', '/account/privacy', () => reply.html(fx('account-privacy.html'))]]);
  const p = await db.account.privacy.get();
  assert.equal(p.showDobDate, true);
  assert.equal(p.showDobYear, true);
  assert.ok(['everyone', 'members', 'followed', 'none'].includes(p.allowViewProfile));
});

test('account.preferences: typed view of the real form', async () => {
  const { db } = make([['GET', '/account/preferences', () => reply.html(fx('account-preferences.html'))]]);
  const p = await db.account.preferences.get();
  assert.ok(p.timezone);
  assert.ok('post_quote' in p.alerts);
  assert.equal(typeof p.alerts.post_quote.push, 'boolean');
  assert.equal(typeof p.options.content_show_signature, 'boolean');
  assert.equal(p.choices.languages.length, 5);
  assert.deepEqual(p.choices.languages[0], { value: '1', label: 'English (US)' });
  assert.ok(p.choices.styles.some((o) => o.value === p.styleId));
  assert.ok(p.choices.timezones.length > 50);
  assert.ok(p.choices.timezones.find((o) => o.value === 'America/Los_Angeles')?.label.includes('Pacific Time (US & Canada)'));
});

test('forms.save: submits the full form, then verifies the change stuck', async () => {
  let saved: FormData | undefined;
  let tz = 'Europe/London';
  const form = () =>
    reply.html(
      page({
        loggedIn: true,
        body: `<form action="/community/account/preferences" method="post"><select name="user[timezone]"><option value="Europe/London"${tz === 'Europe/London' ? ' selected' : ''}>London</option><option value="Asia/Dubai"${tz === 'Asia/Dubai' ? ' selected' : ''}>Dubai</option></select><input type="checkbox" name="option[content_show_signature]" value="1" checked><textarea name="about_html"><p>a</p><p></p><p>b</p></textarea></form>`,
      }),
    );
  const { db } = make([
    ['GET', '/account/preferences', form],
    [
      'POST',
      '/account/preferences',
      async (r) => {
        saved = await r.formData();
        tz = String(saved.get('user[timezone]'));
        return reply.json({ status: 'ok', message: 'Your changes have been saved.' });
      },
    ],
  ]);
  const after = await db.account.preferences.update({ timezone: 'Asia/Dubai' });
  assert.equal(after.timezone, 'Asia/Dubai');
  assert.equal(saved!.get('option[content_show_signature]'), '1'); // untouched setting kept
  assert.equal(saved!.get('about_html'), '<p>a</p><p><br></p><p>b</p>'); // blank lines preserved

  tz = 'Europe/London';
  const stubborn = make([
    ['GET', '/account/preferences', form],
    ['POST', '/account/preferences', () => reply.json({ status: 'ok' })], // accepted but not applied
  ]);
  await assert.rejects(
    stubborn.db.account.preferences.update({ timezone: 'Asia/Dubai' }),
    (e: unknown) => isScubaTalkError(e, 'UNEXPECTED_RESPONSE') && /user\[timezone\]/.test(e.message),
  );
  await assert.rejects(db.account.preferences.update({ options: { not_a_real_option: true } }), (e: unknown) =>
    isScubaTalkError(e, 'VALIDATION'),
  );
});

// ---------------------------------------------------------------- media, push, additions

test('media.upload: category form → attachment upload → save-media', async () => {
  const calls: string[] = [];
  const { db } = make([
    [
      'GET',
      '/media/categories/500/add',
      () =>
        reply.html(
          page({
            loggedIn: true,
            body: '<form action="/community/media/save-media" method="post"><input type="hidden" name="attachment_hash" value="h"><input type="hidden" name="attachment_hash_combined" value=\'{"type":"xfmg_media","context":{"category_id":500},"hash":"h"}\'><input type="hidden" name="category_id" value="500"></form>',
          }),
        ),
    ],
    [
      'POST',
      /^\/attachments\/upload\?type=xfmg_media/,
      () => {
        calls.push('upload');
        return reply.json({ status: 'ok', attachment: { attachment_id: 9, temp_media_id: 77, media_hash: 'mh', media_type: 'image' } });
      },
    ],
    [
      'POST',
      '/media/save-media',
      async (r) => {
        const f = await r.formData();
        calls.push(`save:${f.get('category_id')}:${f.get('media[77][title]')}:${f.get('media[77][attachment_id]')}`);
        return reply.json({ status: 'ok', redirect: `${BASE}/media/reef.213999/` });
      },
    ],
  ]);
  const r = await db.media.upload({ categoryId: 500 }, new Blob(['x'], { type: 'image/png' }), 'reef.png', { title: 'Reef' });
  assert.deepEqual(r, { mediaId: 213999, url: `${BASE}/media/reef.213999/` });
  assert.deepEqual(calls, ['upload', 'save:500:Reef:9']);
});

test('push.subscribe sends the Web Push subscription the way the site script does', async () => {
  const { site, db } = make([['POST', '/index.php', () => reply.json({ status: 'ok', message: 'ok' })]]);
  await db.push.subscribe({ endpoint: 'https://relay.example/x', p256dh: 'BPk', auth: 'YXV0aA==' });
  const f = await site.calls('POST', '/index.php')[0].formData();
  assert.deepEqual(
    [f.get('endpoint'), f.get('key'), f.get('token'), f.get('encoding'), f.get('unsubscribed')],
    ['https://relay.example/x', 'BPk', 'YXV0aA==', 'aes128gcm', '0'],
  );
  assert.match(site.calls('POST', '/index.php')[0].url, /\?misc\/update-push-subscription$/);
});

test('members.find, ignore toggles to the requested state, forum filters, message filters', async () => {
  let ignored = false;
  const { site, db } = make([
    ['GET', /^\/members\/find\?/, () => reply.json(JSON.parse(fx('member-find.json')))],
    [
      'GET',
      '/members/5/',
      () =>
        reply.html(
          `<a href="/community/members/bo.5/ignore" data-xf-click="switch" data-sk-ignore="Ignore" data-sk-unignore="Unignore">${ignored ? 'Unignore' : 'Ignore'}</a>`,
        ),
    ],
    [
      'POST',
      '/members/5/ignore',
      () => {
        ignored = !ignored;
        return reply.json({ status: 'ok', switchKey: ignored ? 'unignore' : 'ignore' });
      },
    ],
    ['GET', /^\/forums\/94\/\?/, () => reply.html(fx('forum.html'))],
    ['GET', '/direct-messages/?starred=1', () => reply.html(fx('dm-list.html'))],
  ]);
  assert.equal((await db.members.find('mem'))[0].name, 'member22');
  assert.deepEqual(await db.members.find('c'), []);
  await db.members.ignore(5);
  await db.members.ignore(5); // already ignored: nothing sent
  assert.equal(ignored, true);
  await db.members.unignore(5);
  await db.members.unignore(5);
  assert.equal(ignored, false);
  assert.equal(site.calls('POST', '/members/5/ignore').length, 2);
  await db.forums.get(94, { order: 'reply_count', direction: 'desc', lastDays: 30 });
  assert.match(site.requests.find((r) => r.url.includes('/forums/94/'))!.url, /order=reply_count&direction=desc|last_days=30/);
  await db.messages.list({ starred: true });
});

test('reaction types are remembered from any thread page', async () => {
  const { db } = make([['GET', '/threads/672070/', () => reply.html(fx('thread.html'))]]);
  assert.deepEqual(db.reactionTypes, []);
  await db.threads.get(672070);
  assert.equal(db.reactionTypes.length, 8);
  assert.equal((await db.reactions.list())[0].title, 'Like');
});

test('resources: rating and rating count from the sidebar', () => {
  const r = parseResource(fx('resource-rated.html'));
  assert.equal(r.id, 32);
  assert.equal(r.rating, 5);
  assert.equal(r.ratingCount, 1);
  assert.ok(r.tabs.some((t) => t.startsWith('Reviews')));
  assert.equal(r.reviewCount, 1);
  assert.equal(r.iconUrl, 'https://scubaboard.com/community/data/resource_icons/0/32.jpg?1785793925');
  assert.deepEqual(r.reviews, [
    {
      id: 43,
      author: {
        id: 1003,
        name: 'member3',
        url: 'https://scubaboard.com/community/members/member3.1003/',
        avatarUrl: 'https://scubaboard.com/community/data/avatars/s/1/1003.jpg?1795954045',
      },
      rating: 5,
      date: 1795961395,
      version: '1.3',
      message: 'Wave scuba, watercraft with all the sunset lighthouse barracuda over the boat cove.',
    },
  ]);
  // Stars that can't be read give 0, not NaN.
  const noStars = fx('resource-rated.html').replace(/(class="ratingStars[^"]*"[^>]*?) title="[^"]*"/g, '$1');
  assert.equal(parseResource(noStars).reviews[0].rating, 0);
  // No reviews yet: an empty list and no count.
  const none = parseResource(fx('resource.html'));
  assert.deepEqual(none.reviews, []);
  assert.equal(none.reviewCount, undefined);
});

test('resources.download reports the external target without requesting it', async () => {
  const seen: string[] = [];
  const db = new ScubaTalk({
    minIntervalMs: 100,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(new Request(input, init).url);
      seen.push(u.host + u.pathname);
      return reply.redirect('https://divesafe.app/', 303);
    }) as typeof fetch,
  });
  assert.deepEqual(await db.resources.download(32), { url: 'https://divesafe.app/', external: true });
  assert.deepEqual(seen, ['scubaboard.com/community/resources/32/download']);
});

test('resources.download: non-web targets are refused; lookalike hosts are external; platform mode never follows', async () => {
  const to = (location: string) =>
    new ScubaTalk({ minIntervalMs: 100, fetch: (async () => reply.redirect(location, 302)) as unknown as typeof fetch });
  await assert.rejects(to('javascript:alert(1)').resources.download(32), (e: unknown) => isScubaTalkError(e, 'UNEXPECTED_RESPONSE'));
  assert.equal((await to('https://evilscubaboard.com/x').resources.download(32)).external, true);
  assert.equal((await to('https://www.scubaboard.com/community/attachments/x.1/').resources.download(32)).external, false);
  let redirectMode: string | undefined;
  const platform = new ScubaTalk({
    minIntervalMs: 100,
    cookieMode: 'platform',
    fetch: (async (_i: RequestInfo | URL, init?: RequestInit) => {
      redirectMode = init?.redirect;
      return reply.redirect('https://divesafe.app/', 302);
    }) as typeof fetch,
  });
  assert.equal((await platform.resources.download(32)).url, 'https://divesafe.app/');
  assert.equal(redirectMode, 'manual');
});

test('posts.vote returns the new vote and score; toggleSolution posts to mark-solution', async () => {
  let mine: 'up' | null = null;
  const site = createMockSite([
    token,
    [
      'POST',
      /^\/posts\/9\/vote\?type=up$/,
      () => {
        mine = mine ? null : 'up';
        return reply.json({ status: 'ok', vote: mine, voteScore: mine ? 1 : 0, voteScoreShort: mine ? '1' : '0' });
      },
    ],
    ['POST', '/posts/9/mark-solution', () => reply.json({ status: 'ok', switchKey: 'unmark' })],
  ]);
  const db = new ScubaTalk({ fetch: site.fetch, minIntervalMs: 100, timing: { sleep: async () => {} } });
  assert.deepEqual(await db.posts.vote(9, 'up'), { vote: 'up', score: 1 });
  assert.deepEqual(await db.posts.vote(9, 'up'), { vote: null, score: 0 });
  await db.posts.toggleSolution(9);
  assert.equal(site.calls('POST', '/posts/9/mark-solution').length, 1);
});
