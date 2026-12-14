// Parsers for member lists, reactions, bookmarks, activity, the media gallery (XFMG) and resources (XFRM).
import type { HTMLElement } from 'node-html-parser';
import { absUrl, dom, num, parsePagination, routeId } from './parse.ts';
import type {
  ActivityItem,
  Bookmark,
  MediaComment,
  MediaItem,
  MediaSummary,
  MemberListItem,
  Paged,
  ReactionCount,
  ReactionEntry,
  Resource,
  ResourceReview,
  ResourceSummary,
  ResourceUpdate,
  SearchForm,
  Timestamp,
  UserRef,
} from './types.ts';

const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const text = (el: HTMLElement | null | undefined) => clean(el?.text);
const time = (el: HTMLElement | null | undefined): Timestamp | undefined => {
  const v = el?.querySelector('time[data-timestamp]')?.getAttribute('data-timestamp');
  return v ? Number(v) : undefined;
};
const user = (el: HTMLElement | null | undefined): UserRef | undefined => {
  const a = el?.querySelector('a.username[data-user-id], .username[data-user-id]');
  const id = Number(a?.getAttribute('data-user-id'));
  if (!id) return undefined;
  const img = el?.querySelector('.avatar img');
  return {
    id,
    name: text(a),
    url: absUrl(a?.getAttribute('href') ?? `/community/members/${id}/`),
    ...(img && { avatarUrl: absUrl(img.getAttribute('src')) }),
  };
};
const link = (a: HTMLElement | null | undefined) =>
  a ? { id: routeId(a.getAttribute('href')), title: text(a), url: absUrl(a.getAttribute('href')) } : undefined;
const pairs = (el: HTMLElement | null | undefined) => {
  const out: Record<string, HTMLElement> = {};
  for (const dl of el?.querySelectorAll('dl.pairs') ?? []) {
    const k = text(dl.querySelector('dt'));
    const dd = dl.querySelector('dd');
    if (k && dd) out[k] = dd;
  }
  return out;
};

// ---------------------------------------------------------------- members

/** Followers, following, ignored, online, staff lists (`li.block-row` with a contentRow). */
export function parseMemberList(html: string): Paged<MemberListItem> {
  const root = dom(html);
  const items = root
    .querySelectorAll('li.block-row')
    .map((li) => {
      const u = user(li);
      if (!u) return undefined;
      const blurb = text(li.querySelector('.contentRow-lesser')) || text(li.querySelector('.contentRow-minor'));
      return { ...u, ...(blurb && { blurb }) };
    })
    .filter((x): x is MemberListItem => !!x);
  return { items, ...parsePagination(root) };
}

/** `/members/find?q=` JSON (username autocomplete for `@mentions` and DM recipients). */
export function parseMemberFind(json: { results?: { id: string; text: string; iconHtml?: string }[] }): UserRef[] {
  return (json.results ?? []).map((r) => {
    const icon = dom(r.iconHtml ?? '');
    const id = Number(icon.querySelector('[data-user-id]')?.getAttribute('data-user-id'));
    const img = icon.querySelector('img');
    return { id, name: r.text, url: absUrl(`/community/members/${id}/`), ...(img && { avatarUrl: absUrl(img.getAttribute('src')) }) };
  });
}

/** `/posts/{id}/reactions`: who reacted, with which reaction. */
export function parseReactionList(html: string): Paged<ReactionEntry> {
  const root = dom(html);
  const items = root
    .querySelectorAll('li.block-row')
    .map((li): ReactionEntry | undefined => {
      const u =
        user(li) ??
        (() => {
          const a = li.querySelector('a[data-user-id]');
          const id = Number(a?.getAttribute('data-user-id'));
          return id ? { id, name: li.querySelector('img')?.getAttribute('alt') ?? '', url: absUrl(a?.getAttribute('href')) } : undefined;
        })();
      const r = li.querySelector('.reaction[data-reaction-id]');
      if (!u || !r) return undefined;
      const img = r.querySelector('img');
      return {
        user: u,
        reaction: {
          id: Number(r.getAttribute('data-reaction-id')),
          title: img?.getAttribute('title') ?? '',
          ...(img && { imageUrl: absUrl(img.getAttribute('src')) }),
        },
        date: time(li),
      };
    })
    .filter((x): x is ReactionEntry => !!x);
  return { items, ...parsePagination(root) };
}

/** Per-reaction counts from the who-reacted page's tabs ("Like (2)"), without the "All" tab. */
export function parseReactionCounts(html: string): ReactionCount[] {
  return dom(html)
    .querySelectorAll('.tabs-tab')
    .map((tab) => ({
      reactionId: Number(tab.querySelector('[data-reaction-id]')?.getAttribute('data-reaction-id')),
      count: Number(
        text(tab)
          .match(/\(([\d,]+)\)\s*$/)?.[1]
          ?.replace(/,/g, ''),
      ),
    }))
    .filter((c) => c.reactionId > 0 && Number.isFinite(c.count));
}

// ---------------------------------------------------------------- bookmarks, activity

/** Your bookmark labels, from the bookmarks page filter or the bookmark form (`data-list-data`). */
export function parseBookmarkLabels(html: string): string[] {
  const raw = dom(html)
    .querySelector('input[name="label"][data-list-data], input[name="labels"][data-list-data]')
    ?.getAttribute('data-list-data');
  try {
    // The site sends {"label": "label"} once there are labels, [] before.
    const v: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.map(String) : Object.values(v as Record<string, string>).map(String);
  } catch {
    return [];
  }
}

/** The bookmark form for a post (`GET /posts/{id}/bookmark`): your note and labels on it. */
export function parseBookmarkForm(html: string): {
  /** Your note on the bookmark; `''` when there is none. */
  note: string;
  /** Labels on this bookmark. */
  labels: string[];
  /** Every label you have used, to offer as choices. */
  allLabels: string[];
} {
  const root = dom(html);
  return {
    note: root.querySelector('textarea[name="message"]')?.text ?? '',
    labels: (root.querySelector('input[name="labels"]')?.getAttribute('value') ?? '')
      .split(',')
      .map((l) => l.trim())
      .filter(Boolean),
    allLabels: parseBookmarkLabels(html),
  };
}

/** `/account/bookmarks` */
export function parseBookmarks(html: string): Paged<Bookmark> {
  const root = dom(html);
  const items = root.querySelectorAll('.block-body > li.block-row, ol.listPlain > li.block-row').map((li) => {
    const a = li.querySelector('.contentRow-title a') ?? li.querySelector('.contentRow-main a:not(.username)');
    const href = a?.getAttribute('href') ?? '';
    // The row's "Edit" link names the post even when the title links to the thread.
    const postId = (li.querySelector('a[href*="/bookmark"]')?.getAttribute('href') ?? href).match(/posts\/(\d+)|post-(\d+)/);
    const note = text(li.querySelector('.contentRow-bookmarkMessage, .bookmarkMessage'));
    return {
      title: text(a),
      url: absUrl(href),
      ...(postId && { postId: Number(postId[1] ?? postId[2]) }),
      snippet: text(li.querySelector('.contentRow-snippet')),
      author: user(li.querySelector('.contentRow-minor')),
      date: time(li.querySelector('.contentRow-minor')),
      labels: li.querySelectorAll('.contentRow-minor .tagItem, .bookmarkLabel, a[href*="label="]').map(text).filter(Boolean),
      ...(note && { note }),
    };
  });
  return { items: items.filter((b) => b.url), ...parsePagination(root) };
}

/** `/whats-new/latest-activity`, `/members/{id}/latest-activity` */
export function parseActivity(html: string): Paged<ActivityItem> {
  const root = dom(html);
  const items = root.querySelectorAll('li.block-row').map((li) => {
    const title = li.querySelector('.contentRow-title');
    const target = title?.querySelectorAll('a').find((a) => !a.classList.contains('username'));
    const snippet = text(li.querySelector('.contentRow-snippet'));
    return {
      user: user(title),
      text: text(title),
      ...(target && { url: absUrl(target.getAttribute('href')) }),
      ...(snippet && { snippet }),
      date: time(li.querySelector('.contentRow-minor')),
    };
  });
  return { items: items.filter((i) => i.text), ...parsePagination(root) };
}

// ---------------------------------------------------------------- media gallery

const mediaType = (el: HTMLElement): MediaSummary['type'] => {
  const cls = el.querySelector('[class*="itemList-itemTypeIcon--"]')?.getAttribute('class') ?? '';
  const t = cls.match(/itemList-itemTypeIcon--(\w+)/)?.[1];
  return t === 'image' || t === 'video' || t === 'audio' || t === 'embed' || t === 'album' ? t : 'other';
};

/** Media index, category, album, member media, and album lists (`.itemList-item`). */
export function parseMediaList(html: string): Paged<MediaSummary> {
  const root = dom(html);
  const items = root.querySelectorAll('.itemList-item').map((el) => {
    const a = el.querySelector('.itemInfoRow-title a') ?? el.querySelector('a[href*="/media/"]');
    const href = a?.getAttribute('href') ?? '';
    const img = el.querySelector('img.xfmgThumbnail-image');
    const author = el.getAttribute('data-author');
    const u = user(el);
    return {
      id: routeId(href),
      title: text(a) || img?.getAttribute('alt') || '',
      url: absUrl(href),
      type: /\/media\/albums\//.test(href) ? 'album' : mediaType(el),
      ...(img && { thumbnailUrl: absUrl(img.getAttribute('src')) }),
      ...(u ? { author: u } : author ? { author: { id: 0, name: author, url: '' } } : {}),
      date: time(el),
    } as MediaSummary;
  });
  return { items: items.filter((m) => m.id), ...parsePagination(root) };
}

/** `/media/{slug}.{id}/` */
export function parseMediaItem(html: string): MediaItem {
  const root = dom(html);
  const canonical =
    root.querySelector('link[rel="canonical"]')?.getAttribute('href') ??
    root.querySelector('meta[property="og:url"]')?.getAttribute('content') ??
    '';
  const container = root.querySelector('.media-container');
  const img = container?.querySelector('img.js-mediaImage');
  const video = container?.querySelector('video source, video');
  const embed = container?.querySelector('.bbWrapper');
  const info = pairs(root);
  const description = root.querySelector('.xfmgInfoBlock .bbWrapper, .media-description .bbWrapper');
  const comments: MediaComment[] = root.querySelectorAll('article.message--comment[data-content^="xfmg-comment-"]').map((c) => {
    const nameA = c.querySelector('.message-name .username, .message-user .username');
    const id = Number(c.querySelector('.message-user [data-user-id]')?.getAttribute('data-user-id') ?? 0);
    const avatar = c.querySelector('.message-avatar img');
    return {
      id: Number(c.getAttribute('data-content')?.replace('xfmg-comment-', '')),
      author: {
        id,
        name: text(nameA) || c.getAttribute('data-author') || '',
        url: absUrl(nameA?.getAttribute('href') ?? c.querySelector('.message-user')?.getAttribute('itemid') ?? ''),
        ...(avatar && { avatarUrl: absUrl(avatar.getAttribute('src')) }),
      },
      date: time(c.querySelector('.message-attribution')) ?? 0,
      html: c.querySelector('.bbWrapper')?.innerHTML.trim() ?? '',
    };
  });
  const reacted = root.querySelector('a.actionBar-action--reaction.has-reaction');
  const type: MediaItem['type'] = img ? 'image' : video ? 'video' : embed ? 'embed' : 'other';
  return {
    id: routeId(canonical),
    title: text(root.querySelector('h1.p-title-value')),
    url: absUrl(canonical),
    type,
    ...(img && {
      imageUrl: absUrl(img.getAttribute('src')),
      width: num(img.getAttribute('width') ?? '') ?? undefined,
      height: num(img.getAttribute('height') ?? '') ?? undefined,
    }),
    ...(video && { imageUrl: absUrl(video.getAttribute('src')) }),
    ...(!img && !video && embed && { embedHtml: embed.innerHTML.trim() }),
    ...(description && { descriptionHtml: description.innerHTML.trim() }),
    author: user(info['Added by']) ?? user(root.querySelector('.p-description')),
    date: time(info['Date added']) ?? time(root.querySelector('.p-description')),
    ...(info['Media category'] && { category: link(info['Media category'].querySelector('a')) }),
    ...(info.Album && { album: link(info.Album.querySelector('a')) }),
    ...(info['View count'] && { views: num(text(info['View count'])) }),
    comments,
    canComment: !!root.querySelector('form[action$="/add-comment"]'),
    ...(reacted && { myReactionId: Number(reacted.getAttribute('data-reaction-id')) }),
  };
}

// ---------------------------------------------------------------- resources

/** Resource index, category and author lists (`.structItem--resource`). */
export function parseResourceList(html: string): Paged<ResourceSummary> {
  const root = dom(html);
  const items = root.querySelectorAll('.structItem--resource').map((el) => {
    const a = el.querySelector('.structItem-title a[data-tp-primary]') ?? el.querySelector('.structItem-title a');
    const meta = pairs(el.querySelector('.structItem-cell--resourceMeta') ?? el);
    const rating = el.querySelector('.ratingStars');
    const ratingTitle = rating?.getAttribute('title') ?? '';
    const icon = el.querySelector('.structItem-iconContainer a.avatar img');
    return {
      id: Number(el.getAttribute('class')?.match(/js-resourceListItem-(\d+)/)?.[1] ?? routeId(a?.getAttribute('href'))),
      title: text(a),
      url: absUrl(a?.getAttribute('href')),
      ...(el.querySelector('.structItem-title .u-muted') && { version: text(el.querySelector('.structItem-title .u-muted')) }),
      ...(el.querySelector('.structItem-resourceTagLine') && { tagLine: text(el.querySelector('.structItem-resourceTagLine')) }),
      ...(icon && { iconUrl: absUrl(icon.getAttribute('src')) }),
      author: user(el.querySelector('.structItem-parts')),
      date: time(el.querySelector('.structItem-startDate')),
      updated: time(meta.Updated ?? null),
      ...(ratingTitle && { rating: Number(ratingTitle.match(/[\d.]+/)?.[0]) }),
      ...(meta.Downloads && { downloads: num(text(meta.Downloads)) }),
      watched: !!el.querySelector('.structItem-status--watched'),
    };
  });
  return { items: items.filter((r) => r.id), ...parsePagination(root) };
}

/** `/resources/{slug}.{id}/` */
export function parseResource(html: string): Resource {
  const root = dom(html);
  const canonical =
    root.querySelector('link[rel="canonical"]')?.getAttribute('href') ??
    root.querySelector('meta[property="og:url"]')?.getAttribute('content') ??
    '';
  const h1 = root.querySelector('h1.p-title-value');
  const version = text(h1?.querySelector('.u-muted'));
  const info = pairs(root.querySelector('.p-body-sidebar') ?? root);
  const ratingGroup = root.querySelector('.resourceSidebarGroup--rating');
  const rating = ratingGroup?.querySelector('.ratingStars') ?? root.querySelector('.p-body-sidebar .ratingStars');
  const ratingTitle = rating?.getAttribute('title') ?? '';
  const ratingCount = num(text(ratingGroup?.querySelector('.ratingStarsRow-text')));
  const categoryA = root.querySelectorAll('.p-breadcrumbs a[href*="/resources/categories/"]').at(-1);
  const download = root.querySelector('.p-title-pageAction a[href$="/download"], a.button[href*="/download"]');
  const icon = root.querySelector('.p-body-header .avatar img');
  const tabs = root.querySelectorAll('.tabs-tab').map(text).filter(Boolean);
  const reviewTab = tabs.map((t) => t.match(/^Reviews \((\d+)\)$/)?.[1]).find(Boolean);
  const id = routeId(canonical);
  // Only this resource's own routes: links in the description (e.g. a document ending in /edit) don't count.
  const ownLink = (action: string) =>
    id > 0 &&
    root
      .querySelectorAll('a[href]')
      .some((a) => new RegExp(`/resources/(?:[^/?#]*\\.)?${id}/${action}$`).test((a.getAttribute('href') ?? '').split(/[?#]/)[0]));
  return {
    id,
    title: clean((h1?.text ?? '').replace(version, '')),
    url: absUrl(canonical.replace(/(updates|reviews|history|field)\/?$/, '')),
    ...(version && { version }),
    ...(root.querySelector('.p-description .resourceTagLine, .p-description') && {
      tagLine: text(root.querySelector('.resourceTagLine')) || undefined,
    }),
    descriptionHtml: root.querySelector('.resourceBody-main .bbWrapper')?.innerHTML.trim() ?? '',
    author: user(info.Author),
    ...(categoryA && { category: link(categoryA) }),
    ...(info.Downloads && { downloads: num(text(info.Downloads)) }),
    ...(info.Views && { views: num(text(info.Views)) }),
    firstRelease: time(info['First release']),
    lastUpdate: time(info['Last update']),
    ...(ratingTitle && { rating: Number(ratingTitle.match(/[\d.]+/)?.[0]) }),
    ...(ratingCount !== undefined && { ratingCount }),
    ...(download && { downloadUrl: absUrl(download.getAttribute('href')) }),
    ...(icon && { iconUrl: absUrl(icon.getAttribute('src')) }),
    ...(reviewTab && { reviewCount: Number(reviewTab) }),
    reviews: parseResourceReviews(root),
    tabs,
    canEdit: ownLink('edit'),
    ...(ownLink('post-update') && { canPostUpdate: true }),
  };
}

/** `/resources/{slug}.{id}/updates`: the resource's updates, newest first. */
export function parseResourceUpdates(html: string): Paged<ResourceUpdate> {
  const root = dom(html);
  const items = root.querySelectorAll('.js-resourceUpdate').map((el) => {
    const a = el.querySelector('.message-attribution-main a');
    return {
      id: Number(el.getAttribute('id')?.match(/(\d+)$/)?.[1] ?? 0),
      title: text(a),
      url: absUrl(a?.getAttribute('href')),
      date: time(el.querySelector('.message-attribution')),
      html: el.querySelector('.message-body .bbWrapper')?.innerHTML.trim() ?? '',
    };
  });
  return { items: items.filter((u) => u.id > 0), ...parsePagination(root) };
}

/** Reviews (`#resource-review-{id}` messages): the overview's "Latest reviews" block. */
function parseResourceReviews(root: HTMLElement): ResourceReview[] {
  return root
    .querySelectorAll('.u-anchorTarget[id^="resource-review-"]')
    .map((anchor) => {
      const el = anchor.closest('.message') ?? (anchor.parentNode as HTMLElement);
      const body = el.querySelector('.message-body');
      // Plain text with its line breaks: <br> → newline, then trim the template's indentation.
      const message = dom((body?.innerHTML ?? '').replace(/<br\s*\/?>/gi, '\n'))
        .text.split('\n')
        .map((l) => l.replace(/\s+/g, ' ').trim())
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      const version = el
        .querySelectorAll('.message-attribution li')
        .map(text)
        .find((t) => /^Version:/.test(t));
      return {
        id: Number(anchor.getAttribute('id')!.replace('resource-review-', '')),
        author: user(el),
        rating: Number(
          el
            .querySelector('.ratingStars')
            ?.getAttribute('title')
            ?.match(/[\d.]+/)?.[0] ?? 0,
        ),
        date: time(el.querySelector('.message-attribution')),
        ...(version && { version: version.replace(/^Version:\s*/, '') }),
        message,
      };
    })
    .filter((r) => r.id > 0);
}

// ---------------------------------------------------------------- search form

/** Choices on the search page (`/search/?type=post`): prefixes, forums, sort orders, search types. */
export function parseSearchForm(html: string): SearchForm {
  const root = dom(html);
  const form = root.querySelector('.p-body-pageContent form[action$="/search/search"]') ?? root;
  const options = (name: string) =>
    form.querySelectorAll(`select[name="${name}"] option`).filter((o) => Number(o.getAttribute('value')) > 0);
  return {
    prefixes: options('c[prefixes][]').map((o) => {
      const group = o.parentNode?.rawTagName?.toLowerCase() === 'optgroup' ? o.parentNode.getAttribute('label') : undefined;
      return { id: Number(o.getAttribute('value')), title: text(o), ...(group && group !== '(Ungrouped)' && { group }) };
    }),
    forums: options('c[nodes][]').map((o) => ({
      id: Number(o.getAttribute('value')),
      title: text(o),
      // Nesting is rendered as two leading &nbsp; per level.
      depth: (o.innerHTML.match(/^(?:&nbsp;|\u00a0)*/)?.[0].match(/&nbsp;|\u00a0/g)?.length ?? 0) / 2,
    })),
    orders: form.querySelectorAll('input[type="radio"][name="order"]').map((i) => ({
      value: i.getAttribute('value') ?? '',
      label: text(i.closest('label')),
    })),
    types: root
      .querySelectorAll('.p-body-pageContent .tabs-tab[href*="/search/"]')
      .map((a) => ({ value: new URL(absUrl(a.getAttribute('href'))).searchParams.get('type') ?? '', label: text(a) }))
      .filter((t) => t.value),
  };
}
