// Native rendering: content tree from real rendered post HTML, links, plain text, Markdown composer, sanitizer.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { type Block, markdownToHtml, parseContent, parseThread, resolveLink, sanitizeHtml, toPlainText } from '../src/index.ts';

const fx = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const rendered = JSON.parse(fx('formatting.json')) as Record<string, string>;
const c = (k: string) => parseContent(rendered[k]);

test('inline marks, links, colors and inline code', () => {
  const [p] = c('inline') as [Extract<Block, { type: 'paragraph' }>];
  const marked = p.children
    .filter((n) => n.type === 'text' && n.marks)
    .map((n) => n.type === 'text' && [n.text, n.marks!.map((m) => m.type).join('+')]);
  assert.deepEqual(marked, [
    ['bold', 'bold'],
    ['italic', 'italic'],
    ['underline', 'underline'],
    ['strike', 'strike'],
    ['link', 'link'],
    ['red', 'color'],
    ['x', 'code'],
  ]);
  const link = p.children.find((n) => n.type === 'text' && n.marks?.[0].type === 'link');
  assert.deepEqual(link?.type === 'text' && link.marks?.[0], {
    type: 'link',
    href: 'https://example.com/',
    target: { type: 'external', url: 'https://example.com/' },
  });
});

test('block types: lists (nested), headings, alignment, rule, table, spoiler, code, indent', () => {
  const lists = c('lists');
  assert.equal(lists[0].type === 'list' && lists[0].items[1][1].type, 'list');
  assert.equal(lists[1].type === 'list' && lists[1].ordered, true);
  assert.deepEqual(
    c('headings').map((b) => b.type),
    ['heading', 'heading', 'paragraph', 'rule'],
  );
  assert.equal((c('headings')[2] as { align?: string }).align, 'center');
  const table = c('table')[0];
  assert.ok(table.type === 'table' && table.rows[0].header && !table.rows[1].header && table.rows[1].cells.length === 2);
  const bb = c('bbcode');
  assert.deepEqual(
    bb.map((b) => b.type),
    ['spoiler', 'paragraph', 'code', 'paragraph'],
  );
  assert.equal(bb[0].type === 'spoiler' && bb[0].title, 'Title');
  assert.equal(bb[2].type === 'code' && bb[2].code, 'const a = 1;');
  assert.equal((bb[3] as { indent?: number }).indent, 1);
});

test('quotes carry author, member and post ids; mentions; emoji; embeds; images', () => {
  const [q] = c('quote');
  assert.ok(q.type === 'quote');
  assert.deepEqual([q.author, q.userId, q.postId], ['member22', 1022, 10859883]);
  assert.match(toPlainText(q.children), /photography scuba/);
  const mention = c('mention')[0];
  assert.deepEqual(mention.type === 'paragraph' && mention.children[0], { type: 'mention', userId: 1022, username: 'member22' });
  const emoji = c('emoji')[0];
  assert.ok(emoji.type === 'paragraph' && emoji.children.every((n) => n.type === 'emoji' || n.type === 'text'));
  assert.deepEqual(c('media')[0], {
    type: 'embed',
    provider: 'youtube',
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    id: 'dQw4w9WgXcQ',
    thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  });
  const img = c('attachHtml')[0];
  assert.ok(img.type === 'image' && img.attachmentId === 973755 && img.width === 48);
  assert.deepEqual(c('attachBbcode'), c('attachHtml'));
});

test('real posts: paragraphs from <br><br>, quote + reply, no empty paragraphs', () => {
  const posts = parseThread(fx('thread.html')).items;
  for (const p of posts) {
    const blocks = parseContent(p.html);
    assert.ok(blocks.length > 0, `post ${p.id}`);
    const walk = (bs: Block[]): void => {
      for (const b of bs) {
        if (b.type === 'paragraph')
          assert.ok(b.children.length > 0 && b.children[0].type !== 'break' && b.children.at(-1)!.type !== 'break', `post ${p.id}`);
        if (b.type === 'quote' || b.type === 'spoiler') walk(b.children);
        if (b.type === 'list') b.items.forEach(walk);
      }
    };
    walk(blocks);
  }
  const reply = parseContent(posts[1].html);
  assert.equal(reply[0].type, 'quote');
  assert.equal(reply[0].type === 'quote' && reply[0].postId, 10859737);
});

test('resolveLink: site routes become in-app targets', () => {
  assert.deepEqual(resolveLink('https://scubaboard.com/community/threads/gas.672070/post-10859883'), {
    type: 'thread',
    id: 672070,
    postId: 10859883,
  });
  assert.deepEqual(resolveLink('/community/threads/x.1/page-3'), { type: 'thread', id: 1, page: 3 });
  assert.deepEqual(resolveLink('/community/goto/post?id=5'), { type: 'post', id: 5 });
  assert.deepEqual(resolveLink('https://www.scubaboard.com/community/members/x.1184/'), { type: 'member', id: 1184 });
  assert.deepEqual(resolveLink('/community/media/albums/trip.7200/'), { type: 'album', id: 7200 });
  assert.deepEqual(resolveLink('/community/resources/dive-kit.35/'), { type: 'resource', id: 35 });
  assert.deepEqual(resolveLink('/community/resources/liveaboard-accident-tracker.32/review/43/'), {
    type: 'resource',
    id: 32,
    reviewId: 43,
  });
  assert.deepEqual(resolveLink('https://divekit.app'), { type: 'external', url: 'https://divekit.app/' });
  assert.deepEqual(resolveLink('javascript:alert(1)'), { type: 'unsupported', url: 'javascript:alert(1)' });
  assert.deepEqual(resolveLink('http://[bad'), { type: 'unsupported', url: 'http://[bad' });
});

test('markdownToHtml: the subset, with escaping', () => {
  assert.equal(markdownToHtml('Hi **all** <b>x</b>'), '<p>Hi <b>all</b> &lt;b&gt;x&lt;/b&gt;</p>');
  assert.equal(markdownToHtml('a\nb'), '<p>a<br>b</p>');
  assert.equal(markdownToHtml('a\n\nb'), '<p>a</p><p><br></p><p>b</p>');
  assert.equal(markdownToHtml('*it* _it_ ~~s~~ `c<d`'), '<p><i>it</i> <i>it</i> <s>s</s> <code>c&lt;d</code></p>');
  assert.equal(
    markdownToHtml('[x](https://a.b/c) https://d.e'),
    '<p><a href="https://a.b/c">x</a> <a href="https://d.e">https://d.e</a></p>',
  );
  assert.equal(markdownToHtml('[x](javascript:alert(1))'), '<p>[x](javascript:alert(1))</p>');
  assert.equal(markdownToHtml('> q\n> > n'), '<blockquote><p>q</p><p><br></p><blockquote><p>n</p></blockquote></blockquote>');
  assert.equal(markdownToHtml('- a\n- b\n\n1. c'), '<ul><li>a</li><li>b</li></ul><p><br></p><ol><li>c</li></ol>');
  assert.equal(markdownToHtml('```js\nif (a < b) {}\n```'), '[CODE=javascript]if (a &lt; b) {}[/CODE]');
  assert.equal(markdownToHtml('```text\nplain\n```'), '[CODE]plain[/CODE]');
  assert.equal(markdownToHtml('## Title\n---'), '<h3>Title</h3><p><br></p><hr>');
  assert.equal(markdownToHtml('||secret||'), '[SPOILER]<p>secret</p>[/SPOILER]');
});

test('sanitizeHtml drops scripts, handlers, iframes and unsafe URLs', () => {
  const out = sanitizeHtml(
    '<p onclick="x">a<script>bad()</script><a href="javascript:alert(1)">x</a><img src="/x.png" onerror="y"><iframe src="https://e"></iframe><span style="color:red">c</span></p>',
  );
  assert.equal(out, '<p>a<a>x</a><img src="https://scubaboard.com/x.png"><span>c</span></p>');
});

test('hostile markup: no crash on malformed URLs, only http(s) in the tree, sanitizer walks <pre>', () => {
  const blocks = parseContent(
    '<a href="http://[bad">x</a> <a href="javascript:alert(1)">y</a> <a href="data:text/html,z">z</a><img src="javascript:bad()"><img src="data:image/png;base64,AA"><span data-s9e-mediaembed="x"><iframe src="javascript:x"></iframe></span>',
  );
  const json = JSON.stringify(blocks);
  assert.ok(!/javascript:|data:/i.test(json), json);
  assert.match(json, /"text":"x y z"/);
  const out = sanitizeHtml(
    '<pre><img src=x onerror=alert(1)><code><script>bad()</script>ok &lt;b&gt;</code></pre><textarea><img src=y onerror=z></textarea>',
  );
  assert.ok(!/onerror|<script|<textarea/i.test(out), out);
  assert.match(out, /<pre><img src="https:\/\/scubaboard\.com\/community\/x"><code>ok &lt;b&gt;<\/code><\/pre>/);
});

test('plain text for notifications', () => {
  assert.equal(
    toPlainText(c('lists')),
    '• one\n\n• two\n\n• nested\n\n1. first\n2. second'.replace('\n\n• two\n\n• nested', '\n• two\n\n• nested'),
  );
});

test('link previews: div or blockquote, picture from the figure, never the favicon', () => {
  const card = (tag: string, figure = '') =>
    `<${tag} class="bbCodeBlock bbCodeBlock--unfurl js-unfurl" data-url="https://indepthmag.com/x"><div class="contentRow">${figure}<div class="contentRow-main"><h3 class="contentRow-header"><a href="https://indepthmag.com/x">The Wet Machine</a></h3><div class="contentRow-snippet">A CCR is a wet machine.</div><div class="contentRow-minor"><span><img src="https://indepthmag.com/favicon.ico" class="bbCodeBlockUnfurl-icon"/></span> indepthmag.com</div></div></div></${tag}>`;
  const [plain] = parseContent(card('div')) as [Extract<Block, { type: 'unfurl' }>];
  assert.equal(plain.type, 'unfurl');
  assert.equal(plain.title, 'The Wet Machine');
  assert.equal(plain.site, 'indepthmag.com');
  assert.equal(plain.imageUrl, undefined, 'favicon is not a preview image');
  const [pic] = parseContent(card('blockquote', '<div class="contentRow-figure"><img src="https://indepthmag.com/cover.jpg"/></div>')) as [
    Extract<Block, { type: 'unfurl' }>,
  ];
  assert.equal(pic.imageUrl, 'https://indepthmag.com/cover.jpg');
});

test('one-column layout tables become ordinary blocks; real tables stay tables', () => {
  const layout = parseContent('<table style="width: 100%"><tr><td>Intro text<h2 class="bbHeading">Part one</h2>Body</td></tr></table>');
  assert.deepEqual(
    layout.map((b) => b.type),
    ['paragraph', 'heading', 'paragraph'],
  );
  const data = parseContent('<table><tr><th>Gas</th><th>MOD</th></tr><tr><td>EAN32</td><td>34 m</td></tr></table>');
  assert.equal(data[0].type, 'table');
});
