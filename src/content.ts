// Native post rendering: rendered post HTML → a small, stable content tree an app can draw with its own
// components (no WebView). Plus link resolution, plain text, a Markdown → editor-HTML composer, and a sanitizer.
import { type HTMLElement, type Node, NodeType, parse as parseHtml } from 'node-html-parser';
import { absUrl, dom } from './parse.ts';

// ---------------------------------------------------------------- types

/** Where a link points, so apps can open it in-app. */
export type LinkTarget =
  | {
      /** A thread (`/threads/{slug}.{id}/`). */
      type: 'thread';
      /** Thread id. */
      id: number;
      /** Post to scroll to, from `post-{id}` in the path or the `#post-{id}` hash. Absent when the link names no post. */
      postId?: number;
      /** Page number, from `page-{n}` in the path. Absent when the link names no page. */
      page?: number;
    }
  | {
      /** A single post (`/posts/{id}/` or `/goto/post?id={id}`). */
      type: 'post';
      /** Post id. */
      id: number;
    }
  | {
      /** A forum (`/forums/{slug}.{id}/`). */
      type: 'forum';
      /** Forum (node) id. */
      id: number;
    }
  | {
      /** A member profile (`/members/{slug}.{id}/`). */
      type: 'member';
      /** Member (user) id. */
      id: number;
    }
  | {
      /** A media gallery item (`/media/{slug}.{id}/`). */
      type: 'media';
      /** Media item id. */
      id: number;
    }
  | {
      /** A media album (`/media/albums/{slug}.{id}/`). */
      type: 'album';
      /** Album id. */
      id: number;
    }
  /** `reviewId`: a link to one review (`/resources/{slug}.{id}/review/{reviewId}/`). */
  | {
      /** A resource (`/resources/{slug}.{id}/`), or one of its reviews. */
      type: 'resource';
      /** Resource id. */
      id: number;
      /** Review id, when the link points at one review. */
      reviewId?: number;
    }
  | {
      /** An attachment (`/attachments/{slug}.{id}/`). */
      type: 'attachment';
      /** Attachment id. */
      id: number;
    }
  | {
      /** A direct-message conversation (`/direct-messages/…` or the older `/conversations/…`). */
      type: 'conversation';
      /** Conversation id. */
      id: number;
    }
  | {
      /** Any other ScubaBoard page. */
      type: 'site';
      /** Absolute URL of the page. */
      url: string;
    }
  | {
      /** A link off ScubaBoard. */
      type: 'external';
      /** Absolute http(s) URL. */
      url: string;
    }
  /** Not http(s), or malformed. Don't open it. */
  | {
      /** Not http(s), or malformed. */
      type: 'unsupported';
      /** The link exactly as given (not resolved or checked). */
      url: string;
    };

/** Text styling on a `text` {@link Inline}. A run can carry several marks. */
export type Mark =
  | {
      /** Bold (`<b>`, `<strong>`). */
      type: 'bold';
    }
  | {
      /** Italic (`<i>`, `<em>`). */
      type: 'italic';
    }
  | {
      /** Underlined (`<u>`). */
      type: 'underline';
    }
  | {
      /** Struck through (`<s>`, `<strike>`, `<del>`). */
      type: 'strike';
    }
  | {
      /** Inline code (`<code>`). */
      type: 'code';
    }
  | {
      /** Text colour from an inline `color:` style. */
      type: 'color';
      /** The CSS colour as written, e.g. `#ff0000` or `rgb(255, 0, 0)`. Not validated. */
      value: string;
    }
  | {
      /** A link. */
      type: 'link';
      /** Absolute http(s) URL. Links that aren't http(s) lose the mark and keep only their text. */
      href: string;
      /** Where `href` points, from {@link resolveLink}. */
      target: LinkTarget;
    };

/** A piece of a line inside a {@link Block}: text, a line break, a mention, an emoji or a small image. */
export type Inline =
  | {
      /** A run of text. */
      type: 'text';
      /** The text, with runs of whitespace collapsed to one space. */
      text: string;
      /** Styling, outermost first. Absent for plain text. */
      marks?: Mark[];
    }
  | {
      /** A line break (`<br>`). */
      type: 'break';
    }
  | {
      /** An `@mention` of a member. */
      type: 'mention';
      /** Member (user) id. */
      userId: number;
      /** Member name, without the `@`. */
      username: string;
    }
  | {
      /** A smiley or emoji image. */
      type: 'emoji';
      /** Text to show in its place: the emoji itself or a code such as `:)`. Empty when the image has no `alt`. */
      alt: string;
      /** Absolute http(s) URL of the image. Absent when it has none or it isn't http(s). */
      src?: string;
      /** The site's shortcode (`data-shortname`), when it has one. */
      shortname?: string;
    }
  | {
      /** A small image inside a line of text. */
      type: 'image';
      /** Absolute http(s) URL (`data-src`, else `src`, else `data-url`). */
      src: string;
      /** Alt text (or the `title`), when there is one. */
      alt?: string;
      /** Attachment id, when the image is a forum attachment. */
      attachmentId?: number;
      /** Width in pixels, when the markup gives one. */
      width?: number;
      /** Height in pixels, when the markup gives one. */
      height?: number;
      /** Always `true`: tells it apart from the `image` {@link Block}. */
      inline: true;
    };

/** One block of a content tree from {@link parseContent}. Blocks stack vertically. See `docs/rendering.md`. */
export type Block =
  | {
      /** A paragraph of inline content. */
      type: 'paragraph';
      /** The paragraph's content. */
      children: Inline[];
      /** Text alignment from an inline `text-align` style. Absent when not set. */
      align?: 'left' | 'center' | 'right' | 'justify';
      /** Indent level: the inline `margin-left` in pixels divided by 20. Absent when there is none. */
      indent?: number;
    }
  | {
      /** A heading. */
      type: 'heading';
      /** Heading level. `<h1>` becomes 2 and `<h5>`/`<h6>` become 4. */
      level: 2 | 3 | 4;
      /** The heading's text. */
      children: Inline[];
    }
  | {
      /** A quote of another post or text. */
      type: 'quote';
      /** Name of the member quoted, when the quote names one. */
      author?: string;
      /** Id of the member quoted, when the site gives it. */
      userId?: number;
      /** Id of the quoted post, when the quote links to one (to jump to the original). */
      postId?: number;
      /** The quoted content. */
      children: Block[];
    }
  | {
      /** Hidden content, shown on tap. Render it collapsed. */
      type: 'spoiler';
      /** The spoiler's title, when it has one. */
      title?: string;
      /** The hidden content. */
      children: Block[];
    }
  | {
      /** A code block. */
      type: 'code';
      /** Highlighting language (e.g. `javascript`, `php`), when the block names one. */
      language?: string;
      /** The code as plain text, entities decoded. */
      code: string;
    }
  | {
      /** A bulleted or numbered list. */
      type: 'list';
      /** `true` for a numbered list (`<ol>`). */
      ordered: boolean;
      /** One array of blocks per list item. Items can contain nested lists. */
      items: Block[][];
    }
  | {
      /** An image on its own line. */
      type: 'image';
      /** Absolute http(s) URL of the image. */
      src: string;
      /** Alt text (or the `title`), when there is one. */
      alt?: string;
      /** Attachment id, when the image is a forum attachment. */
      attachmentId?: number;
      /** Width in pixels, when the markup gives one. */
      width?: number;
      /** Height in pixels, when the markup gives one. */
      height?: number;
    }
  | {
      /** Embedded media, such as a YouTube video. */
      type: 'embed';
      /** Media site, e.g. `youtube`. `embed` when the markup doesn't name one. */
      provider: string;
      /** Absolute URL to open: `https://www.youtube.com/watch?v={id}` for YouTube, else the embed's own URL. */
      url: string;
      /** The video id. YouTube only. */
      id?: string;
      /** Absolute URL of a preview image, when the embed shows one. */
      thumbnailUrl?: string;
    }
  | {
      /** A link preview card. */
      type: 'unfurl';
      /** Absolute http(s) URL of the linked page. */
      url: string;
      /** The linked page's title, when the card shows one. */
      title?: string;
      /** A snippet of the linked page, when the card shows one. */
      description?: string;
      /** Absolute URL of the preview picture, when there is one. */
      imageUrl?: string;
      /** The linked site's name as the card shows it (e.g. `indepthmag.com`), when there is one. */
      site?: string;
    }
  | {
      /** A table with more than one column. One-column tables become ordinary blocks. */
      type: 'table';
      /** Rows, top to bottom. */
      rows: {
        /** `true` when every cell in the row is a header cell (`<th>`). */
        header: boolean;
        /** One array of inlines per cell, left to right. */
        cells: Inline[][];
      }[];
    }
  | {
      /** A horizontal line (`<hr>`). */
      type: 'rule';
    }
  /** Anything not recognized, kept as sanitized HTML so nothing is silently lost. */
  | {
      /** Markup the parser doesn't recognize. */
      type: 'html';
      /** The markup, cleaned by {@link sanitizeHtml}. */
      html: string;
    };

// ---------------------------------------------------------------- links

const SITE_HOSTS = /^(?:www\.)?scubaboard\.com$/;

/** Absolute http(s) URL, or undefined for anything else (javascript:, data:, malformed…). */
export const safeUrl = (href: string | undefined | null): string | undefined => {
  const abs = absUrl(href ?? undefined);
  return /^https?:\/\//i.test(abs) ? abs : undefined;
};
const idIn = (p: string, kind: string) => Number(p.match(new RegExp(`/${kind}/(?:[^/]*\\.)?(\\d+)(?:/|$)`))?.[1] ?? 0);

/** Classify a URL from post content into an in-app target. */
export function resolveLink(href: string): LinkTarget {
  let u: URL;
  try {
    u = new URL(href, 'https://scubaboard.com/community/');
  } catch {
    return { type: 'unsupported', url: href };
  }
  if (!/^https?:$/.test(u.protocol)) return { type: 'unsupported', url: href };
  if (!SITE_HOSTS.test(u.hostname)) return { type: 'external', url: u.href };
  const p = u.pathname.replace(/^\/community/, '');
  const goto = p === '/goto/post' ? Number(u.searchParams.get('id')) : 0;
  if (goto) return { type: 'post', id: goto };
  const thread = idIn(p, 'threads');
  if (thread) {
    const postId = Number(p.match(/post-(\d+)/)?.[1] ?? u.hash.match(/post-(\d+)/)?.[1] ?? 0);
    const page = Number(p.match(/page-(\d+)/)?.[1] ?? 0);
    return { type: 'thread', id: thread, ...(postId && { postId }), ...(page && { page }) };
  }
  for (const [kind, type] of [
    ['posts', 'post'],
    ['forums', 'forum'],
    ['members', 'member'],
    ['media/albums', 'album'],
    ['media', 'media'],
    ['resources', 'resource'],
    ['attachments', 'attachment'],
    ['direct-messages', 'conversation'],
    ['conversations', 'conversation'],
  ] as const) {
    const id = idIn(p, kind);
    const reviewId = type === 'resource' ? Number(p.match(/\/review\/(\d+)/)?.[1] ?? 0) : 0;
    if (id) return { type, id, ...(reviewId && { reviewId }) } as LinkTarget;
  }
  return { type: 'site', url: u.href };
}

// ---------------------------------------------------------------- HTML → content tree

const ZWSP = /​/g;
const isEl = (n: Node): n is HTMLElement => n.nodeType === NodeType.ELEMENT_NODE;
const cls = (el: HTMLElement, c: string) => el.classList.contains(c);
const num = (v: string | undefined) => (v && /^\d+$/.test(v) ? Number(v) : undefined);

const BLOCK_TAGS = new Set(['blockquote', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'table', 'pre', 'p']);
const isBlockEl = (el: HTMLElement) =>
  BLOCK_TAGS.has(el.tagName.toLowerCase()) ||
  (el.tagName === 'DIV' && !cls(el, 'bbImageWrapper')) ||
  (el.tagName === 'SPAN' && el.hasAttribute('data-s9e-mediaembed')) ||
  cls(el, 'bbImageWrapper');

const sameMarks = (a?: Mark[], b?: Mark[]) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

/** Merge adjacent text runs with identical marks; trim whitespace around breaks. */
function tidy(inl: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const n of inl) {
    const prev = out.at(-1);
    if (n.type === 'text' && prev?.type === 'text' && sameMarks(prev.marks, n.marks)) prev.text += n.text;
    else out.push(n.type === 'text' ? { ...n } : n);
  }
  for (const [i, n] of out.entries()) {
    if (n.type !== 'text') continue;
    n.text = n.text.replace(/[ \t\n\r]+/g, ' ');
    if (i === 0 || out[i - 1].type === 'break') n.text = n.text.replace(/^ /, '');
    if (i === out.length - 1 || out[i + 1].type === 'break') n.text = n.text.replace(/ $/, '');
  }
  return out.filter((n) => n.type !== 'text' || n.text !== '');
}

/** Split inline runs on double breaks into paragraphs (XenForo renders paragraphs as <br><br>). */
function paragraphs(inl: Inline[], extra: Partial<Extract<Block, { type: 'paragraph' }>> = {}): Block[] {
  const blocks: Block[] = [];
  let cur: Inline[] = [];
  const flush = () => {
    const t = tidy(cur);
    while (t[0]?.type === 'break') t.shift();
    while (t.at(-1)?.type === 'break') t.pop();
    if (t.length) blocks.push({ type: 'paragraph', children: t, ...extra });
    cur = [];
  };
  for (let i = 0; i < inl.length; i++) {
    const n = inl[i];
    if (n.type === 'break' && inl[i + 1]?.type === 'break') {
      flush();
      while (inl[i + 1]?.type === 'break') i++;
    } else cur.push(n);
  }
  flush();
  // a lone inline image paragraph becomes an image block
  return blocks.map((b) =>
    b.type === 'paragraph' && b.children.length === 1 && b.children[0].type === 'image'
      ? { ...b.children[0], type: 'image' as const, inline: undefined }
      : b,
  ) as Block[];
}

function inlineOf(n: Node, marks: Mark[]): Inline[] {
  if (n.nodeType === NodeType.TEXT_NODE) {
    const text = n.text.replace(ZWSP, '');
    return text ? [{ type: 'text', text, ...(marks.length && { marks }) }] : [];
  }
  if (!isEl(n)) return [];
  const tag = n.tagName.toLowerCase();
  const kids = (m: Mark[]) => n.childNodes.flatMap((c) => inlineOf(c, m));
  if (tag === 'br') return [{ type: 'break' }];
  if (tag === 'b' || tag === 'strong') return kids([...marks, { type: 'bold' }]);
  if (tag === 'i' || tag === 'em') return kids([...marks, { type: 'italic' }]);
  if (tag === 'u') return kids([...marks, { type: 'underline' }]);
  if (tag === 's' || tag === 'strike' || tag === 'del') return kids([...marks, { type: 'strike' }]);
  if (tag === 'code') return [{ type: 'text', text: n.text, marks: [...marks, { type: 'code' }] }];
  if (tag === 'img') {
    if (cls(n, 'smilie')) {
      const src = safeUrl(n.getAttribute('src'));
      return [
        {
          type: 'emoji',
          alt: n.getAttribute('alt') ?? '',
          ...(src && { src }),
          ...(n.getAttribute('data-shortname') && { shortname: n.getAttribute('data-shortname') }),
        },
      ];
    }
    const img = imageOf(n);
    return img ? [img] : [];
  }
  if (tag === 'a') {
    const uid = Number(n.getAttribute('data-user-id'));
    if (uid && cls(n, 'username')) return [{ type: 'mention', userId: uid, username: n.text.replace(/^@/, '').trim() }];
    if (cls(n, 'u-anchorTarget') || cls(n, 'hoverLink')) return [];
    const abs = safeUrl(n.getAttribute('href'));
    // Non-http(s) or malformed links keep their text but lose the link.
    if (!abs) return kids(marks);
    return kids([...marks, { type: 'link', href: abs, target: resolveLink(abs) }]);
  }
  if (tag === 'span') {
    const color = n
      .getAttribute('style')
      ?.match(/color:\s*([^;]+)/i)?.[1]
      ?.trim();
    return kids(color ? [...marks, { type: 'color', value: color }] : marks);
  }
  return kids(marks);
}

function imageOf(img: HTMLElement): Extract<Inline, { type: 'image' }> | undefined {
  const src = safeUrl(img.getAttribute('data-src') ?? img.getAttribute('src') ?? img.getAttribute('data-url'));
  if (!src) return undefined;
  const attachmentId = Number(src.match(/\/attachments\/(?:[^/]*\.)?(\d+)\//)?.[1] ?? 0);
  const alt = img.getAttribute('alt') ?? img.getAttribute('title') ?? undefined;
  return {
    type: 'image',
    src,
    ...(alt && { alt }),
    ...(attachmentId && { attachmentId }),
    ...(num(img.getAttribute('width')) && { width: num(img.getAttribute('width')) }),
    ...(num(img.getAttribute('height')) && { height: num(img.getAttribute('height')) }),
    inline: true,
  };
}

function embedOf(el: HTMLElement): Block {
  const provider = el.getAttribute('data-s9e-mediaembed') ?? 'embed';
  const iframe = el.querySelector('iframe');
  const src = iframe?.getAttribute('src') ?? el.querySelector('[data-s9e-mediaembed-src]')?.getAttribute('data-s9e-mediaembed-src') ?? '';
  const id = provider === 'youtube' ? src.match(/embed\/([\w-]{6,})/)?.[1] : undefined;
  const thumb = safeUrl(iframe?.getAttribute('style')?.match(/url\(["']?([^)"']+)["']?\)/)?.[1]);
  const url = provider === 'youtube' && id ? `https://www.youtube.com/watch?v=${id}` : safeUrl(src);
  if (!url) return { type: 'html', html: '' };
  return { type: 'embed', provider, url, ...(id && { id }), ...(thumb && { thumbnailUrl: thumb }) };
}

function blocksOf(nodes: Node[]): Block[] {
  const out: Block[] = [];
  let run: Inline[] = [];
  const flush = () => {
    if (run.length) out.push(...paragraphs(run));
    run = [];
  };
  for (const n of nodes) {
    if (!isEl(n) || !isBlockEl(n)) {
      run.push(...inlineOf(n, []));
      continue;
    }
    flush();
    out.push(...blockOf(n));
  }
  flush();
  return out;
}

function blockOf(el: HTMLElement): Block[] {
  const tag = el.tagName.toLowerCase();
  // Link previews: XenForo renders them as a <div> (older themes: <blockquote>). The picture is the
  // `.contentRow-figure` image; the other <img> is the site's favicon, never a preview image.
  if (cls(el, 'bbCodeBlock--unfurl')) {
    const url = safeUrl(el.getAttribute('data-url') ?? el.querySelector('a')?.getAttribute('href'));
    const imageUrl = safeUrl(el.querySelector('.contentRow-figure img')?.getAttribute('src'));
    if (!url) return [];
    return [
      {
        type: 'unfurl',
        url,
        ...(el.querySelector('.contentRow-header, h3') && { title: el.querySelector('.contentRow-header, h3')!.text.trim() }),
        ...(el.querySelector('.contentRow-snippet') && { description: el.querySelector('.contentRow-snippet')!.text.trim() }),
        ...(imageUrl && { imageUrl }),
        ...(el.querySelector('.contentRow-minor') && { site: el.querySelector('.contentRow-minor')!.text.trim() }),
      },
    ];
  }
  if (tag === 'blockquote') {
    const body = el.querySelector('.bbCodeBlock-expandContent') ?? el.querySelector('.bbCodeBlock-content') ?? el;
    const author = el.getAttribute('data-quote') || undefined;
    const userId = Number(el.getAttribute('data-attributes')?.match(/member:\s*(\d+)/)?.[1] ?? 0);
    const postId = Number(el.getAttribute('data-source')?.match(/post:\s*(\d+)/)?.[1] ?? 0);
    return [
      {
        type: 'quote',
        ...(author && { author }),
        ...(userId && { userId }),
        ...(postId && { postId }),
        children: blocksOf(body.childNodes),
      },
    ];
  }
  if (cls(el, 'bbCodeSpoiler')) {
    const title = el.querySelector('.bbCodeSpoiler-button-title')?.text.trim();
    const body = el.querySelector('.bbCodeBlock--spoiler .bbCodeBlock-content') ?? el.querySelector('.bbCodeSpoiler-content') ?? el;
    return [{ type: 'spoiler', ...(title && { title }), children: blocksOf(body.childNodes) }];
  }
  if (cls(el, 'bbCodeBlock--code') || tag === 'pre') {
    const pre = tag === 'pre' ? el : el.querySelector('pre');
    const lang =
      pre?.getAttribute('data-lang') ||
      pre
        ?.querySelector('code')
        ?.getAttribute('class')
        ?.match(/language-(\w+)/)?.[1];
    // <pre> is kept as raw text by the HTML parser: parse its inside once more to drop <code> and decode entities.
    const raw = pre ? pre.innerHTML : el.text;
    return [{ type: 'code', ...(lang && { language: lang }), code: dom(`<div>${raw}</div>`).text.replace(ZWSP, '') }];
  }
  if (tag === 'ul' || tag === 'ol') {
    return [
      {
        type: 'list',
        ordered: tag === 'ol',
        items: el.childNodes.filter((c): c is HTMLElement => isEl(c) && c.tagName === 'LI').map((li) => blocksOf(li.childNodes)),
      },
    ];
  }
  if (/^h[1-6]$/.test(tag)) {
    const level = Math.min(4, Math.max(2, Number(tag[1]))) as 2 | 3 | 4;
    return [{ type: 'heading', level, children: tidy(el.childNodes.flatMap((c) => inlineOf(c, []))) }];
  }
  if (tag === 'hr') return [{ type: 'rule' }];
  if (tag === 'table' || cls(el, 'bbTable')) {
    const table = tag === 'table' ? el : el.querySelector('table');
    const rows = (table?.querySelectorAll('tr') ?? []).map((tr) =>
      tr.childNodes.filter((c): c is HTMLElement => isEl(c) && (c.tagName === 'TD' || c.tagName === 'TH')),
    );
    // A one-column table is page layout, not data (articles wrap their whole text in one cell):
    // keep its headings and paragraphs as ordinary blocks instead of squashing each row into a line.
    if (rows.every((cells) => cells.length <= 1)) return rows.flatMap((cells) => cells.flatMap((c) => blocksOf(c.childNodes)));
    return [
      {
        type: 'table',
        rows: rows.map((cells) => ({
          header: cells.length > 0 && cells.every((c) => c.tagName === 'TH'),
          cells: cells.map((c) => tidy(c.childNodes.flatMap((x) => inlineOf(x, [])))),
        })),
      },
    ];
  }
  if (cls(el, 'bbImageWrapper')) {
    const img = el.querySelector('img');
    const parsed = img && imageOf(img);
    if (!parsed) return [];
    const { inline: _inline, ...image } = parsed;
    return [{ ...image, src: safeUrl(el.getAttribute('data-src')) ?? image.src }];
  }
  if (tag === 'span' && el.hasAttribute('data-s9e-mediaembed')) return [embedOf(el)];
  if (tag === 'div' && cls(el, 'bbMediaWrapper')) {
    const inner = el.querySelector('[data-s9e-mediaembed]');
    return inner ? [embedOf(inner)] : [{ type: 'html', html: sanitizeHtml(el.outerHTML) }];
  }
  if (tag === 'div' || tag === 'p') {
    const style = el.getAttribute('style') ?? '';
    const align = style.match(/text-align:\s*(left|center|right|justify)/)?.[1] as 'left' | 'center' | 'right' | 'justify' | undefined;
    const indent = Number(style.match(/margin-left:\s*(\d+)px/)?.[1] ?? 0) / 20 || undefined;
    if (cls(el, 'bbCodeBlock') || el.querySelector(':scope > blockquote, :scope > div, :scope > ul, :scope > ol'))
      return blocksOf(el.childNodes);
    const inl = el.childNodes.flatMap((c) => inlineOf(c, []));
    return paragraphs(inl, { ...(align && { align }), ...(indent && { indent }) });
  }
  if (tag === 'script' || tag === 'style') return [];
  return [{ type: 'html', html: sanitizeHtml(el.outerHTML) }];
}

/**
 * Turn rendered post HTML (`post.html`, message bodies, signatures, comments) into a content tree.
 * Unknown markup becomes `{ type: 'html' }` (sanitized), so nothing is silently dropped.
 *
 * @example
 * ```ts
 * import { parseContent } from 'scubatalk-client';
 *
 * const blocks = parseContent(post.html);
 * ```
 */
export function parseContent(html: string): Block[] {
  const root = dom(`<div>${html.replace(/<script[\s\S]*?<\/script>/gi, '')}</div>`).firstChild as HTMLElement;
  return blocksOf(root.childNodes).filter((b) => b.type !== 'html' || b.html !== '');
}

// ---------------------------------------------------------------- plain text

const inlineText = (inl: Inline[]) =>
  inl
    .map((n) =>
      n.type === 'text' ? n.text : n.type === 'break' ? '\n' : n.type === 'mention' ? `@${n.username}` : n.type === 'emoji' ? n.alt : '',
    )
    .join('');

/**
 * Plain text of a content tree: for notifications, previews, search and accessibility labels.
 * Quotes are prefixed with `> `; pass `{ quotes: false }` to drop them.
 *
 * @example
 * ```ts
 * const preview = toPlainText(parseContent(post.html), { quotes: false });
 * ```
 */
export function toPlainText(blocks: Block[], opts: { quotes?: boolean } = {}): string {
  const parts: string[] = [];
  for (const b of blocks) {
    switch (b.type) {
      case 'paragraph':
      case 'heading':
        parts.push(inlineText(b.children));
        break;
      case 'quote':
        if (opts.quotes !== false) parts.push(toPlainText(b.children, opts).replace(/^/gm, '> '));
        break;
      case 'spoiler':
        parts.push(`[spoiler${b.title ? `: ${b.title}` : ''}]`);
        break;
      case 'code':
        parts.push(b.code);
        break;
      case 'list':
        parts.push(b.items.map((it, i) => `${b.ordered ? `${i + 1}.` : '•'} ${toPlainText(it, opts)}`).join('\n'));
        break;
      case 'table':
        parts.push(b.rows.map((r) => r.cells.map(inlineText).join(' | ')).join('\n'));
        break;
      case 'unfurl':
        parts.push(b.title ?? b.url);
        break;
      case 'embed':
        parts.push(b.url);
        break;
      case 'html':
        parts.push(dom(b.html).text.trim());
        break;
    }
  }
  return parts.filter(Boolean).join('\n\n');
}

// ---------------------------------------------------------------- Markdown → editor HTML

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function mdInline(s: string): string {
  const codes: string[] = [];
  let out = esc(s).replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  out = out
    .replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, '<img src="$2" alt="$1">')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2">$2</a>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/__(.+?)__/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*(?!\s)(.+?)(?<!\s)\*(?!\w)/g, '$1<i>$2</i>')
    .replace(/(^|[^_\w])_(?!\s)(.+?)(?<!\s)_(?!\w)/g, '$1<i>$2</i>')
    .replace(/~~(.+?)~~/g, '<s>$1</s>');
  // biome-ignore lint/suspicious/noControlCharactersInRegex: NUL brackets mark code spans stashed earlier.
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
}

/** Fence names → languages ScubaBoard highlights (checked live: javascript, python, php, html, css, sql, xml, json, bash). */
const CODE_LANGS: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  ts: 'javascript',
  typescript: 'javascript',
  py: 'python',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'bash',
  htm: 'html',
  yml: '',
  yaml: '',
  text: '',
  txt: '',
};

/**
 * Markdown (CommonMark subset) → editor HTML for `threads.reply`, `messages.start`, etc.
 * Supports paragraphs, line breaks, **bold**, *italic*, ~~strike~~, `code`, fenced code, links, images,
 * headings, > quotes (nested), - / 1. lists, --- rules, and ||spoiler|| blocks. `@mentions` and BBCode pass through
 * unchanged (the site resolves them).
 */
export function markdownToHtml(md: string): string {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  const para: string[] = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.map(mdInline).join('<br>')}</p>`);
    para.length = 0;
  };
  while (i < lines.length) {
    const line = lines[i];
    const fence = line.match(/^```\s*([\w+-]*)\s*$/);
    if (fence) {
      flushPara();
      const body: string[] = [];
      for (i++; i < lines.length && !/^```\s*$/.test(lines[i]); i++) body.push(lines[i]);
      i++;
      const lang = CODE_LANGS[fence[1].toLowerCase()] ?? fence[1].toLowerCase();
      out.push(`[CODE${lang ? `=${lang}` : ''}]${esc(body.join('\n'))}[/CODE]`);
      continue;
    }
    if (/^\s*$/.test(line)) {
      flushPara();
      i++;
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      flushPara();
      out.push(`<h${Math.min(4, Math.max(2, h[1].length + 1))}>${mdInline(h[2])}</h${Math.min(4, Math.max(2, h[1].length + 1))}>`);
      i++;
      continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushPara();
      out.push('<hr>');
      i++;
      continue;
    }
    if (/^>/.test(line)) {
      flushPara();
      const body: string[] = [];
      for (; i < lines.length && /^>/.test(lines[i]); i++) body.push(lines[i].replace(/^>\s?/, ''));
      out.push(`<blockquote>${markdownToHtml(body.join('\n'))}</blockquote>`);
      continue;
    }
    if (/^\|\|/.test(line)) {
      flushPara();
      const body: string[] = [];
      for (; i < lines.length && /^\|\|/.test(lines[i]); i++) body.push(lines[i].replace(/^\|\|\s?/, '').replace(/\s?\|\|$/, ''));
      out.push(`[SPOILER]${markdownToHtml(body.join('\n'))}[/SPOILER]`);
      continue;
    }
    const li = line.match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
    if (li) {
      flushPara();
      const ordered = /\d/.test(li[1]);
      const items: string[] = [];
      for (; i < lines.length; i++) {
        const m = lines[i].match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
        if (!m || /\d/.test(m[1]) !== ordered) break;
        items.push(`<li>${mdInline(m[2])}</li>`);
      }
      out.push(`<${ordered ? 'ol' : 'ul'}>${items.join('')}</${ordered ? 'ol' : 'ul'}>`);
      continue;
    }
    para.push(line);
    i++;
  }
  flushPara();
  // blank line between blocks, as the site's editor does
  return out.join('<p><br></p>');
}

// ---------------------------------------------------------------- sanitizer

const ALLOWED = new Set([
  'a',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'del',
  'code',
  'pre',
  'br',
  'p',
  'div',
  'span',
  'blockquote',
  'ul',
  'ol',
  'li',
  'h2',
  'h3',
  'h4',
  'hr',
  'img',
  'table',
  'tbody',
  'thead',
  'tr',
  'td',
  'th',
]);
const ALLOWED_ATTRS: Record<string, string[]> = { a: ['href'], img: ['src', 'alt', 'width', 'height'], '*': ['data-quote', 'data-source'] };

/** Allow-list sanitizer for apps that render post HTML in a WebView. Drops scripts, styles, iframes, event handlers and non-http(s) URLs. */
export function sanitizeHtml(html: string): string {
  // Parse <pre>/<textarea> contents as markup (node-html-parser treats <pre> as raw text by default),
  // so nothing inside them escapes the walk. The raw-text elements left are removed below.
  const root = parseHtml(`<div>${html}</div>`, { comment: false, blockTextElements: { script: true, style: true, noscript: true } })
    .firstChild as HTMLElement;
  const walk = (el: HTMLElement) => {
    for (const c of [...el.childNodes]) {
      if (!isEl(c)) continue;
      const tag = c.tagName.toLowerCase();
      if (!ALLOWED.has(tag)) {
        if (['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'noscript'].includes(tag))
          c.remove();
        else {
          walk(c);
          c.replaceWith(...c.childNodes);
        }
        continue;
      }
      for (const name of Object.keys(c.attributes)) {
        const ok = (ALLOWED_ATTRS[tag] ?? []).includes(name) || ALLOWED_ATTRS['*'].includes(name);
        const v = c.getAttribute(name) ?? '';
        const url = name === 'href' || name === 'src' ? safeUrl(v) : undefined;
        if (!ok || ((name === 'href' || name === 'src') && !url)) c.removeAttribute(name);
        else if (url) c.setAttribute(name, url);
      }
      walk(c);
    }
  };
  walk(root);
  return root.innerHTML;
}
