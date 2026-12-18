// Re-save test fixtures from the live site after a ScubaBoard theme or XenForo update.
// SB_LOGIN=... SB_PASSWORD=... node scripts/refresh-fixtures.ts [name ...]
// Read-only. Fixtures that come from write actions (add-reply, edit-save, react) are listed but must be re-captured by hand.
// Every page is scrubbed and anonymised (scripts/anonymise-fixtures.ts) before it's written, so real members never
// reach the repo. Still review the git diff before committing.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dom, ScubaTalk } from '../src/index.ts';
import { anonymise } from './anonymise-fixtures.ts';

const db = new ScubaTalk({ minIntervalMs: 1500 });
const guest = new ScubaTalk({ minIntervalMs: 1500 });

/** Just the page's content block (forms, lists), wrapped in a minimal logged-in page. */
const content = (page: string) =>
  `<!DOCTYPE html>\n<html data-template="page" data-logged-in="true" data-csrf="1700000000,00000000000000000000000000000000"><body>\n${dom(page).querySelector('.p-body-pageContent')?.outerHTML ?? ''}\n</body></html>\n`;

/** Another member to show (profile, followers, mentions): the first one who replied in the feedback thread. */
let other: { id: number; name: string } | undefined;
const someone = async () => {
  const me = (await db.auth.me())!;
  other ??= (await db.threads.get(672070)).items.map((p) => p.author).find((a) => a.id && a.id !== me.id) as { id: number; name: string };
  return other;
};

const pages: Record<string, () => Promise<string>> = {
  'guest-home.html': async () => (await guest.page('/')).text,
  'login.html': async () => (await guest.page('/login/')).text,
  'thread-page2.html': async () => (await guest.page('/threads/671670/page-2')).text,
  'forum-list.html': async () => (await db.page('/forums/')).text,
  'forum.html': async () => (await db.page('/forums/265/')).text,
  'thread.html': async () => (await db.page('/threads/672070/')).text,
  // An article thread (ScubaBoard Articles): the first post is `message--article`. Committed trimmed to two posts.
  'thread-article.html': async () => (await db.page('/threads/618234/')).text,
  'search.html': async () => {
    const s = await db.search.query('nitrox');
    return (await db.page(s.url)).text;
  },
  'alerts.html': async () => (await db.page('/account/alerts')).text,
  'alerts-popup.json': async () => JSON.stringify(await db.ajax('/account/alerts-popup')),
  'dm-list.html': async () => (await db.page('/direct-messages/')).text,
  'dm-view.html': async () => {
    const first = (await db.messages.list()).items[0];
    if (!first) throw new Error('account has no direct messages');
    return (await db.page(first.url)).text;
  },
  'member.html': async () => (await db.page(`/members/${(await someone()).id}/`)).text,
  // Personal profile values (birthday, location, gender, occupation, social handles) are replaced.
  'member-about.html': async () =>
    String((await db.ajax(`/members/${(await someone()).id}/about`)).html?.content ?? '').replace(
      /(<dt>(Birthday|Location|Gender|Occupation|Facebook|LinkedIn)<\/dt>\s*<dd>)[\s\S]*?(<\/dd>)/g,
      '$1redacted$3',
    ),
  'whats-new-posts.html': async () => (await db.page('/whats-new/posts/')).text,
  'watched-threads.html': async () => (await db.page('/watched/threads')).text,
  'new-thread-form.html': async () => (await db.page('/forums/265/post-thread')).text,
  // Posts after a date (`threads.newPosts`): just before the 4th-newest post, so the site sends the newest three and
  // its "There are more posts to display" notice.
  'new-posts.json': async () => {
    const posts = (await db.threads.latest(672070)).items;
    const after = posts.at(-4)!.date - 1;
    return JSON.stringify(await db.ajax(`/threads/672070/new-posts?after=${after}`));
  },
  'edit-form.json': async () => {
    const mine = (await db.search.byMember((await db.auth.me())!.id)).items.find((i: { postId?: number }) => i.postId);
    if (!mine) throw new Error('account has no posts to open in the editor');
    return JSON.stringify(await db.ajax(`/posts/${mine.postId}/edit`));
  },
  // 0.3+ coverage
  'thread-votes.html': async () => (await db.page('/threads/672070/?order=vote_score')).text,
  'post-reactions.html': async () => (await db.page('/posts/10859737/reactions')).text,
  'members-following.html': async () => (await db.page(`/members/${(await db.auth.me())!.id}/following`)).text,
  'members-followers.html': async () => (await db.page(`/members/${(await someone()).id}/followers`)).text,
  'member-find.json': async () => JSON.stringify(await db.ajax('/members/find', { fields: { q: (await someone()).name.slice(0, 3) } })),
  'bookmarks.html': async () => (await db.page('/account/bookmarks')).text,
  'activity.html': async () => (await db.page('/whats-new/latest-activity')).text,
  'watched-forums.html': async () => (await db.page('/watched/forums')).text,
  'account-preferences.html': async () => (await db.page('/account/preferences')).text,
  'account-privacy.html': async () => (await db.page('/account/privacy')).text,
  'account-two-step.html': async () => {
    await db.account.twoStep.confirmPassword(process.env.SB_PASSWORD!);
    return (await db.page('/account/two-step')).text;
  },
  'media-list.html': async () => (await db.page('/media/')).text,
  'media-albums.html': async () => (await db.page('/media/albums/')).text,
  'media-item-image.html': async () => (await db.page('/media/213440/')).text,
  'media-item-embed.html': async () => (await db.page('/media/213433/')).text,
  'resources-list.html': async () => (await db.page('/resources/')).text,
  'resource.html': async () => (await db.page('/resources/35/')).text,
  'resource-rated.html': async () => (await db.page('/resources/32/')).text,
  'poll-thread-voted.html': async () => (await db.page('/threads/529651/')).text,
  'poll-results.json': async () => JSON.stringify(await db.ajax('/threads/529651/poll/results')),
  // Site chat: the chat block and its config script only, the last five rows (public messages), the visitor's id dropped.
  'chat.html': async () => {
    const page = (await db.page('/chat/')).text;
    const block = page.slice(page.indexOf('<div id="siropuChat"'), page.indexOf('</form>', page.indexOf('siropu-chat-form')) + 7);
    const cfg = page.match(/XF\.extendObject\(XF\.SiropuChat\.prototype[\s\S]*?\}\);/)?.[0].replace(/userId: \d+/, 'userId: 1') ?? '';
    const rows = block.match(/<li class="siropuChatMessageRow[\s\S]*?<\/li>/g) ?? [];
    let trimmed = block.replace(/<form id="siropuChatSettings">[\s\S]*?<\/form>/, '<form id="siropuChatSettings"></form>');
    for (const r of rows.slice(0, -5)) trimmed = trimmed.replace(r, '');
    return `<!DOCTYPE html>\n<html data-template="siropu_chat_page" data-logged-in="true" data-csrf="1700000000,00000000000000000000000000000000"><body>\n<div class="p-body-pageContent">\n${trimmed}\n</div>\n<script>\nXF.ready(() =>\n{\n\t${cfg}\n});\n</script>\n</body></html>\n`;
  },
  // The poll (read-only), from two messages back so the reply carries rows.
  'chat-update.json': async () => {
    const { lastId } = await db.chat.room();
    const r = await db.ajax('/chat/update', {
      method: 'POST',
      idempotent: true,
      fields: { channel: 'room', room_id: 1, 'last_id[1]': lastId - 2, is_chat_page: 1 },
    });
    return `${JSON.stringify({ ...r, visitor: undefined }, null, 1)}\n`;
  },
  // The thread search form (prefixes, forums, orders, search types).
  'search-form.html': async () => content((await db.page('/search/?type=post')).text),
  'resource-updates.html': async () => content((await db.page('/resources/35/updates')).text),
  // The poll with the user list requested (users map: activity per member); messages dropped.
  'chat-update-users.json': async () => {
    const { lastId, users } = await db.chat.room();
    const r = await db.ajax('/chat/update', {
      method: 'POST',
      idempotent: true,
      // The ids the page lists, so known members come back without their row (as in the saved reply).
      fields: {
        channel: 'room',
        room_id: 1,
        'last_id[1]': lastId,
        is_chat_page: 1,
        user_last_update: 0,
        'users[1][]': users.map((u) => u.id),
      },
    });
    const rooms = r.rooms as Record<string, { messages?: string }>;
    if (rooms?.[1]) rooms[1].messages = '';
    return `${JSON.stringify({ ...r, visitor: undefined }, null, 1)}\n`;
  },
  'formatting.json': async () => {
    // Rendered output of each formatting case, via the reply preview (nothing is posted).
    const cases: Record<string, string> = JSON.parse(readFileSync(new URL('../test/fixtures/formatting.json', import.meta.url), 'utf8'));
    const inputs: Record<string, string> = {
      inline:
        '<p><b>bold</b> <i>italic</i> <u>underline</u> <s>strike</s> <a href="https://example.com">link</a> <span style="color: rgb(226, 80, 65)">red</span> <code>x</code></p>',
      lists: '<ul><li>one</li><li>two<ul><li>nested</li></ul></li></ul><ol><li>first</li><li>second</li></ol>',
      headings: '<h2>Heading 2</h2><h3>Heading 3</h3><p style="text-align: center">centered</p><hr>',
      plainQuote: '<blockquote><p>anonymous quote</p></blockquote>',
      mention: `<p>@${(await someone()).name} thanks</p>`,
      bbcode:
        '<p>[SPOILER=Title]hidden[/SPOILER]</p><p>[ICODE]inline code[/ICODE]</p><p>[CODE]const a = 1;[/CODE]</p><p>[INDENT]indented[/INDENT]</p>',
      table: '<table><tbody><tr><th>Gas</th><th>MOD</th></tr><tr><td>EAN32</td><td>34 m</td></tr></tbody></table>',
      media: '<p>https://www.youtube.com/watch?v=dQw4w9WgXcQ</p>',
      imageUrl: '<p><img src="https://scubaboard.com/community/data/assets/logo/sblogo.png" alt="logo"></p>',
      emoji: '<p>🙂 :) :D</p>',
    };
    for (const [k, html] of Object.entries(inputs)) cases[k] = await db.threads.preview(672070, html);
    cases.quote = await db.threads.preview(672070, `${await db.posts.quote(10859883)}<p>reply under quote</p>`);
    // attachHtml / attachBbcode need a temporary upload; they're kept as captured.
    return JSON.stringify(cases, null, 1);
  },
};
const manual = [
  'add-reply.json, edit-save.json, react.json (replies to write actions)',
  'poll-thread.html (needs a poll you have not voted in)',
  'bookmark-form.json (GET /posts/{id}/bookmark as JSON for a post you bookmarked with a note and a label; remove it after)',
  'formatting.json attachHtml/attachBbcode entries (need a temporary attachment)',
];

/** Strip values that are secret or change on every request. */
const scrub = (s: string) =>
  s
    .replace(/\d{10},[0-9a-f]{32}/g, '1700000000,00000000000000000000000000000000')
    .replace(/\d{10}%2C[0-9a-f]{32}/gi, '1700000000%2C00000000000000000000000000000000')
    .replace(/(webauthn_challenge\\?" value=\\?")[^"\\]+/g, '$1x')
    .replace(/(name=\\?"attachment_hash\\?" value=\\?")[0-9a-f]{32}/g, `$1${'0'.repeat(32)}`)
    // The same hash inside attachment_hash_combined (HTML-escaped JSON).
    .replace(/(&quot;hash&quot;:&quot;)[0-9a-f]{32}/g, `$1${'0'.repeat(32)}`)
    .replace(/([?&]t=)\d{10}(?:,|%2C)[0-9a-f]{32}/gi, '$11700000000%2C00000000000000000000000000000000')
    .replace(/([?&]|&amp;)hash=[0-9a-f]{16,}/g, '$1hash=0');

const wanted = process.argv.slice(2);
if (!process.env.SB_LOGIN || !process.env.SB_PASSWORD) throw new Error('set SB_LOGIN and SB_PASSWORD');
await db.auth.login(process.env.SB_LOGIN, process.env.SB_PASSWORD);

const fresh: Record<string, string> = {};
for (const [name, load] of Object.entries(pages)) {
  if (wanted.length && !wanted.includes(name)) continue;
  try {
    fresh[name] = scrub(await load());
  } catch (e) {
    console.log('failed ', name, (e as Error).message);
    process.exitCode = 1;
  }
}
// Anonymised together so a member gets one placeholder across the new files; numbers used by the others are skipped.
const dir = new URL('../test/fixtures/', import.meta.url);
const kept = readdirSync(dir).filter((f) => /\.(html|json)$/.test(f) && !(f in fresh));
const { files, leftovers, failures } = anonymise(
  fresh,
  kept.map((f) => readFileSync(new URL(f, dir), 'utf8')),
);
if (failures.length) {
  // Nothing is written while a member name survives anonymisation.
  console.error(`not saved: member names left in place:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
for (const [name, text] of Object.entries(files)) {
  writeFileSync(new URL(name, dir), text);
  console.log('saved  ', name);
}
if (leftovers.length) console.log(`check by hand (real name or id still present):\n  ${leftovers.join('\n  ')}`);
console.log(`by hand:\n  ${manual.join('\n  ')}`);
console.log('Next: update the tests to the new placeholders, npm test, then review `git diff test/fixtures` before committing.');
