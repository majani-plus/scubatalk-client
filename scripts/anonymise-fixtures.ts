// Replace real members and what they wrote in saved pages with placeholders, keeping the markup intact.
// node scripts/anonymise-fixtures.ts [name ...]   (default: every file in test/fixtures, rewritten in place)
//
// - Members (anyone with a username link, avatar, post, quote or chat row) become `memberN`, id `1000 + N`, numbered in
//   order of first appearance; numbers already used by other fixtures are skipped. Ids are rewritten wherever the site
//   puts a member id: data-user-id, member/author URLs and slugs, avatar paths and classes, quote attributes, user_id.
// - Member-written text (posts, DMs, chat, signatures, snippets, titles, custom user titles, locations, JSON-LD, URL
//   slugs) is rewritten word by word: each word becomes a sea-themed word of the same length, chosen by a hash of the
//   word, so a title reads the same in a list, a heading and a slug. Numbers, punctuation, entities, links, common
//   short words, markup and site chrome are kept. Placeholder words map to themselves, so running it twice changes
//   nothing.
// - Email addresses become user@example.com.
// It prints any real name or id still left in the output: check those by hand before committing.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { type HTMLElement, type Node, parse } from 'node-html-parser';

// ---------------------------------------------------------------- words

const KEEP = new Set(
  `a an the and or but of to in on at for with is are was were be been being it its this that these those i you he she we
  they me my your our their his her them us not no yes so if as by from have has had do does did can could will would
  should just all some any about more most there then than what when where which who how up out into over also very too
  only even well here now get got like one two go scubaboard`.split(/\s+/),
);
const VOCAB = `fin bay sea gas air dry wet log map net ray eel cod kit sun fog jet rib oar mud tug cay ebb hut
  reef tank mask kelp wave tide boat dive buoy sand rock fish gear hood suit line reel deep calm cove crab wall knot rope
  dock pier gulf surf salt foam cave
  coral drift shore wreck light swell depth scuba float chart gauge valve strap glove flare ocean water beach brine cliff
  inlet trout squid shark whale
  bubble harbor island lagoon anchor marine oyster ascent safety cavern canyon pebble mussel turtle saline breeze sunset
  spring signal ripple tackle
  current surface shallow compass harness lantern morning weather journey mooring seaweed dolphin octopus pelican sponges
  channel horizon estuary tropics
  seafloor seagrass nautical buoyancy currents mangrove pressure distance platform sunlight starfish seahorse lifeline
  headland
  shipwreck coastline waterline lifeguard sandstone seahorses anchorage barracuda submarine snorkeler sailcloth tidewater
  underwater lighthouse nudibranch wavelength breakwater coastguard freshwater visibility expedition watercraft
  temperature observation photography submersible archipelago bathymetric thermocline
  conservation oceanography navigational shipbuilding photographer`.split(/\s+/);
const VOCAB_SET = new Set(VOCAB);
const byLength = (n: number): string[] => {
  if (n === 2) return ['up', 'go', 'on', 'so', 'at', 'we', 'do', 'to', 'in', 'by'];
  const list = VOCAB.filter((w) => w.length === Math.min(n, 12));
  return list.length ? list : byLength(n - 1);
};
const hash = (s: string) => createHash('sha1').update(s).digest().readUInt32BE(0);

/** One word → a placeholder word of the same length and case. Short, common and placeholder words stay. */
export const word = (w: string) => {
  const lower = w.toLowerCase();
  if (w.length < 2 || /\d/.test(w) || KEEP.has(lower) || VOCAB_SET.has(lower)) return w;
  const list = byLength(w.length);
  const out = list[hash(lower) % list.length];
  if (w.length > 1 && w === w.toUpperCase()) return out.toUpperCase();
  return w[0] === w[0].toUpperCase() && w[0] !== w[0].toLowerCase() ? out[0].toUpperCase() + out.slice(1) : out;
};
const BBCODE =
  /\[\/?(?:quote|b|i|u|s|url|img|media|attach|spoiler|ispoiler|code|icode|php|html|indent|list|\*|color|size|font|left|center|right|justify|user|table|tr|td|th|heading|plain|hr)(?:[= ][^\]]*)?\]/i;
/** Free text (raw HTML text or plain): entities, BBCode tags and emails are kept, words replaced, links via `link`. */
export const prose = (s: string) =>
  s.replace(
    new RegExp(
      `(&#?\\w+;|${BBCODE.source}|[\\w.%+-]+@[\\w-]+(?:\\.[\\w-]+)+)|((?:https?:\\/\\/|www\\.)[^\\s<"\\]]+)|([\\p{L}\\p{N}]+)`,
      'giu',
    ),
    (m, keep, url, w) => (keep ? m : url ? link(url) : word(w)),
  );
/** Links members posted: the host stays (and the whole link for sites whose paths carry no people), path words change. */
const KEEP_HOSTS = /(^|\.)(scubaboard\.com|youtube\.com|youtu\.be|ytimg\.com|vimeo\.com|divekit\.app|example\.com|vgy\.me)$/;
export const link = (u: string) => {
  const m = u.match(/^((?:https?:\/\/)?([^/?#\s]+))(.*)$/s);
  if (!m || KEEP_HOSTS.test(m[2].toLowerCase()) || /^www\.scubaboard\.com$/i.test(m[2])) return u;
  return m[1] + m[3].replace(/%[0-9a-f]{2}|\p{L}+/giu, (w) => (w[0] === '%' ? w : word(w)));
};
const slug = (s: string) =>
  s
    .split('-')
    .map((p) => word(p).toLowerCase())
    .join('-');

// ---------------------------------------------------------------- members

const PLACEHOLDER = /^member(\d+)$/;
type Member = { n: number; name: string; id: number };
type Run = { byId: Map<number, Member>; byName: Map<string, Member>; next: number; titles: Set<string> };

const STOCK_TITLES = new Set(['Contributor', 'Registered', 'Diver', 'ScubaBoard Supporter', 'Banned', 'Staff member', 'Moderator']);
const CONTENT_LINK =
  /^(?:https:\/\/(?:www\.)?scubaboard\.com)?\/community\/(?:threads|media|media\/albums|resources|direct-messages)\/[\w-]+\.\d+\/(?:post-\d+|update\/\d+\/|review\/\d+\/|unread|latest)?$/;
const MEMBER_URL = /\/(?:members|users|authors)\/(?:([\w-]+)\.)?(\d+)\//;

const cls = (el: HTMLElement) => ` ${el.getAttribute('class') ?? ''} `;
const has = (el: HTMLElement, ...names: string[]) => names.some((n) => cls(el).includes(` ${n} `));
const isEl = (n: Node): n is HTMLElement => n.nodeType === 1;
// `pre` and `noscript` hold markup (code blocks, the editor's fallback textarea): parse them as elements.
const OPTIONS = { comment: false, blockTextElements: { script: true, style: true } };

/** Members named on a page: [id, name] (either may be missing). */
function membersIn(html: string): [number | undefined, string | undefined][] {
  const out: [number | undefined, string | undefined][] = [];
  const root = parse(html, OPTIONS);
  for (const el of root.querySelectorAll('[data-user-id], [data-author], [data-quote], [data-username], a[href*="/members/"]')) {
    const id = Number(el.getAttribute('data-user-id') ?? el.getAttribute('href')?.match(MEMBER_URL)?.[2] ?? '') || undefined;
    let name: string | undefined;
    if (has(el, 'username')) name = el.text.trim().replace(/^@/, '');
    name ||=
      el.getAttribute('data-username')?.replace(/^@/, '') ??
      el.getAttribute('data-author') ??
      el.getAttribute('data-quote') ??
      (el.getAttribute('data-user-id') && (el.getAttribute('title') ?? el.querySelector('img[alt]')?.getAttribute('alt'))) ??
      (el.getAttribute('data-user-id') ? el.querySelector('[role="img"][aria-label]')?.getAttribute('aria-label') : undefined) ??
      undefined;
    const quoted = el.getAttribute('data-attributes')?.match(/member: (\d+)/)?.[1];
    out.push([quoted ? Number(quoted) : id, name ? decode(name) : undefined]);
  }
  // "Liked by" bars list members as plain <bdi> text.
  for (const el of root.querySelectorAll('.reactionsBar-link bdi')) out.push([undefined, decode(el.text.trim())]);
  // Names in query strings: "start conversation" links (?to=Ann+B), member searches.
  for (const m of html.matchAll(NAME_QUERY)) out.push([undefined, queryValue(m[2])]);
  // Activity and alerts name the post's author only in the link text: "reacted to <a href=…/posts/1/>ann's post</a>".
  for (const m of html.matchAll(/\/(?:posts|profile-posts)\/\d+\/"[^>]*>([^<]+?)(?:'|&#039;)s (?:post|profile post|status|comment)/g))
    out.push([undefined, decode(m[1])]);
  return out;
}

/** Query parameters whose value is a member name. */
const NAME_QUERY = /([?&](?:amp;)?(?:to|username|recipients)=)([^"'&#\s]+)/g;
const queryValue = (v: string) => {
  try {
    return decode(decodeURIComponent(v.replace(/\+/g, ' ')));
  } catch {
    return v;
  }
};

const decode = (s: string) =>
  s.replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e: string) => {
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    if (e[0] !== '#') return named[e.toLowerCase()] ?? m;
    return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });
const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function addMember(run: Run, id: number | undefined, name: string | undefined, placeholderIds: Set<number>) {
  if ((name && PLACEHOLDER.test(name)) || (id !== undefined && placeholderIds.has(id))) return; // already anonymised
  const known = (id !== undefined && run.byId.get(id)) || (name !== undefined && run.byName.get(name)) || undefined;
  const m = known ?? { n: run.next, name: `member${run.next}`, id: 1000 + run.next };
  if (!known) run.next++;
  if (id !== undefined && id !== m.id) run.byId.set(id, m);
  if (name) run.byName.set(name, m);
}

// ---------------------------------------------------------------- one HTML document or fragment

type Edit = [start: number, end: number, text: string];
const applyEdits = (s: string, edits: Edit[]) => {
  let out = s;
  for (const [a, b, t] of edits.sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + t + out.slice(b);
  return out;
};

/** Pass 1: rewrite member-written text found by structure (text nodes, textareas, JSON-LD). Records titles. */
function rewriteText(html: string, run: Run, fragmentIsProse = false): string {
  const edits: Edit[] = [];
  const root = parse(html, OPTIONS);
  const template = html.match(/data-template="([^"]*)"/)?.[1] ?? '';
  const content = /^(thread_view|xfmg_media_view|xfrm_resource_view|conversation_view)/.test(template);

  const walk = (node: Node, inProse: boolean, title: boolean) => {
    if (!isEl(node)) {
      const raw = node.rawText;
      if (inProse && /\p{L}/u.test(raw)) {
        const out = prose(raw);
        if (title && raw.trim()) run.titles.add(raw.trim());
        if (out !== raw) edits.push([node.range[0], node.range[1], out]);
      }
      return;
    }
    const el = node;
    const tag = el.rawTagName?.toLowerCase();
    if (tag === 'style') return;
    if (tag === 'script') {
      if (el.getAttribute('type') === 'application/ld+json' && el.childNodes[0]) {
        const t = el.childNodes[0];
        edits.push([t.range[0], t.range[1], jsonLd(t.rawText)]);
      }
      return;
    }
    if (tag === 'textarea' && el.getAttribute('name') === 'message' && el.childNodes[0]) {
      const t = el.childNodes[0];
      edits.push([t.range[0], t.range[1], prose(t.rawText)]);
      return;
    }
    if (tag === 'textarea' && el.getAttribute('name') === 'message_html' && el.childNodes[0]) {
      const t = el.childNodes[0];
      edits.push([t.range[0], t.range[1], escapeHtml(rewriteText(decode(t.rawText), run, true))]);
      return;
    }
    if (
      tag === 'time' ||
      has(el, 'p-footer') ||
      has(
        el,
        'username',
        'label',
        'label-append',
        'bbCodeBlock-title',
        'bbCodeBlock-expandLink',
        'textHighlight',
        'siropuChatBot',
        'avatar',
      )
    )
      return;
    const href = el.getAttribute('href') ?? '';
    // Links to content carry its title, except site chrome that happens to link there (tabs, page navigation, buttons).
    const isTitle =
      (tag === 'a' && CONTENT_LINK.test(href) && !/tabs-tab|pageNav|button|gadget/.test(cls(el))) ||
      (content && tag === 'h1' && has(el, 'p-title-value'));
    const starts =
      isTitle ||
      has(
        el,
        'bbWrapper',
        'message-body',
        'comment-body',
        'contentRow-snippet',
        'structItem-resourceTagLine',
        'bbCodeBlock-expandContent',
      ) ||
      (tag === 'a' && href.includes('location-info')) ||
      // Resource taglines and review snippets in sidebars (plain text; member blurbs use the same class with markup).
      (has(el, 'contentRow-lesser') && el.childNodes.every((c) => !isEl(c))) ||
      (has(el, 'userTitle') && !STOCK_TITLES.has(el.text.trim())) ||
      (tag === 'dd' && el.previousElementSibling?.text.trim() === 'Location');
    // Links inside member text: href and preview URLs. Content links and member text: their tooltips and labels.
    if (inProse || starts) {
      const open = html.slice(el.range[0], html.indexOf('>', el.range[0]));
      for (const a of open.matchAll(/\s(href|data-url|src|title|aria-label)="([^"]*)"/g)) {
        const at = el.range[0] + a.index + a[1].length + 3;
        const url = a[1] === 'href' || a[1] === 'data-url' || a[1] === 'src';
        if (url ? !/^https?:\/\//.test(a[2]) : !isTitle) continue;
        let next = url ? link(a[2]) : a[2];
        if (!url) {
          // The full title when the link text is cut short; or the link text inside a label ("Open X in a new tab").
          const text = el.rawText.replace(/\s+/g, ' ').trim();
          const stem = text.replace(/(\.\.\.|…)$/, '');
          if (stem && a[2].startsWith(stem)) {
            next = prose(a[2]);
            run.titles.add(a[2].trim());
          } else if (text && a[2].includes(text)) next = a[2].replace(text, prose(text));
        }
        if (next !== a[2]) edits.push([at, at + a[2].length, next]);
      }
    }
    for (const c of el.childNodes) walk(c, inProse || starts, title || isTitle);
  };
  for (const c of root.childNodes) walk(c, fragmentIsProse, false);
  // The editor's BBCode copy of the message.
  let out = applyEdits(html, edits)
    .replace(/(<input type="hidden" value=")([^"]*)(" data-bb-code=)/g, (_m, a, v, b) => a + prose(v) + b)
    // Lightbox captions: a media item's description (a post's caption is "name · date", handled with the names).
    .replace(/(data-lb-caption-desc=")([^"]*)/g, (m, a, v: string) => (v.includes('&middot;') ? m : a + prose(v)));
  if (content) {
    // Page title and previews: "Prefix - Title | ScubaBoard"; the prefix is site chrome.
    const label = root.querySelector('h1.p-title-value .label')?.text.trim();
    const keepPrefix = (v: string) => (label && v.startsWith(`${label} - `) ? `${label} - ${prose(v.slice(label.length + 3))}` : prose(v));
    out = out
      .replace(
        /(<meta (?:name|property)="(?:description|og:description|twitter:description|og:title|twitter:title)" content=")([^"]*)/g,
        (_m, a, v) => a + keepPrefix(v),
      )
      .replace(/(<title>)([^<]*)/, (_m, a, v) => a + keepPrefix(v));
  }
  return out;
}

/** JSON-LD: thread title, text and names of things (not people), re-serialised the way the site does. */
function jsonLd(raw: string): string {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return raw;
  }
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      const isPerson = o['@type'] === 'Person';
      return Object.fromEntries(
        Object.entries(o).map(([k, x]) => [
          k,
          typeof x === 'string' &&
          !isPerson &&
          ['name', 'headline', 'text', 'articleBody', 'description', 'alternativeHeadline'].includes(k)
            ? prose(x)
            : walk(x),
        ]),
      );
    }
    return v;
  };
  const lead = raw.match(/^\s*/)?.[0] ?? '';
  const tail = raw.match(/\s*$/)?.[0] ?? '';
  return lead + asciiJson(JSON.stringify(walk(data), null, 4)) + tail;
}
const asciiJson = (s: string) => s.replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** Pass 2: titles seen anywhere, slugs, member ids, names, letter avatars, locations and emails. */
function rewriteRefs(s: string, run: Run, nameRe: RegExp | undefined, variants: Map<string, Member>, titleRe: RegExp | undefined): string {
  const id = (n: string) => run.byId.get(Number(n));
  let out = s;
  if (titleRe) out = out.replace(titleRe, (m) => prose(m));
  out = out
    .replace(
      /(\/(?:threads|media\/albums|media\/media-comments|media\/album-comments|media|resources|direct-messages)\/)([a-z0-9][\w-]*)\.(\d+)(?=[/?#"'\s]|$)/g,
      (_m, p, sl, n) => `${p}${slug(sl)}.${n}`,
    )
    .replace(/(\/(?:members|users|authors)\/)(?:([\w-]+)\.)?(\d+)(?=[/?#"'\s]|$)/g, (m, p, sl, n) => {
      const x = id(n);
      if (!x) return m;
      return sl ? `${p}${x.name}.${x.id}` : `${p}${x.id}`;
    })
    .replace(/(data\/(?:avatars|profile_banners)\/\w+\/)\d+\/(\d+)\./g, (m, p, n) => {
      const x = id(n);
      return x ? `${p}${Math.floor(x.id / 1000)}/${x.id}.` : m;
    })
    .replace(
      /(data-user-id=["']|avatar-u|memberProfileBanner-u|js-followerList|js-followingList|userId: |"identifier":\s*|member: |[?&](?:amp;)?user_id=|"user_id":\s*)(\d+)/g,
      (m, p, n) => {
        const x = id(n);
        return x ? `${p}${x.id}` : m;
      },
    );
  if (nameRe)
    out = out.replace(nameRe, (m) => (m[0] === '@' ? '@' : '') + (variants.get(m.replace(/^@/, ''))?.name ?? m.replace(/^@/, '')));
  out = out.replace(NAME_QUERY, (m, p, v: string) => {
    const x = run.byName.get(queryValue(v));
    return x ? p + x.name : m;
  });
  return out
    .replace(/(role="img" aria-label="member\d+">)\s*[^<\s]/g, (m) => `${m.slice(0, -1)}M`)
    .replace(/(gravatar\.com\/avatar\/)[0-9a-f]{32,64}/g, (_m, p) => p + '0'.repeat(64))
    .replace(/(location-info\?location=|[?&](?:amp;)?title=)([^"&]+)/g, (_m, p, v: string) => {
      const place = decodeURIComponent(v.replace(/\+/g, ' '));
      return p + encodeURIComponent(prose(place)).replace(/%20/g, '+');
    })
    .replace(/(?<![\w.%+-])[\w.%+-]+@(?!example\.com)[\w-]+(?:\.[\w-]+)*\.(?!png|jpe?g|gif|webp|svg)[a-z]{2,}\b/gi, 'user@example.com');
}

// ---------------------------------------------------------------- files

/** Each JSON string literal (and numeric keys naming members) through `f`, keeping the file's own formatting. */
const eachJsonString = (src: string, f: (s: string) => string, run: Run) =>
  src.replace(/"((?:[^"\\]|\\.)*)"(\s*:)?/g, (m, body: string, colon: string | undefined) => {
    const value: string = JSON.parse(`"${body}"`);
    if (colon) {
      const x = /^\d+$/.test(value) ? run.byId.get(Number(value)) : undefined;
      return x ? `"${x.id}"${colon}` : m;
    }
    const next = f(value);
    if (next === value) return m;
    let enc = JSON.stringify(next);
    if (/\\u[0-9a-f]{4}/i.test(body) && !/[\u0080-\uffff]/.test(body)) enc = asciiJson(enc);
    if (body.includes('\\/')) enc = enc.replace(/\//g, '\\/');
    return enc;
  });

const isJson = (name: string) => name.endsWith('.json');
const strings = (name: string, src: string): string[] => {
  if (!isJson(name)) return [src];
  const out: string[] = [];
  eachJsonString(
    src,
    (s) => {
      out.push(s);
      return s;
    },
    { byId: new Map(), byName: new Map(), next: 0, titles: new Set() },
  );
  return out;
};

/**
 * Anonymise `files` (name → content). `others` are fixtures that stay as they are: their placeholder numbers are
 * not reused. Returns the new contents and the real names and ids still found in them.
 */
export function anonymise(
  files: Record<string, string>,
  others: string[] = [],
): { files: Record<string, string>; leftovers: string[]; failures: string[] } {
  const used = [...others, ...Object.values(files)].flatMap((s) => [...s.matchAll(/\bmember(\d+)\b/g)].map((m) => Number(m[1])));
  const run: Run = { byId: new Map(), byName: new Map(), next: Math.max(0, ...used) + 1, titles: new Set() };
  const names = Object.keys(files).sort();
  const found = names.flatMap((name) => strings(name, files[name]).flatMap((s) => (s.includes('<') ? membersIn(s) : [])));
  const placeholderIds = new Set(found.filter(([id, n]) => id && n && PLACEHOLDER.test(n)).map(([id]) => id!));
  for (const [id, n] of found) addMember(run, id, n, placeholderIds);

  const pass1: Record<string, string> = {};
  for (const name of names)
    pass1[name] = isJson(name)
      ? eachJsonString(files[name], (s) => (s.includes('<') ? rewriteText(s, run) : s), run)
      : rewriteText(files[name], run);

  const real = [...run.byName.keys()].filter((n) => n.length > 1);
  // Every spelling a name has in markup: raw, HTML-escaped, URL-encoded (%20 and +).
  const variants = new Map<string, Member>();
  for (const n of real)
    for (const v of [
      n,
      escapeHtml(n),
      escapeHtml(n).replace(/'/g, '&#039;'),
      encodeURIComponent(n),
      encodeURIComponent(n).replace(/%20/g, '+'),
    ])
      variants.set(v, run.byName.get(n)!);
  const nameRe = real.length
    ? new RegExp(
        `(?<![\\p{L}\\p{N}_.-])@?(?:${[...variants.keys()]
          .sort((a, b) => b.length - a.length)
          .map(escapeRe)
          .join('|')})(?![\\p{L}\\p{N}_-])`,
        'gu',
      )
    : undefined;
  // Long titles are replaced wherever they appear; short ones only as a whole attribute value or text node, so a
  // thread called "Fins" doesn't rewrite the word elsewhere.
  const titles = [...new Set([...run.titles].flatMap((t) => [t, decode(t)]))].sort((a, b) => b.length - a.length);
  const long = titles.filter((t) => t.length >= 12).map(escapeRe);
  const short = titles.filter((t) => t.length < 12 && /\p{L}/u.test(t)).map(escapeRe);
  const alts = [
    ...(long.length ? [`(?<![\\p{L}\\p{N}])(?:${long.join('|')})(?![\\p{L}\\p{N}])`] : []),
    ...(short.length ? [`(?<=[>"']\\s*)(?:${short.join('|')})(?=\\s*[<"'])`] : []),
  ];
  const titleRe = alts.length ? new RegExp(alts.join('|'), 'gu') : undefined;

  const out: Record<string, string> = {};
  const leftovers: string[] = [];
  const failures: string[] = [];
  const ids = [...run.byId.keys()].map(String);
  for (const name of names) {
    const f = (s: string) => rewriteRefs(s, run, nameRe, variants, titleRe);
    const text = isJson(name) ? eachJsonString(pass1[name], f, run) : f(pass1[name]);
    out[name] = text;
    for (const n of real)
      if (new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(n)}(?![\\p{L}\\p{N}])`, 'u').test(text)) leftovers.push(`${name}: name ${n}`);
    for (const i of ids) if (new RegExp(`(?<!\\d)${i}(?!\\d)`).test(text)) leftovers.push(`${name}: id ${i}`);
    for (const s of strings(name, text)) failures.push(...unplaced(s).map((x) => `${name}: ${x}`));
  }
  return { files: out, leftovers, failures };
}

/** Member names that aren't placeholders: usernames, "liked by" bars, author/quote attributes, name query values. */
export function unplaced(html: string): string[] {
  const bad: string[] = [];
  const ok = (v: string | undefined) => !v || PLACEHOLDER.test(v.trim().replace(/^@/, ''));
  const root = parse(html, OPTIONS);
  for (const el of root.querySelectorAll('.username')) if (!ok(el.text)) bad.push(`username "${el.text.trim()}"`);
  for (const el of root.querySelectorAll('.reactionsBar-link bdi')) if (!ok(el.text)) bad.push(`reactions bar "${el.text.trim()}"`);
  for (const el of root.querySelectorAll('[data-author], [data-quote], [data-username]'))
    for (const a of ['data-author', 'data-quote', 'data-username'])
      if (!ok(el.getAttribute(a) ?? undefined)) bad.push(`${a} "${el.getAttribute(a)}"`);
  for (const m of html.matchAll(NAME_QUERY)) if (!ok(queryValue(m[2]))) bad.push(`query ${m[1].replace(/^[?&](amp;)?/, '')}${m[2]}`);
  return bad;
}

if (import.meta.main) {
  const dir = new URL('../test/fixtures/', import.meta.url);
  const all = readdirSync(dir).filter((f) => /\.(html|json)$/.test(f));
  const wanted = process.argv.slice(2).length ? process.argv.slice(2) : all;
  const read = (f: string) => readFileSync(new URL(f, dir), 'utf8');
  const { files, leftovers, failures } = anonymise(
    Object.fromEntries(wanted.map((f) => [f, read(f)])),
    all.filter((f) => !wanted.includes(f)).map(read),
  );
  for (const [f, text] of Object.entries(files)) writeFileSync(new URL(f, dir), text);
  console.log(`anonymised ${Object.keys(files).length} fixtures`);
  if (leftovers.length) console.log(`check by hand (real name or id still present):\n  ${leftovers.join('\n  ')}`);
  if (failures.length) {
    console.error(`FAILED: member names left in place:\n  ${failures.join('\n  ')}`);
    process.exitCode = 1;
  }
}
