// Read-only survey of the site's routes and forms, for mapping new API surface.
// Loads pages and form overlays with a logged-in session, never submits anything.
// SB_LOGIN=... SB_PASSWORD=... node scripts/survey-site.ts <outDir>
// Writes <outDir>/pages/*.html, <outDir>/forms.json (every form: action, method, fields) and <outDir>/routes.json (every in-site link pattern seen).
import { mkdirSync, writeFileSync } from 'node:fs';
import { ScubaTalk } from '../src/index.ts';
import { dom } from '../src/parse.ts';

const out = process.argv[2];
if (!out || !process.env.SB_LOGIN || !process.env.SB_PASSWORD)
  throw new Error('usage: SB_LOGIN=… SB_PASSWORD=… node scripts/survey-site.ts <outDir>');
mkdirSync(`${out}/pages`, { recursive: true });

const db = new ScubaTalk({ minIntervalMs: 1200 });
await db.auth.login(process.env.SB_LOGIN, process.env.SB_PASSWORD);
const me = (await db.auth.me())!;

const forms: Record<string, unknown[]> = {};
const routes = new Map<string, Set<string>>();
const status: Record<string, string> = {};

/** Generalize a site path into a route pattern: /threads/foo.123/page-2 → /threads/{slug}.{id}/page-{n} */
const pattern = (path: string) =>
  path
    .replace(/^\/community/, '')
    .replace(/\/[^/?#]*?\.(\d+)(?=\/|$)/g, '/{slug}.{id}')
    .replace(/\/\d+(?=\/|$)/g, '/{id}')
    .replace(/page-\d+/, 'page-{n}')
    .replace(/post-\d+/, 'post-{id}')
    .replace(/#.*$/, '')
    .replace(/\?.*$/, (q) => `?${[...new URLSearchParams(q.slice(1)).keys()].sort().join('&')}`);

function extract(name: string, html: string) {
  const root = dom(html);
  for (const a of root.querySelectorAll('a[href], [data-href], [data-url]')) {
    const href = a.getAttribute('href') ?? a.getAttribute('data-href') ?? a.getAttribute('data-url') ?? '';
    const u = new URL(href, 'https://scubaboard.com/community/');
    if (
      u.hostname.endsWith('scubaboard.com') &&
      u.pathname.startsWith('/community/') &&
      !/\.(css|js|png|jpe?g|gif|svg|webp|ico)$/.test(u.pathname)
    ) {
      const p = pattern(u.pathname + u.search);
      if (!routes.has(p)) routes.set(p, new Set());
      if (routes.get(p)!.size < 3) routes.get(p)!.add(name);
    }
  }
  forms[name] = root
    .querySelectorAll('form')
    .map((f) => ({
      action: f.getAttribute('action'),
      method: f.getAttribute('method') ?? 'get',
      enctype: f.getAttribute('enctype') ?? undefined,
      xfInit: f.getAttribute('data-xf-init') ?? undefined,
      fields: f.querySelectorAll('input[name], select[name], textarea[name]').map((el) => {
        const field: Record<string, unknown> = {
          name: el.getAttribute('name'),
          tag: el.tagName.toLowerCase(),
          type: el.getAttribute('type') ?? undefined,
        };
        const value = el.getAttribute('value');
        if (value && !/^_xf|token|hash|challenge|password/i.test(field.name as string) && value.length < 80) field.value = value;
        if (el.tagName === 'SELECT')
          field.options = el
            .querySelectorAll('option')
            .map((o) => `${o.getAttribute('value')}=${o.text.trim()}`)
            .slice(0, 25);
        if (el.hasAttribute('checked')) field.checked = true;
        return field;
      }),
      uploads: f
        .querySelectorAll('[data-upload-href], [data-upload-url], input[type=file]')
        .map((u) => u.getAttribute('data-upload-href') ?? u.getAttribute('data-upload-url') ?? u.getAttribute('name')),
    }))
    .filter((f) => f.action !== '/community/search/search' || name.startsWith('search'));
}

async function grab(name: string, path: string) {
  try {
    const { text: html, url } = await db.page(path);
    writeFileSync(`${out}/pages/${name}.html`, html.replace(/\d{10}(?:,|%2C)[0-9a-f]{32}/gi, '<csrf>'));
    extract(name, html);
    status[name] = `200 ${url.replace('https://scubaboard.com/community', '')}`;
    return html;
  } catch (e) {
    status[name] = `ERR ${(e as { status?: number }).status ?? ''} ${(e as Error).message.slice(0, 120)}`;
    return '';
  }
}
const firstLink = (html: string, re: RegExp) => html.match(re)?.[1];

const thread = 672070;
const myPost = 10860875; // a reply by the user
const opPost = 10859737; // first post of the user's own thread
const forum = 94;

const plan: [string, string][] = [
  // account & profile editing
  ['account', '/account/'],
  ['account-details', '/account/account-details'],
  ['account-security', '/account/security'],
  ['account-privacy', '/account/privacy'],
  ['account-preferences', '/account/preferences'],
  ['account-signature', '/account/signature'],
  ['account-avatar', '/account/avatar'],
  ['account-banner', '/account/banner'],
  ['account-email', '/account/email'],
  ['account-two-step', '/account/two-step'],
  ['account-connected', '/account/connected-accounts'],
  ['account-following', '/account/following'],
  ['account-ignored', '/account/ignored'],
  ['account-bookmarks', '/account/bookmarks'],
  ['account-reactions', '/account/reactions'],
  ['account-upgrades', '/account/upgrades'],
  ['account-alerts', '/account/alerts'],
  ['account-username', '/account/username'],
  // members
  ['members', '/members/'],
  ['member-me', `/members/${me.id}/`],
  ['member-about', `/members/${me.id}/about`],
  ['member-recent', `/members/${me.id}/recent-content`],
  ['member-following', `/members/${me.id}/following`],
  ['member-followers', `/members/${me.id}/followers`],
  ['member-latest-activity', `/members/${me.id}/latest-activity`],
  ['member-find', '/members/find?q=wayw'],
  ['online', '/online/'],
  // threads & posts
  ['thread', `/threads/${thread}/`],
  ['thread-votes', `/threads/${thread}/?order=vote_score`],
  ['thread-reply', `/threads/${thread}/reply`],
  ['thread-edit', `/threads/${thread}/edit`],
  ['thread-tags', `/threads/${thread}/tags`],
  ['thread-watch', `/threads/${thread}/watch`],
  ['thread-poll-create', `/threads/${thread}/poll/create`],
  ['thread-change-type', `/threads/${thread}/change-type`],
  ['post-react', `/posts/${opPost}/react`],
  ['post-reactions', `/posts/${opPost}/reactions`],
  ['post-report', `/posts/${opPost}/report`],
  ['post-delete', `/posts/${myPost}/delete`],
  ['post-history', `/posts/${myPost}/history`],
  ['post-bookmark', `/posts/${opPost}/bookmark`],
  ['post-ip', `/posts/${myPost}/ip`],
  ['post-share', `/posts/${opPost}/share`],
  // forums
  ['forum', `/forums/${forum}/`],
  ['forum-filters', `/forums/${forum}/filters`],
  ['forum-post-thread', `/forums/${forum}/post-thread`],
  ['forum-watch', `/forums/${forum}/watch`],
  ['forum-sorted', `/forums/${forum}/?order=reply_count&direction=desc`],
  ['create-thread-chooser', '/forums/-/create-thread'],
  ['watched-forums', '/watched/forums'],
  ['watched-threads', '/watched/threads'],
  // feeds
  ['whats-new', '/whats-new/'],
  ['whats-new-threads', '/whats-new/threads/'],
  ['whats-new-unread', '/whats-new/posts/?unread=1'],
  ['whats-new-activity', '/whats-new/latest-activity'],
  ['whats-new-profile-posts', '/whats-new/profile-posts/'],
  ['whats-new-media', '/whats-new/media/'],
  ['whats-new-resources', '/whats-new/resources/'],
  ['featured', '/featured/'],
  // search
  ['search-form', '/search/'],
  ['search-form-posts', '/search/?type=post'],
  ['search-form-media', '/search/?type=xfmg_media'],
  ['search-form-resources', '/search/?type=resource'],
  ['tags', '/tags/'],
  // direct messages
  ['dm-list', '/direct-messages/'],
  ['dm-starred', '/direct-messages/?starred=1'],
  ['dm-add', '/direct-messages/add'],
  ['dm-view', '/direct-messages/2172549/'],
  ['dm-invite', '/direct-messages/2172549/invite'],
  // media gallery
  ['media', '/media/'],
  ['media-albums', '/media/albums/'],
  ['media-add', '/media/add'],
  ['media-album-create', '/media/albums/create'],
  ['media-mine', `/media/users/${me.id}/`],
  // resources
  ['resources', '/resources/'],
  ['resources-add', '/resources/add'],
  ['resources-mine', `/resources/authors/${me.id}/`],
  ['resource', '/resources/35/'],
  ['resource-edit', '/resources/35/edit'],
  ['resource-update', '/resources/35/post-update'],
  ['resource-updates', '/resources/35/updates'],
  ['resource-reviews', '/resources/35/reviews'],
  ['resource-history', '/resources/35/history'],
  ['resource-rate', '/resources/35/rate'],
  ['resource-watch', '/resources/35/watch'],
  // misc
  ['help', '/help/'],
  ['terms', '/help/terms/'],
  ['rules', '/help/rules/'],
  ['contact', '/misc/contact'],
  ['trader', `/trader/history?user_id=${me.id}`],
  ['chat', '/chat/'],
  ['style-chooser', '/misc/style'],
  ['language-chooser', '/misc/language'],
  ['cookies', '/misc/cookies'],
  ['lost-password', '/lost-password/'],
];

for (const [name, path] of plan) {
  const html = await grab(name, path);
  if (name === 'media') {
    const item = firstLink(html, /href="\/community\/media\/([^"/]+\.\d+)\/"/);
    if (item) {
      await grab('media-item', `/media/${item}/`);
      await grab('media-item-edit', `/media/${item}/edit`);
      await grab('media-item-report', `/media/${item}/report`);
    }
    const album = firstLink(html, /href="\/community\/media\/albums\/([^"/]+\.\d+)\/"/);
    if (album) await grab('media-album', `/media/albums/${album}/`);
    const cat = firstLink(html, /href="\/community\/media\/categories\/([^"/]+\.\d+)\/"/);
    if (cat) await grab('media-category', `/media/categories/${cat}/`);
  }
  if (name === 'resources') {
    const cat = firstLink(html, /href="\/community\/resources\/categories\/([^"/]+\.\d+)\/"/);
    if (cat) await grab('resource-category', `/resources/categories/${cat}/`);
  }
  if (name === 'member-me') {
    const pp = firstLink(html, /href="\/community\/profile-posts\/(\d+)\/"/);
    if (pp) await grab('profile-post', `/profile-posts/${pp}/`);
  }
}

// JS config: upload limits, push key, editor settings
const home = await db.page('/');
const cfg = home.text.match(/XF\.config\s*=\s*(\{[\s\S]*?\});/)?.[1] ?? '';
writeFileSync(`${out}/xf-config.js`, cfg.replace(/\d{10}(?:,|%2C)[0-9a-f]{32}/gi, '<csrf>'));
const sw = await db.page('/service_worker.js').then(
  (r) => r.text,
  () => '',
);
writeFileSync(`${out}/service_worker.js`, sw);

writeFileSync(`${out}/forms.json`, JSON.stringify(forms, null, 1));
writeFileSync(`${out}/routes.json`, JSON.stringify(Object.fromEntries([...routes].sort().map(([k, v]) => [k, [...v]])), null, 1));
writeFileSync(`${out}/status.json`, JSON.stringify(status, null, 1));
console.log(
  Object.entries(status)
    .map(([k, v]) => `${v.startsWith('200') ? 'ok ' : '-- '} ${k.padEnd(26)} ${v}`)
    .join('\n'),
);
console.log(`\n${Object.values(forms).flat().length} forms, ${routes.size} route patterns`);
