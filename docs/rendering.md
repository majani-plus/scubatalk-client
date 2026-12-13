# Rendering posts natively

`post.html` is the site's rendered HTML. To show posts with your own components (React Native, SwiftUI via a bridge, a terminal…), turn it into a content tree:

```ts
import { parseContent, toPlainText, resolveLink } from 'scubatalk-client';

const blocks = parseContent(post.html);
```

The same works for DM messages, media comments, signatures and resource descriptions.

## The tree

**Blocks** stack vertically:

| Block       | Fields                                                                             |
| ----------- | ---------------------------------------------------------------------------------- |
| `paragraph` | `children: Inline[]`, `align?`, `indent?`                                          |
| `heading`   | `level: 2 \| 3 \| 4`, `children`                                                   |
| `quote`     | `author?`, `userId?`, `postId?` (tap to jump to the original), `children: Block[]` |
| `spoiler`   | `title?`, `children: Block[]` (render collapsed)                                   |
| `code`      | `language?`, `code`                                                                |
| `list`      | `ordered`, `items: Block[][]` (items can contain nested lists)                     |
| `image`     | `src`, `alt?`, `attachmentId?`, `width?`, `height?`                                |
| `embed`     | `provider` (e.g. `youtube`), `url`, `id?`, `thumbnailUrl?`                         |
| `unfurl`    | link preview card: `url`, `title?`, `description?`, `imageUrl?`, `site?`           |
| `table`     | `rows: { header, cells: Inline[][] }[]`                                            |
| `rule`      | horizontal line                                                                    |
| `html`      | anything unrecognized, sanitized, so nothing is silently lost                      |

**Inlines** flow inside a block:

| Inline    | Fields                                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `text`    | `text`, `marks?`: `bold`, `italic`, `underline`, `strike`, `code`, `color {value}`, `link {href, target}`                       |
| `break`   | line break                                                                                                                      |
| `mention` | `userId`, `username`                                                                                                            |
| `emoji`   | `alt` (the emoji or `:)`), `src?`, `shortname?`                                                                                 |
| `image`   | small inline image: `src`, `alt?`, `attachmentId?`, `width?`, `height?`, `inline: true` (tells it apart from the `image` block) |

The site renders paragraphs as `<br><br>`. The parser turns those into separate `paragraph` blocks, and single breaks into `break` inlines.

## Links open in-app

Every link mark carries `target`, from `resolveLink(href)`:

```ts
{ type: 'thread', id, postId?, page? } | { type: 'post', id } | { type: 'member', id } | { type: 'forum', id }
| { type: 'media', id } | { type: 'album', id } | { type: 'resource', id, reviewId? } | { type: 'attachment', id }
| { type: 'conversation', id } | { type: 'site', url } | { type: 'external', url } | { type: 'unsupported', url }
```

Route `thread`, `post` or `member` to your screens. Open `external` in the browser. `reviewId` is set when a resource link points at one review. `unsupported` means the link isn't http(s) (`javascript:`, `data:`, malformed): don't open it.

## React Native sketch

```tsx
import { Text, View, Image, Linking, Pressable } from 'react-native';
import type { Block, Inline, Mark } from 'scubatalk-client';

const style = (marks: Mark[] = []) => ({
  fontWeight: marks.some((m) => m.type === 'bold') ? ('700' as const) : undefined,
  fontStyle: marks.some((m) => m.type === 'italic') ? ('italic' as const) : undefined,
  textDecorationLine: marks.some((m) => m.type === 'strike')
    ? ('line-through' as const)
    : marks.some((m) => m.type === 'underline')
      ? ('underline' as const)
      : undefined,
  fontFamily: marks.some((m) => m.type === 'code') ? 'Menlo' : undefined,
  color: marks.find((m) => m.type === 'color')?.value ?? (marks.some((m) => m.type === 'link') ? '#2a6fdb' : undefined),
});

function Inlines({ items, onLink }: { items: Inline[]; onLink: (m: Extract<Mark, { type: 'link' }>) => void }) {
  return (
    <Text>
      {items.map((n, i) => {
        if (n.type === 'break') return '\n';
        if (n.type === 'mention')
          return (
            <Text key={i} style={{ fontWeight: '600' }}>
              @{n.username}
            </Text>
          );
        if (n.type === 'emoji') return n.alt;
        if (n.type === 'image') return null;
        const link = n.marks?.find((m) => m.type === 'link');
        return (
          <Text key={i} style={style(n.marks)} onPress={link ? () => onLink(link) : undefined}>
            {n.text}
          </Text>
        );
      })}
    </Text>
  );
}

export function PostBody({ blocks, onLink }: { blocks: Block[]; onLink: (m: Extract<Mark, { type: 'link' }>) => void }) {
  return blocks.map((b, i) => {
    switch (b.type) {
      case 'paragraph':
        return <Inlines key={i} items={b.children} onLink={onLink} />;
      case 'heading':
        return (
          <Text key={i} style={{ fontSize: 20 - b.level, fontWeight: '700' }}>
            <Inlines items={b.children} onLink={onLink} />
          </Text>
        );
      case 'quote':
        return (
          <View key={i} style={{ borderLeftWidth: 3, paddingLeft: 8 }}>
            {b.author && <Text>{b.author}:</Text>}
            <PostBody blocks={b.children} onLink={onLink} />
          </View>
        );
      case 'image':
        return (
          <Image key={i} source={{ uri: b.src }} style={{ width: '100%', aspectRatio: b.width && b.height ? b.width / b.height : 4 / 3 }} />
        );
      case 'embed':
        return (
          <Pressable key={i} onPress={() => Linking.openURL(b.url)}>
            <Image source={{ uri: b.thumbnailUrl }} style={{ width: '100%', aspectRatio: 16 / 9 }} />
          </Pressable>
        );
      case 'code':
        return (
          <Text key={i} style={{ fontFamily: 'Menlo' }}>
            {b.code}
          </Text>
        );
      // spoiler, list, table, unfurl, rule, html …
      default:
        return null;
    }
  });
}
```

## Writing posts

Messages are sent as editor HTML. To accept Markdown from users:

```ts
import { markdownToHtml } from 'scubatalk-client';

await db.threads.reply(672070, markdownToHtml('Thanks **@buddy**!\n\n> quoted\n\n- one\n- two'));
```

Supported: paragraphs and line breaks, `**bold**`, `*italic*`, `~~strike~~`, `` `code` ``, fenced code (`js`, `py`, `sh` and similar map to the site's highlighters), `[links](https://…)`, bare URLs, `![images](https://…)`, `#` headings, `>` quotes (nested), `-` and `1.` lists, `---`, and `||spoiler||`. HTML typed by the user is escaped. @mentions and BBCode such as `[ATTACH]` pass through for the site to resolve.

Checked live: Markdown → `threads.preview` → `parseContent` gives back the same structure, and @mentions come back resolved to member ids.

Use `threads.preview()` to show "what it will look like" before posting.

## Other helpers

- `toPlainText(blocks)`: text for notifications, previews, search and screen readers. Quotes are prefixed with `>`; pass `{ quotes: false }` to drop them.
- `sanitizeHtml(html)`: an allow-list cleaner, if you do render HTML in a WebView.
