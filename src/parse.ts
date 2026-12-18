// HTML parsers for ScubaBoard's XenForo 2.3 pages. Pure functions: html string in, typed data out.
import { type HTMLElement, parse as parseHtml } from 'node-html-parser';
import type {
  AccountState,
  AccountStatus,
  Alert,
  Attachment,
  Category,
  Conversation,
  ConversationMessage,
  ConversationSummary,
  ForumNode,
  ForumPage,
  LastPost,
  Member,
  Poll,
  PollResult,
  Post,
  PostAuthor,
  Reaction,
  ReactionType,
  ReplyForm,
  SearchPage,
  SearchResult,
  Thread,
  ThreadSummary,
  Timestamp,
  UserRef,
} from './types.ts';

/** The site's origin. Relative links in parsed pages resolve against `${ORIGIN}/community/`. */
export const ORIGIN = 'https://scubaboard.com';

/** Parse HTML into a `node-html-parser` element tree, dropping comments. Every parser here reads pages through it. */
export const dom = (html: string) => parseHtml(html, { comment: false });

const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const text = (el: HTMLElement | null | undefined) => clean(el?.text);

/** Canonical page URL (falls back to og:url, which direct-message pages use instead). */
const pageUrl = (root: HTMLElement) =>
  root.querySelector('link[rel="canonical"]')?.getAttribute('href') ??
  root.querySelector('meta[property="og:url"]')?.getAttribute('content') ??
  '';

/** Absolute URL on the site; '' for empty or malformed input (never throws). */
export const absUrl = (href: string | undefined) => {
  if (!href) return '';
  try {
    return new URL(href, `${ORIGIN}/community/`).href;
  } catch {
    return '';
  }
};

/** Trailing XenForo id in a route: /threads/some-title.123/ → 123. */
export const routeId = (href: string | undefined) => {
  const m = href?.match(/\.(\d+)\/?(?:[?#].*|page-\d+|unread|latest|post-\d+)?$/) ?? href?.match(/\.(\d+)\//);
  return m ? Number(m[1]) : 0;
};

/** "3,608" → 3608, "6.8K" → 6800, "1.2M" → 1200000. */
export const num = (s: string | undefined) => {
  const m = clean(s)
    .replace(/,/g, '')
    .match(/^([\d.]+)\s*([KkMm]?)/);
  if (!m) return undefined;
  const mult = { k: 1e3, m: 1e6 }[m[2].toLowerCase() as 'k' | 'm'] ?? 1;
  return Math.round(Number(m[1]) * mult);
};

const time = (el: HTMLElement | null | undefined): Timestamp | undefined => {
  const t = el?.querySelector('time[data-timestamp]') ?? (el?.tagName === 'TIME' ? el : null);
  const v = t?.getAttribute('data-timestamp');
  return v ? Number(v) : undefined;
};

/** User from an `a.username` / avatar link with data-user-id. */
const userRef = (el: HTMLElement | null | undefined): UserRef | undefined => {
  if (!el) return undefined;
  const id = Number(el.getAttribute('data-user-id'));
  if (!id) return undefined;
  const img = el.querySelector('img');
  return {
    id,
    name: text(el) || img?.getAttribute('alt') || el.querySelector('[aria-label]')?.getAttribute('aria-label') || '',
    url: absUrl(el.getAttribute('href')),
    ...(img && { avatarUrl: absUrl(img.getAttribute('src')) }),
  };
};

const userIn = (el: HTMLElement | null | undefined) => {
  const u = userRef(el?.querySelector('a.username[data-user-id]'));
  const avatar = el?.querySelector('a.avatar img')?.getAttribute('src');
  return u && avatar ? { ...u, avatarUrl: absUrl(avatar) } : u;
};

/** dl.pairs → { dt: dd } */
const pairs = (el: HTMLElement | null | undefined) => {
  const out: Record<string, string> = {};
  for (const dl of el?.querySelectorAll('dl.pairs') ?? []) {
    const k = text(dl.querySelector('dt'));
    if (k) out[k] = text(dl.querySelector('dd'));
  }
  return out;
};

/** Title link that may start with a prefix label: <a><span class="label">Info</span>…Title</a>. */
const titleAndPrefix = (a: HTMLElement | null | undefined) => {
  if (!a) return { title: '' };
  const label = a.querySelector('.label');
  const prefix = label ? text(label) : undefined;
  const title = clean(
    a.childNodes
      .filter((n) => !(n as HTMLElement).classList?.contains('label') && !(n as HTMLElement).classList?.contains('label-append'))
      .map((n) => n.text)
      .join(''),
  );
  return prefix ? { title, prefix } : { title };
};

/** Current page and page count from the page's `.pageNav`; `{ page: 1, totalPages: 1 }` when there is none. */
export function parsePagination(root: HTMLElement): {
  /** Current page, 1-based. */
  page: number;
  /** Number of pages; at least `page`. */
  totalPages: number;
} {
  const nav = root.querySelector('.pageNav');
  if (!nav) return { page: 1, totalPages: 1 };
  const page = num(nav.querySelector('.pageNav-page--current')?.text) ?? 1;
  const nums = nav.querySelectorAll('.pageNav-page a').map((a) => num(a.text) ?? 0);
  return { page, totalPages: Math.max(page, ...nums) };
}

/** The page's security (CSRF) token from `data-csrf`, or `undefined` when the page has none. */
export function parseCsrf(html: string) {
  return html.match(/data-csrf="([^"]+)"/)?.[1];
}

/**
 * Account-state notices. XenForo renders these without a notice id (admin announcements have one),
 * e.g. "Your account is currently awaiting approval by an administrator…".
 */
export function parseAccountStatus(html: string): AccountStatus {
  const notices = [...html.matchAll(/<li class="notice[^"]*"[^>]*data-notice-id=""[\s\S]*?<div class="notice-content">([\s\S]*?)<\/div>/g)]
    .map((m) => clean(dom(m[1]).text))
    .filter(Boolean);
  const all = notices.join(' ');
  const state: AccountState = /awaiting approval/i.test(all)
    ? 'awaiting-approval'
    : /awaiting (email )?confirmation|confirm your email/i.test(all)
      ? 'awaiting-email'
      : /\bbanned\b/i.test(all)
        ? 'banned'
        : 'valid';
  return { state, notices };
}

/** Whether the page was rendered for a logged-in member (`data-logged-in="true"`). */
export function parseLoggedIn(html: string) {
  return /data-logged-in="true"/.test(html);
}

/** Logged-in user from the navigation bar avatar. */
export function parseCurrentUser(root: HTMLElement): UserRef | undefined {
  const a = root.querySelector('.p-navgroup-link--user');
  if (!a) return undefined;
  const avatar = a.querySelector('[class*="avatar-u"]');
  const id = Number(avatar?.getAttribute('class')?.match(/avatar-u(\d+)/)?.[1]);
  const img = a.querySelector('img');
  return id
    ? {
        id,
        name: text(a.querySelector('.p-navgroup-linkText')) || img?.getAttribute('alt') || '',
        url: absUrl(`/community/members/${id}/`),
        ...(img && { avatarUrl: absUrl(img.getAttribute('src')) }),
      }
    : undefined;
}

/** XenForo error / notice page text (`.blockMessage--error`, `.p-body-main .blockMessage`). */
export function parseErrorMessage(html: string) {
  const root = dom(html);
  return text(root.querySelector('.blockMessage--error') ?? root.querySelector('.p-body-pageContent > .blockMessage'));
}

// ---------- forums ----------

/** One forum/category node (forum list, watched forums, sub-forums). */
export function parseNode(el: HTMLElement): ForumNode {
  const cls = el.getAttribute('class') ?? '';
  const type = (cls.match(/node--(forum|category|link|page)\b/)?.[1] ?? 'other') as ForumNode['type'];
  const a = el.querySelector('.node-title a');
  const stats = pairs(el.querySelector('.node-stats') ?? el.querySelector('.node-statsMeta'));
  const extra = el.querySelector('.node-extra');
  const lastA = extra?.querySelector('a.node-extra-title');
  const lastDate = time(extra);
  const lastPost: LastPost | undefined = lastDate
    ? {
        date: lastDate,
        user: userIn(extra),
        threadTitle: titleAndPrefix(lastA).title,
        threadUrl: absUrl(lastA?.getAttribute('href')?.replace(/unread$/, '')),
      }
    : undefined;
  return {
    id: Number(cls.match(/node--id(\d+)/)?.[1] ?? routeId(a?.getAttribute('href'))),
    type,
    title: text(a),
    url: absUrl(a?.getAttribute('href')),
    ...(el.querySelector('.node-description') && { description: text(el.querySelector('.node-description')) }),
    ...(stats.Threads !== undefined && { threads: num(stats.Threads) }),
    ...(stats.Messages !== undefined && { messages: num(stats.Messages) }),
    unread: /node--unread/.test(cls),
    ...(lastPost && { lastPost }),
    subforums: el.querySelectorAll('.node-subNodeFlatList > li > a, .node-subNodeMenu a').map((s) => ({
      id: routeId(s.getAttribute('href')),
      title: text(s),
      url: absUrl(s.getAttribute('href')),
    })),
  };
}

/** /forums/ */
export function parseForumList(html: string): Category[] {
  const root = dom(html);
  return root.querySelectorAll('.block--category').map((block) => {
    const a = block.querySelector('.block-header a');
    return {
      id: Number(block.getAttribute('class')?.match(/block--category(\d+)/)?.[1] ?? routeId(a?.getAttribute('href'))),
      title: text(a),
      url: absUrl(a?.getAttribute('href')),
      ...(block.querySelector('.block-desc') && { description: text(block.querySelector('.block-desc')) }),
      forums: block.querySelectorAll('.block-body > .node').map(parseNode),
    };
  });
}

function parseThreadItem(el: HTMLElement): ThreadSummary {
  const cls = el.getAttribute('class') ?? '';
  const a = el.querySelector('.structItem-title a[data-tp-primary]') ?? el.querySelectorAll('.structItem-title a').at(-1);
  const { title, prefix } = titleAndPrefix(a);
  const meta = pairs(el.querySelector('.structItem-cell--meta'));
  const latest = el.querySelector('.structItem-cell--latest');
  const lastDate = time(latest);
  const forumA = el.querySelector('.structItem-parts a[href*="/forums/"]');
  const avatar = userRef(el.querySelector('.structItem-cell--icon a[data-user-id]'));
  const author = userIn(el.querySelector('.structItem-parts'));
  return {
    id: Number(cls.match(/js-threadListItem-(\d+)/)?.[1] ?? routeId(a?.getAttribute('href'))),
    title,
    url: absUrl(a?.getAttribute('href')?.replace(/(unread|latest)$/, '')),
    ...(prefix && { prefix }),
    author: author ? { ...author, ...(avatar?.avatarUrl && { avatarUrl: avatar.avatarUrl }) } : avatar,
    startDate: time(el.querySelector('.structItem-startDate')),
    replies: num(meta.Replies),
    views: num(meta.Views),
    ...(lastDate && { lastPost: { date: lastDate, user: userIn(latest) } }),
    sticky: !!el.querySelector('.structItem-status--sticky'),
    locked: !!el.querySelector('.structItem-status--locked'),
    unread: /\bis-unread\b/.test(cls),
    ...(forumA && { forum: { id: routeId(forumA.getAttribute('href')), title: text(forumA), url: absUrl(forumA.getAttribute('href')) } }),
    // Watched-threads page only (it has the bulk-edit checkboxes): "Email" when you get emails too.
    ...(el.querySelector('input[name="thread_ids[]"]') && {
      watchEmail: el.querySelectorAll('.structItem-extraInfo > li').some((li) => text(li) === 'Email'),
    }),
  };
}

/** Any page with a thread list: /forums/x.1/, /whats-new/posts/, /watched/threads, /forums/-/ */
export function parseThreadList(html: string) {
  const root = dom(html);
  const seen = new Set<number>();
  const items = root
    .querySelectorAll('.structItem--thread')
    .map(parseThreadItem)
    .filter((t) => !seen.has(t.id) && seen.add(t.id));
  return {
    /** Threads on this page, in page order, each listed once. */
    items,
    ...parsePagination(root),
  };
}

/** /forums/{slug}.{id}/ */
export function parseForum(html: string): ForumPage {
  const root = dom(html);
  const canonical = pageUrl(root);
  return {
    id: routeId(canonical),
    title: text(root.querySelector('.p-title-value')),
    ...(root.querySelector('.p-description') && { description: text(root.querySelector('.p-description')) }),
    subforums: root.querySelectorAll('.block--nodes .node').map(parseNode),
    canPostThread: !!root.querySelector('a[href$="/post-thread"]'),
    ...parseThreadList(html),
  };
}

// ---------- threads & posts ----------

function parseAuthor(el: HTMLElement | null): PostAuthor {
  // `.message-articleUserInfo` is the "Written by" box of an article thread's first post.
  const user = el?.querySelector(
    '.message-name a.username[data-user-id], .message-name [data-user-id], .message-articleUserName a.username[data-user-id]',
  );
  const img = el?.querySelector('.message-avatar img, a.avatar img');
  const extras = pairs(el?.querySelector('.message-userExtras'));
  return {
    id: Number(user?.getAttribute('data-user-id') ?? 0),
    name: text(user) || text(el?.querySelector('.message-name')),
    url: absUrl(user?.getAttribute('href')),
    ...(img && { avatarUrl: absUrl(img.getAttribute('src')) }),
    ...(el?.querySelector('.message-userTitle, .message-articleUserBlurb .userTitle') && {
      title: text(el.querySelector('.message-userTitle, .message-articleUserBlurb .userTitle')),
    }),
    extras,
  };
}

function parseAttachments(el: HTMLElement): Attachment[] {
  return el
    .querySelectorAll('.attachmentList .attachment, .message-attachments li')
    .map((li) => {
      const a = li.querySelector('a[href*="/attachments/"]');
      const href = a?.getAttribute('href');
      const thumb = li.querySelector('img')?.getAttribute('src');
      return {
        id: routeId(href),
        name: text(li.querySelector('.attachment-name')) || a?.getAttribute('title') || '',
        url: absUrl(href),
        ...(thumb && { thumbnailUrl: absUrl(thumb) }),
      };
    })
    .filter((a) => a.id);
}

function myReaction(el: HTMLElement) {
  const a = el.querySelector('a.actionBar-action--reaction.has-reaction');
  const id = Number(a?.getAttribute('data-reaction-id'));
  return id ? { myReactionId: id } : {};
}

function votes(el: HTMLElement) {
  const box = el.querySelector('.contentVote');
  if (!box) return {};
  const mine = box.querySelector('.contentVote-vote.is-voted')?.getAttribute('data-vote') as 'up' | 'down' | undefined;
  return {
    votes: {
      score: Number(box.querySelector('.js-voteCount')?.getAttribute('data-score') ?? 0),
      ...(mine && { mine }),
      canVote: box.querySelectorAll('.contentVote-vote').some((v) => !v.classList.contains('is-disabled')),
    },
  };
}

/** Reaction types offered on the site (from the picker template embedded in thread pages). */
export function parseReactionTypes(html: string): ReactionType[] {
  const tpl = html.match(/<script type="text\/template" id="xfReactTooltipTemplate">([\s\S]*?)<\/script>/)?.[1];
  if (!tpl) return [];
  return dom(tpl)
    .querySelectorAll('a.reaction[data-reaction-id]')
    .map((a) => {
      const img = a.querySelector('img');
      return {
        id: Number(a.getAttribute('data-reaction-id')),
        title: img?.getAttribute('title') ?? img?.getAttribute('alt') ?? '',
        ...(img && { imageUrl: absUrl(img.getAttribute('src')) }),
      };
    })
    .filter((r) => r.id);
}

function parsePost(el: HTMLElement): Post {
  const id = Number(el.getAttribute('data-content')?.replace('post-', ''));
  const reactions: Reaction[] = el.querySelectorAll('.reactionSummary .reaction').map((r) => ({
    id: Number(r.getAttribute('data-reaction-id')),
    title: r.querySelector('img')?.getAttribute('title') ?? '',
  }));
  const article = /\bmessage--article\b/.test(el.getAttribute('class') ?? '');
  const position =
    el
      .querySelectorAll('.message-attribution-opposite a')
      .map((a) => text(a).match(/^#(\d+)$/)?.[1])
      .find(Boolean) ?? (article ? '1' : undefined);
  const lastEdit = time(el.querySelector('.message-lastEdit'));
  const reactionsText = text(el.querySelector('.reactionsBar-link'));
  return {
    id,
    ...(position && { position: Number(position) }),
    author: parseAuthor(el.querySelector('.message-user') ?? el.querySelector('.message-articleUserInfo')),
    date: time(el.querySelector('.message-attribution-main')) ?? 0,
    html: el.querySelector('.message-body .bbWrapper')?.innerHTML.trim() ?? '',
    reactions,
    ...(reactionsText && { reactionsText }),
    attachments: parseAttachments(el),
    ...(lastEdit && { lastEdit }),
    unread: /\bis-unread\b/.test(el.getAttribute('class') ?? ''),
    bookmarked: !!el.querySelector('.bookmarkLink.is-bookmarked'),
    canEdit: !!el.querySelector('a.actionBar-action--edit'),
    canDelete: !!el.querySelector('a.actionBar-action--delete'),
    ...myReaction(el),
    ...votes(el),
    isSolution: /message--solution/.test(el.getAttribute('class') ?? '') || !!el.querySelector('.solutionIcon.is-solution'),
    canMarkSolution: !!el.querySelector('a.js-solutionControl'),
  };
}

/** Post HTML fragments (JSON-mode replies return one `article.message` per new post). */
export function parsePosts(html: string): Post[] {
  const seen = new Set<number>();
  return (
    dom(html)
      // Article threads mark up the first post as `message--article` (author box, no #1 in the header).
      .querySelectorAll('article.message--post[data-content], article.message--article[data-content]')
      .map(parsePost)
      .filter((p) => !seen.has(p.id) && seen.add(p.id))
  );
}

/** A link on the page whose path matches (permission flags: the site only renders links you may use). */
const hrefs = (root: HTMLElement, re: RegExp) =>
  root.querySelectorAll('a[href]').some((a) => re.test((a.getAttribute('href') ?? '').split(/[?#]/)[0]));

/** /threads/{slug}.{id}/ and /page-n. Note: ScubaBoard repeats the first post at the top of every page (position 1). */
export function parseThread(html: string): Thread {
  const root = dom(html);
  const canonical = pageUrl(root);
  const { title, prefix } = titleAndPrefix(root.querySelector('h1.p-title-value'));
  const desc = root.querySelector('.p-description');
  const crumbs = root.querySelectorAll('.p-breadcrumbs a[href*="/forums/"]');
  const forumA = crumbs.at(-1);
  const watch = root.querySelector('a[href$="/watch"]');
  return {
    id: routeId(canonical),
    title,
    url: absUrl(canonical.replace(/page-\d+$/, '')),
    ...(prefix && { prefix }),
    author: userIn(desc),
    startDate: time(desc),
    ...(forumA && { forum: { id: routeId(forumA.getAttribute('href')), title: text(forumA), url: absUrl(forumA.getAttribute('href')) } }),
    tags: root.querySelectorAll('.tagList a.tagItem').map(text),
    canReply: !!root.querySelector('form.js-quickReply'),
    ...pollOf(root),
    watched: /unwatch/i.test(text(watch)),
    ...(hrefs(root, /\/threads\/[^/]+\/edit$/) && { canEditTitle: true }),
    ...(hrefs(root, /\/threads\/[^/]+\/tags$/) && { canEditTags: true }),
    items: parsePosts(html),
    ...similarOf(root),
    ...parsePagination(root),
  };
}

/** The "Similar threads" widget under a thread (XenForo Enhanced Search). */
const similarOf = (root: HTMLElement): { similar?: ThreadSummary[] } => {
  const items = root
    .querySelectorAll('[data-widget-definition="xfes_similar_threads"] .structItem--thread')
    .map(parseThreadItem)
    .filter((t) => t.id > 0);
  return items.length ? { similar: items } : {};
};

/**
 * `threads/{id}/new-posts` adds a notice after the posts when more arrived than it sends ("There are more posts to
 * display. View them?"). True when the reply has it.
 */
export function parseNewPostsMore(html: string): boolean {
  return dom(html)
    .querySelectorAll('.message-cell--alert a[href]')
    .some((a) => /\/posts\/\d+/.test(a.getAttribute('href') ?? ''));
}

/** Poll results (thread page block or the `/poll/results` overlay). */
export function parsePollResults(html: string): PollResult[] {
  return dom(html)
    .querySelectorAll('.pollResult')
    .map((r) => ({
      text: text(r.querySelector('.pollResult-response')),
      votes: num(text(r.querySelector('.pollResult-votes')).replace(/^\D+/, '')) ?? 0,
      percentage: Number(text(r.querySelector('.pollResult-percentage')).replace('%', '')) || 0,
      voted: /pollResult--voted/.test(r.getAttribute('class') ?? '') || !!r.querySelector('.pollResult-voted'),
    }));
}

function pollOf(root: HTMLElement): { poll?: Poll } {
  const box = root.querySelector('[class*="js-pollContainer-"]');
  if (!box) return {};
  const id = Number(box.getAttribute('class')?.match(/js-pollContainer-(\d+)/)?.[1] ?? 0);
  const inputs = box.querySelectorAll('input[name="responses[]"]');
  const results = parsePollResults(box.outerHTML);
  return {
    poll: {
      id,
      question: text(box.querySelector('.block-header')),
      multiple: inputs.some((i) => i.getAttribute('type') === 'checkbox'),
      responses: inputs.length
        ? inputs.map((i) => ({
            id: Number(i.getAttribute('value')),
            text: text(i.closest('label')?.querySelector('.iconic-label') ?? i.closest('label')),
          }))
        : results.map((r, i) => ({ id: 0, text: r.text || String(i) })),
      canVote: box.tagName === 'FORM' && /\/poll\/vote$/.test(box.getAttribute('action') ?? '') && inputs.length > 0,
      ...(results.length && { results }),
    },
  };
}

/** Quick reply / edit / new-thread form fields needed to submit and attach files. Works on pages and JSON `html.content`. */
export function parseReplyForm(html: string): ReplyForm {
  const root = dom(html);
  // An empty value is no hash: callers check `attachmentHash` before uploading.
  const val = (name: string) => root.querySelector(`input[name="${name}"]`)?.getAttribute('value') || undefined;
  const editor = root.querySelector('textarea[name="message_html"]') ?? root.querySelector('textarea[name="message"]');
  const types = root.querySelectorAll('input[name="discussion_type"]').map((i) => i.getAttribute('value') ?? '');
  const adder = root.querySelector('input[name="poll[new_responses][]"]')?.closest('li[data-remaining]');
  return {
    attachmentHash: val('attachment_hash'),
    attachmentHashCombined: val('attachment_hash_combined'),
    ...(editor && { messageHtml: editor.text }),
    prefixes: root
      .querySelectorAll('select[name="prefix_id"] option')
      .map((o) => ({ id: Number(o.getAttribute('value')), title: text(o) }))
      .filter((p) => p.id),
    ...(types.length && { threadTypes: types }),
    ...(adder && {
      pollMaxResponses: Number(adder.getAttribute('data-remaining')) + root.querySelectorAll('input[name="poll[new_responses][]"]').length,
    }),
  };
}

// ---------- search ----------

/** /search/{id}/?q=… */
export function parseSearchResults(html: string, url = ''): SearchPage {
  const root = dom(html);
  const items: SearchResult[] = root.querySelectorAll('.block-body > li.block-row').map((li) => {
    const a = li.querySelector('.contentRow-title a');
    const href = a?.getAttribute('href') ?? '';
    const { title, prefix } = titleAndPrefix(a);
    const minor = li.querySelector('.contentRow-minor');
    const parts = minor?.querySelectorAll('li').map(text) ?? [];
    const forumA = minor?.querySelector('a[href*="/forums/"]');
    const postId = href.match(/post-(\d+)|\/posts\/(\d+)/);
    return {
      title,
      url: absUrl(href),
      ...(prefix && { prefix }),
      kind: parts.find((p) => /^(Thread|Post #\d+|Media|Resource|Profile post|Comment)/.test(p)) ?? '',
      ...(href.includes('/threads/') && { threadId: routeId(href.replace(/post-\d+$/, '')) }),
      ...(postId && { postId: Number(postId[1] ?? postId[2]) }),
      snippet: text(li.querySelector('.contentRow-snippet')),
      // Threads only: "Replies: 5".
      replies: num(parts.find((p) => p.startsWith('Replies:'))?.slice(8)),
      author: userIn(minor),
      date: time(minor),
      ...(forumA && { forum: { id: routeId(forumA.getAttribute('href')), title: text(forumA), url: absUrl(forumA.getAttribute('href')) } }),
    };
  });
  const canonical = url || pageUrl(root);
  return { searchId: Number(canonical.match(/\/search\/(\d+)/)?.[1] ?? 0), url: absUrl(canonical), items, ...parsePagination(root) };
}

// ---------- alerts ----------

/** /account/alerts page or the /account/alerts-popup JSON fragment. */
export function parseAlerts(html: string) {
  const root = dom(html);
  const items: Alert[] = root.querySelectorAll('li[data-alert-id]').map((li) => {
    const main = li.querySelector('.contentRow-main')!;
    const minor = main?.querySelector('.contentRow-minor');
    const link =
      main?.querySelector('a.fauxBlockLink-blockLink') ??
      main?.querySelectorAll('a:not(.username)').find((a) => !a.classList.contains('js-alertToggle'));
    const body = main?.clone() as HTMLElement | undefined;
    body?.querySelector('.contentRow-minor')?.remove();
    return {
      id: Number(li.getAttribute('data-alert-id')),
      unread: /\bis-unread\b/.test(li.getAttribute('class') ?? ''),
      user: userIn(main),
      text: text(body),
      html: body?.innerHTML.trim() ?? '',
      ...(link && { url: absUrl(link.getAttribute('href')) }),
      date: time(minor),
    };
  });
  return {
    /** Alerts on this page, in page order. */
    items,
    ...parsePagination(root),
  };
}

// ---------- direct messages ----------

/** /direct-messages/ */
export function parseConversationList(html: string) {
  const root = dom(html);
  const items: ConversationSummary[] = root.querySelectorAll('.structItem--conversation').map((el) => {
    const a = el.querySelector('a.structItem-title');
    const href = a?.getAttribute('href')?.replace(/(unread|latest)$/, '');
    const users = el
      .querySelectorAll('.structItem-parts a.username[data-user-id]')
      .map((u) => userRef(u)!)
      .filter(Boolean);
    const meta = pairs(el.querySelector('.structItem-cell--meta'));
    const latest = el.querySelector('.structItem-cell--latest');
    const lastDate = time(latest);
    return {
      id: routeId(href),
      title: text(a),
      url: absUrl(href),
      starter: users[0],
      participants: users,
      startDate: time(el.querySelector('.structItem-startDate')),
      replies: num(meta.Replies),
      participantCount: num(meta.Participants),
      ...(lastDate && { lastMessage: { date: lastDate, user: userIn(latest) } }),
      unread: /\bis-unread\b/.test(el.getAttribute('class') ?? ''),
      locked: !!el.querySelector('.structItem-status--locked'),
    };
  });
  return {
    /** Conversations on this page, in page order. */
    items,
    ...parsePagination(root),
  };
}

/** /direct-messages/{slug}.{id}/ */
export function parseConversation(html: string): Conversation {
  const root = dom(html);
  const canonical = pageUrl(root);
  const items: ConversationMessage[] = root.querySelectorAll('article.message--conversationMessage').map((el) => ({
    id: Number(
      el.querySelector('[id^="convMessage-"]')?.getAttribute('id')?.replace('convMessage-', '') ??
        el.getAttribute('data-content')?.replace(/\D/g, ''),
    ),
    author: parseAuthor(el.querySelector('.message-user')),
    date: time(el.querySelector('.message-attribution-main') ?? el.querySelector('.message-attribution')) ?? 0,
    html: el.querySelector('.bbWrapper')?.innerHTML.trim() ?? '',
  }));
  return {
    id: routeId(canonical),
    title: text(root.querySelector('h1.p-title-value')),
    url: absUrl(canonical.replace(/page-\d+$/, '')),
    canReply: !!root.querySelector('form[action$="/add-reply"]'),
    ...(hrefs(root, /\/direct-messages\/[^/]+\/invite$/) && { canInvite: true }),
    ...(hrefs(root, /\/direct-messages\/[^/]+\/edit$/) && { canEdit: true }),
    items,
    ...parsePagination(root),
  };
}

// ---------- members ----------

/**
 * A member's About tab: profile fields as shown ("Dive Classification", "Years Certified", "Location", …),
 * in page order. Contact links (direct message, social profiles) are left out.
 */
export function parseMemberAbout(html: string): {
  /** Field label → value, as shown on the tab, in page order. Fields with an empty value are left out. */
  fields: Record<string, string>;
} {
  const contact = new Set(['Direct message', 'Facebook', 'LinkedIn', 'Twitter', 'X', 'Instagram', 'Website', 'Skype']);
  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(pairs(dom(html)))) if (!contact.has(k) && v) fields[k] = v;
  return { fields };
}

/** /members/{slug}.{id}/ */
export function parseMember(html: string): Member {
  const root = dom(html);
  const head = root.querySelector('.memberHeader');
  const name = head?.querySelector('.memberHeader-name .username');
  const id = Number(name?.getAttribute('data-user-id') ?? 0);
  const img = head?.querySelector('.memberHeader-avatar img');
  const blurb = head?.querySelector('.memberHeader-blurb');
  const loc = blurb?.querySelector('a[href*="location-info"]');
  const info = pairs(head?.querySelector('.memberHeader-content--info'));
  const stats = pairs(head?.querySelector('.memberHeader-stats'));
  const canonical = pageUrl(root);
  return {
    id,
    name: text(name),
    url: absUrl(canonical || (id ? `/community/members/${id}/` : '')),
    ...(img && { avatarUrl: absUrl(img.getAttribute('src')) }),
    ...(blurb?.querySelector('.userTitle') && { title: text(blurb.querySelector('.userTitle')) }),
    ...(loc && { location: text(loc) }),
    joined: time(head?.querySelectorAll('dl.pairs').find((d) => text(d.querySelector('dt')) === 'Joined')),
    lastSeen: time(head?.querySelectorAll('dl.pairs').find((d) => text(d.querySelector('dt')) === 'Last seen')),
    messages: num(stats.Messages ?? info.Messages),
    reactionScore: num(stats['Reaction score'] ?? info['Reaction score']),
    canMessage: !!head?.querySelector('a[href*="/direct-messages/add"]'),
    ...switchState(root, 'follow', 'following'),
    ...switchState(root, 'ignore', 'ignoring'),
    ...bannerOf(root.querySelector('.memberProfileBanner')),
  };
}

/**
 * A Follow/Ignore switch button shows the *next* action: "Unfollow" means you follow them now.
 * Absent when the page has no such button (your own profile, guests).
 */
function switchState<K extends string>(root: HTMLElement, action: 'follow' | 'ignore', key: K): { [P in K]?: boolean } {
  const button = root.querySelector(`a[data-sk-${action}][href$="/${action}"]`);
  if (!button) return {};
  return { [key]: text(button) === button.getAttribute(`data-sk-un${action}`) } as { [P in K]?: boolean };
}

/** `style="background-image: url(…); background-position-y: 40%"` on the profile banner. */
function bannerOf(el: HTMLElement | null): { banner?: { url: string; positionY: number } } {
  const style = el?.getAttribute('style') ?? '';
  const url = absUrl(style.match(/background-image:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)/i)?.[1]);
  if (!url) return {};
  const y = Number(style.match(/background-position-y:\s*(-?[\d.]+)%/i)?.[1] ?? 50);
  return { banner: { url, positionY: Math.max(0, Math.min(100, y)) } };
}
