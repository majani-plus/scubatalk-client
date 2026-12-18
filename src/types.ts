/** Unix timestamp in seconds, as XenForo renders it (`data-timestamp`). */
export type Timestamp = number;

/** A member as linked on a page (name link with `data-user-id`, plus the avatar when one is shown). */
export interface UserRef {
  /** The site's numeric member id. 0 when the page names someone without an id (e.g. a guest post, or a media list row with only the author's name). */
  id: number;
  /** Username as shown. */
  name: string;
  /** Absolute profile URL. Empty string when the page doesn't link the member. */
  url: string;
  /** Absolute avatar image URL. Absent when no avatar image is shown (default letter avatars have none). */
  avatarUrl?: string;
}

/** One page of a paginated list, with the page numbers from the site's page navigation. */
export interface Paged<T> {
  /** The entries on this page, in the site's order. */
  items: T[];
  /** Current page number, starting at 1. */
  page: number;
  /** Number of pages, from the page navigation. 1 when the list has no page navigation. */
  totalPages: number;
}

/**
 * The logged-in account's standing, from the notices the site shows on every page.
 * `valid`: no account-state notice (also reported when not logged in).
 * `awaiting-approval`: registered but not yet approved by an administrator (can read, can't post).
 * `awaiting-email`: the email address isn't confirmed yet.
 * `banned`: a notice says the account is banned.
 */
export type AccountState = 'valid' | 'awaiting-approval' | 'awaiting-email' | 'banned';
/** The account's {@link AccountState} and the notices it was read from (`ScubaTalk.accountStatus`, `account-status` event). */
export interface AccountStatus {
  /** What the notices say about the account. */
  state: AccountState;
  /** The site's own sentences for those notices (show these to the user). */
  notices: string[];
}

/** Unread counters from the `visitor` block of the site's JSON replies (`ScubaTalk.visitor`, `visitor` event). 0 when missing. */
export interface Visitor {
  /** Direct-message conversations with unread messages (`conversations_unread`). */
  conversationsUnread: number;
  /** Alerts not yet viewed (`alerts_unviewed`). */
  alertsUnviewed: number;
  /** The site's own `total_unread` counter. */
  totalUnread: number;
}

/**
 * Latest activity in a forum, thread or conversation. Forum lists fill every field; thread and conversation lists
 * give only `date` and `user`.
 */
export interface LastPost {
  /** When the last message was posted, in Unix seconds. */
  date: Timestamp;
  /** Who posted it. Absent when the row has no member link. */
  user?: UserRef;
  /** Forum lists only: title of the thread with the last post, without its prefix. */
  threadTitle?: string;
  /** Forum lists only: absolute URL of that thread. */
  threadUrl?: string;
}

/** A node in the forum list: a forum, category, link or page, with its stats and sub-forums. */
export interface ForumNode {
  /** The site's numeric node id. */
  id: number;
  /**
   * The node's kind, from its `node--…` class: `forum` (has threads), `category` (groups forums),
   * `link` (points to another URL), `page` (a static page), `other` for anything else.
   */
  type: 'forum' | 'category' | 'link' | 'page' | 'other';
  /** Node name. */
  title: string;
  /** Absolute URL of the node. */
  url: string;
  /** Description under the title. Absent when the node has none. */
  description?: string;
  /** Number of threads. Absent when the node shows no "Threads" stat (e.g. link nodes). */
  threads?: number;
  /** Number of messages (posts). Absent when the node shows no "Messages" stat. */
  messages?: number;
  /** The node has content you haven't read. */
  unread: boolean;
  /** The latest post in the node. Absent when the node shows none (e.g. an empty forum or a link). */
  lastPost?: LastPost;
  /** Sub-forums linked under the node, in the site's order. Empty when there are none. */
  subforums: {
    /** The sub-forum's node id. */
    id: number;
    /** Sub-forum name. */
    title: string;
    /** Absolute URL of the sub-forum. */
    url: string;
  }[];
  /** On `forums.watched()`: how you watch it. `notify: 'none'` lists the forum without notifications. */
  watch?: {
    /** What you're notified about: `thread` (new threads), `message` (new messages) or `none`. */
    notify: 'thread' | 'message' | 'none';
    /** Notifications come as alerts. */
    alerts: boolean;
    /** Notifications come as emails. */
    email: boolean;
  };
}

/** A category block on the forum list, with its forums. */
export interface Category {
  /** The category's node id. */
  id: number;
  /** Category name. */
  title: string;
  /** Absolute URL of the category. */
  url: string;
  /** Description under the category header. Absent when there is none. */
  description?: string;
  /** The nodes in this category, in the site's order. */
  forums: ForumNode[];
}

/** A thread row in a thread list (forum page, "what's new", watched threads, search by forum). */
export interface ThreadSummary {
  /** The site's numeric thread id. */
  id: number;
  /** Thread title, without its prefix. */
  title: string;
  /** Absolute thread URL (without a trailing `unread` or `latest`). */
  url: string;
  /** Prefix label text, e.g. "Question". Absent when the thread has none. */
  prefix?: string;
  /** Who started the thread. Absent when the row has no member link. */
  author?: UserRef;
  /** When the thread was started, in Unix seconds. Absent when the row shows no start date. */
  startDate?: Timestamp;
  /** Number of replies. Absent when the row shows no "Replies" count. */
  replies?: number;
  /** Number of views. Absent when the row shows no "Views" count. */
  views?: number;
  /** Date and author of the latest post. Absent when the row shows none. */
  lastPost?: LastPost;
  /** Pinned to the top of the forum. */
  sticky: boolean;
  /** Closed to new replies. */
  locked: boolean;
  /** The thread has posts you haven't read. */
  unread: boolean;
  /** Set on "what's new" and watched lists, where threads come from many forums. */
  forum?: {
    /** The forum's node id. */
    id: number;
    /** Forum name. */
    title: string;
    /** Absolute URL of the forum. */
    url: string;
  };
  /** On `threads.watched()`: you also get emails for this thread. Absent on other lists. */
  watchEmail?: boolean;
}

/** A forum page: its threads (one page) plus the forum's own details. */
export interface ForumPage extends Paged<ThreadSummary> {
  /** The forum's node id, from the canonical URL (0 when there is none). */
  id: number;
  /** Forum name. */
  title: string;
  /** Description under the title. Absent when there is none. */
  description?: string;
  /** Sub-forums shown above the thread list. Empty when there are none. */
  subforums: ForumNode[];
  /** You can start a thread here (the "Post thread" link is shown). */
  canPostThread: boolean;
}

/** The author box next to a post or direct message. */
export interface PostAuthor extends UserRef {
  /** User title under the name, e.g. "Contributor". Absent when none is shown. */
  title?: string;
  /** Profile extras shown next to posts, e.g. { Messages: "51", Location: "Australia", "# of dives": "200 - 499" }. */
  extras: Record<string, string>;
}

/** A reaction type shown in a post's reaction summary. */
export interface Reaction {
  /** Reaction type id (matches {@link ReactionType.id}). */
  id: number;
  /** Reaction name, e.g. "Like". Empty string when the icon has no title. */
  title: string;
}

/** A file attached to a post. */
export interface Attachment {
  /** The site's numeric attachment id. */
  id: number;
  /** File name as shown. Empty string when none is shown. */
  name: string;
  /** Absolute URL of the attachment. */
  url: string;
  /** Absolute URL of the thumbnail image. Absent when the attachment shows no image. */
  thumbnailUrl?: string;
}

/** A post in a thread. */
export interface Post {
  /** The site's numeric post id. */
  id: number;
  /** The "#n" position in the thread. Absent when the post shows no "#n" (an article thread's first post is 1). */
  position?: number;
  /** Who wrote the post. */
  author: PostAuthor;
  /** When it was posted, in Unix seconds. 0 when the post shows no timestamp. */
  date: Timestamp;
  /**
   * Rendered post body HTML (`.bbWrapper`), as the site sent it: not sanitized (use {@link sanitizeHtml} or
   * {@link parseContent} before rendering). Relative links are left as the site rendered them.
   */
  html: string;
  /** Reaction types in the post's reaction summary (which kinds, not how many). Empty when nobody reacted. */
  reactions: Reaction[];
  /** e.g. "divebuddy and reefwalker" or "divebuddy, reefwalker and 3 others". Absent when nobody reacted. */
  reactionsText?: string;
  /** Files attached to the post. */
  attachments: Attachment[];
  /** When the post was last edited, in Unix seconds. Absent when it shows no "Last edited" line. */
  lastEdit?: Timestamp;
  /** You haven't read this post yet. */
  unread: boolean;
  /** You bookmarked this post. */
  bookmarked: boolean;
  /** You can edit this post (the Edit link is shown). */
  canEdit: boolean;
  /** You can delete this post (the Delete link is shown). */
  canDelete: boolean;
  /** Reaction the logged-in user gave, if any. */
  myReactionId?: number;
  /** Question threads: vote score, your vote, whether you can vote. Absent on posts without voting. */
  votes?: {
    /** Net vote score (`data-score`). */
    score: number;
    /** Your vote. Absent when you haven't voted. */
    mine?: 'up' | 'down';
    /** At least one vote button is enabled for you. */
    canVote: boolean;
  };
  /** Question threads: this post is the accepted solution. */
  isSolution: boolean;
  /** You can mark/unmark this post as the solution (thread starter). */
  canMarkSolution: boolean;
}

/** One answer's tally in a poll's results. */
export interface PollResult {
  /** The answer text. */
  text: string;
  /** Number of votes for this answer. */
  votes: number;
  /** Share of the votes, 0–100 as the site rounds it. 0 when not shown. */
  percentage: number;
  /** You chose this one. */
  voted: boolean;
}

/** A thread's poll. */
export interface Poll {
  /** The site's numeric poll id (0 when the page doesn't show it). */
  id: number;
  /** The poll question. */
  question: string;
  /** Checkboxes (several answers allowed) vs radio buttons. */
  multiple: boolean;
  /** The answers, in the site's order. */
  responses: {
    /** Response id to vote with. 0 when the page shows only results (no vote form). */
    id: number;
    /** The answer text. */
    text: string;
  }[];
  /** The vote form is shown (you haven't voted, or changing votes is allowed). */
  canVote: boolean;
  /** Present when the thread page already shows results (e.g. after you voted). */
  results?: PollResult[];
}

/** A thread page: one page of posts plus the thread's details. */
export interface Thread extends Paged<Post> {
  /** The site's numeric thread id. */
  id: number;
  /** Thread title, without its prefix. */
  title: string;
  /** Absolute thread URL (first page, without `page-n`). */
  url: string;
  /** Prefix label text, e.g. "Question". Absent when the thread has none. */
  prefix?: string;
  /** Who started the thread, from the line under the title. Absent when there is no member link. */
  author?: UserRef;
  /** When the thread was started, in Unix seconds. Absent when not shown. */
  startDate?: Timestamp;
  /** The forum the thread is in (last forum in the breadcrumbs). Absent when the breadcrumbs have no forum. */
  forum?: {
    /** The forum's node id. */
    id: number;
    /** Forum name. */
    title: string;
    /** Absolute URL of the forum. */
    url: string;
  };
  /** The thread's tags. Empty when it has none. */
  tags: string[];
  /** You can reply (the quick-reply form is shown). */
  canReply: boolean;
  /** You watch this thread. */
  watched: boolean;
  /** The thread's poll. Absent when it has none. */
  poll?: Poll;
  /** You can change the title and prefix (`threads.edit`): thread starters, within the site's edit time limit. */
  canEditTitle?: boolean;
  /** You can change the tags (`threads.setTags`). */
  canEditTags?: boolean;
  /**
   * The "Similar threads" the site lists under the thread (up to five), each with its forum. Absent when the page has
   * none (some thread types and guest pages leave the block out).
   */
  similar?: ThreadSummary[];
}

/** `threads.newPosts`: posts added to a thread after a given time. */
export interface NewPosts {
  /** The new posts, oldest first. The site sends at most the newest three. Empty when nothing is new. */
  items: Post[];
  /** The newest post's date: pass it as `after` on the next call. Absent when nothing is new. */
  lastDate?: Timestamp;
  /**
   * More posts arrived than the site sends at once: `items` are only the newest, and the ones before them are missing.
   * Reload the thread's last page (or pages) instead.
   */
  more: boolean;
}

/** A poll to attach to a new thread (`threads.create(…, { poll })`). Defaults match the site's form. */
export interface NewPoll {
  /** The poll question. */
  question: string;
  /** 2 or more answers; the site allows up to `ReplyForm.pollMaxResponses` (10 on ScubaBoard). */
  responses: string[];
  /** How many answers a voter may pick: 1 (default), a number, or `'unlimited'`. */
  maxVotes?: number | 'unlimited';
  /** Voters may change their vote. Default true. */
  changeVote?: boolean;
  /** Results are visible before voting. Default true. */
  viewResultsUnvoted?: boolean;
  /** Show who voted for what. Default false. */
  publicVotes?: boolean;
  /** Close the poll after this long (1–365 units). Default: never. */
  closeAfter?: {
    /** How many `units`, 1–365. */
    length: number;
    /** The unit of `length`. */
    units: 'hours' | 'days' | 'weeks' | 'months';
  };
}

/** One search result. */
export interface SearchResult {
  /** Result title, without its prefix. */
  title: string;
  /** Absolute URL of the result. */
  url: string;
  /** Thread prefix label text. Absent when there is none. */
  prefix?: string;
  /** "Thread", "Post #12", "Media", "Resource", etc. Empty string when not recognised. */
  kind: string;
  /** Thread id, when the result links to a thread or a post in one. */
  threadId?: number;
  /** Post id, when the result links to a post. */
  postId?: number;
  /** Text excerpt shown under the title (plain text). */
  snippet: string;
  /** Who wrote it. Absent when the result has no member link. */
  author?: UserRef;
  /** When it was posted, in Unix seconds. Absent when not shown. */
  date?: Timestamp;
  /** The forum it's in. Absent when the result shows no forum link. */
  forum?: {
    /** The forum's node id. */
    id: number;
    /** Forum name. */
    title: string;
    /** Absolute URL of the forum. */
    url: string;
  };
  /** Thread results only. */
  replies?: number;
}

/** A page of search results. */
export interface SearchPage extends Paged<SearchResult> {
  /** The site's search id from `/search/{id}/` (0 when the URL has none). */
  searchId: number;
  /** Absolute URL of the results; use it to fetch more pages. */
  url: string;
}

/** An alert (notification) from the alerts page or popup. */
export interface Alert {
  /** The site's numeric alert id. */
  id: number;
  /** You haven't read this alert yet. */
  unread: boolean;
  /** Who caused the alert. Absent when the alert has no member link. */
  user?: UserRef;
  /** Plain-text alert, e.g. "divebuddy updated the resource Reef Planner." */
  text: string;
  /** The alert's HTML as the site sent it, without the date line. Not sanitized. */
  html: string;
  /** Absolute URL of what the alert is about. Absent when the alert has no link. */
  url?: string;
  /** When it happened, in Unix seconds. Absent when not shown. */
  date?: Timestamp;
}

/** A row in the direct-message list. */
export interface ConversationSummary {
  /** The site's numeric conversation id. */
  id: number;
  /** Conversation title. */
  title: string;
  /** Absolute URL of the conversation (without a trailing `unread` or `latest`). */
  url: string;
  /** The first member listed in the row (`participants[0]`). Absent when none is listed. */
  starter?: UserRef;
  /** Members listed in the row; may be fewer than `participantCount`. */
  participants: UserRef[];
  /** When the conversation was started, in Unix seconds. Absent when not shown. */
  startDate?: Timestamp;
  /** Number of replies. Absent when not shown. */
  replies?: number;
  /** Number of participants. Absent when not shown. */
  participantCount?: number;
  /** Date and author of the latest message. Absent when not shown. */
  lastMessage?: LastPost;
  /** The conversation has messages you haven't read. */
  unread: boolean;
  /** Closed to new replies. */
  locked: boolean;
}

/** A message in a direct-message conversation. */
export interface ConversationMessage {
  /** The site's numeric message id. */
  id: number;
  /** Who wrote it. */
  author: PostAuthor;
  /** When it was sent, in Unix seconds. 0 when the message shows no timestamp. */
  date: Timestamp;
  /** Message body HTML (`.bbWrapper`) as the site sent it. Not sanitized. */
  html: string;
}

/** A direct-message conversation page: one page of messages plus its details. */
export interface Conversation extends Paged<ConversationMessage> {
  /** The site's numeric conversation id. */
  id: number;
  /** Conversation title. */
  title: string;
  /** Absolute URL of the conversation (first page, without `page-n`). */
  url: string;
  /** You can reply (the reply form is shown). */
  canReply: boolean;
  /** You can add members (`messages.invite`). */
  canInvite?: boolean;
  /** You can change the title and options (`messages.edit`). */
  canEdit?: boolean;
}

/** A member's profile header. */
export interface Member extends UserRef {
  /** User title, e.g. "Contributor". Absent when none is shown. */
  title?: string;
  /** Location as shown on the profile. Absent when the member hasn't set one. */
  location?: string;
  /** When the member registered, in Unix seconds. Absent when not shown. */
  joined?: Timestamp;
  /** When the member was last seen, in Unix seconds. Absent when not shown (e.g. hidden by the member). */
  lastSeen?: Timestamp;
  /** Number of messages (posts). Absent when not shown. */
  messages?: number;
  /** Reaction score. Absent when not shown. */
  reactionScore?: number;
  /** You can start a direct message with this member (the link is shown). */
  canMessage: boolean;
  /** You follow this member (the button reads "Unfollow"). Absent when there's no Follow button (your own profile, guests). */
  following?: boolean;
  /** You ignore this member (the button reads "Unignore"). Absent when there's no Ignore button (your own profile, guests). */
  ignoring?: boolean;
  /**
   * Profile banner, when the member has one: image URL and vertical position (0–100, percent). Read from the
   * banner's inline style; not yet seen live on ScubaBoard (few members have banners).
   */
  banner?: {
    /** Absolute URL of the banner image. */
    url: string;
    /** Vertical position in percent, 0–100 (50 when the style doesn't set it). */
    positionY: number;
  };
}

/** Fields read from a reply, edit or new-thread form, needed to submit it and attach files. */
export interface ReplyForm {
  /** Ties uploaded attachments to the message being written. Absent when the form has no (or an empty) `attachment_hash`. */
  attachmentHash?: string;
  /**
   * The form's `attachment_hash_combined` value (JSON with type, context and hash) used to upload. Absent when the
   * form allows no uploads (no field, or an empty one).
   */
  attachmentHashCombined?: string;
  /** Raw editor contents (the textarea's HTML text), when the form has an editor; prefilled when editing. */
  messageHtml?: string;
  /** Thread prefixes offered by the form. Empty when it offers none. */
  prefixes: {
    /** Prefix id. */
    id: number;
    /** Prefix label text. */
    title: string;
  }[];
  /** New-thread forms: thread types offered, e.g. ["discussion", "poll"]. */
  threadTypes?: string[];
  /** New-thread forms: most poll answers allowed. */
  pollMaxResponses?: number;
}

/**
 * `providers`: methods the account can use ("totp", "email", "backup").
 * `current`: the method the site's two-step screen opened with. For "email", the site has already sent a code.
 */
export type LoginResult =
  | {
      /** Logged in. */
      status: 'ok';
    }
  | {
      /** The account uses two-step verification; finish with `auth.loginTwoStep()`. */
      status: 'two-step';
      /** Methods the account can use ("totp", "email", "backup"). */
      providers: string[];
      /** The method the two-step screen opened with. For "email", the site has already sent a code. Absent when the screen names none. */
      current?: string;
    };

/** Cookie name → value. Persist this to restore a login later. */
export type SessionCookies = Record<string, string>;

// ---------------------------------------------------------------- 0.3 coverage

/** A reaction the site offers (from the reaction picker or the who-reacted list). */
export interface ReactionType {
  /** Reaction type id. */
  id: number;
  /** Reaction name, e.g. "Like". Empty string when the icon has no title. */
  title: string;
  /** Absolute URL of the reaction's icon. Absent when it has no image. */
  imageUrl?: string;
}

/** A row in a member list (followers, following, ignored, online, staff). */
export interface MemberListItem extends UserRef {
  /** Line under the name, e.g. "Contributor · 1,737 messages". */
  blurb?: string;
}

/** How many of each reaction a post got (the tabs of the who-reacted page). */
export interface ReactionCount {
  /** Reaction type id. */
  reactionId: number;
  /** How many members gave this reaction. */
  count: number;
}

/** One row of a post's who-reacted list. */
export interface ReactionEntry {
  /** Who reacted. */
  user: UserRef;
  /** Which reaction they gave. */
  reaction: ReactionType;
  /** When they reacted, in Unix seconds. Absent when not shown. */
  date?: Timestamp;
}

/** A bookmark from your bookmarks list. */
export interface Bookmark {
  /** Title of the bookmarked content. */
  title: string;
  /** Absolute URL of the bookmarked content. */
  url: string;
  /** Post id, when the bookmark is for a post. */
  postId?: number;
  /** Your note when the bookmark has one, otherwise the start of the post: the list shows one or the other. `posts.bookmarkForm` gives the note itself. */
  snippet: string;
  /** Who wrote the bookmarked content. Absent when the row has no member link. */
  author?: UserRef;
  /** Date shown on the row, in Unix seconds. Absent when not shown. */
  date?: Timestamp;
  /** Your labels on this bookmark. Empty when it has none. */
  labels: string[];
  /** Your note, when the row shows it separately. Absent otherwise. */
  note?: string;
}

/** A row in a "latest activity" feed. */
export interface ActivityItem {
  /** Who did it. Absent when the row has no member link. */
  user?: UserRef;
  /** Plain text, e.g. "divebuddy replied to the thread Night dive at the pier". */
  text: string;
  /** Absolute URL of the content the activity is about. Absent when the row has no link. */
  url?: string;
  /** Excerpt of the content (plain text). Absent when there is none. */
  snippet?: string;
  /** When it happened, in Unix seconds. Absent when not shown. */
  date?: Timestamp;
}

/** A media item or album in a media gallery list. */
export interface MediaSummary {
  /** The site's numeric media id (album id for albums). */
  id: number;
  /** Title, or the thumbnail's alt text when the row has no title. */
  title: string;
  /** Absolute URL of the item or album. */
  url: string;
  /** `image`, `video`, `audio` or `embed` (e.g. YouTube) items, `album` for albums, `other` for anything else. */
  type: 'image' | 'video' | 'audio' | 'embed' | 'album' | 'other';
  /** Absolute URL of the thumbnail. Absent when the row shows none. */
  thumbnailUrl?: string;
  /** Who added it. Absent when not shown; `id` 0 and empty `url` when the row gives only the name. */
  author?: UserRef;
  /** When it was added, in Unix seconds. Absent when not shown. */
  date?: Timestamp;
}

/** A comment on a media item. */
export interface MediaComment {
  /** The site's numeric comment id. */
  id: number;
  /** Who wrote it. `id` is 0 when the comment has no member link. */
  author: PostAuthorLite;
  /** When it was posted, in Unix seconds. 0 when not shown. */
  date: Timestamp;
  /** Comment body HTML (`.bbWrapper`) as the site sent it. Not sanitized. */
  html: string;
}

/** A comment author: a {@link UserRef} with an optional user title. */
export interface PostAuthorLite extends UserRef {
  /** User title, e.g. "Contributor". The media comment parser doesn't fill it. */
  title?: string;
}

/** A media item's page. */
export interface MediaItem {
  /** The site's numeric media id. */
  id: number;
  /** Media title. */
  title: string;
  /** Absolute URL of the media page. */
  url: string;
  /** What the page shows: `image`, `video`, `embed` or `other` (the item page never reports `audio` or `album`). */
  type: MediaSummary['type'];
  /** Absolute full-size image URL for images; the video file URL for videos. Absent otherwise. */
  imageUrl?: string;
  /** Image width in pixels, from the image's attributes. Images only. */
  width?: number;
  /** Image height in pixels, from the image's attributes. Images only. */
  height?: number;
  /** Rendered embed (YouTube etc.) for embed items. Not sanitized. */
  embedHtml?: string;
  /** Description HTML as the site sent it. Not sanitized. Absent when there is no description. */
  descriptionHtml?: string;
  /** Who added it. Absent when not shown. */
  author?: UserRef;
  /** When it was added, in Unix seconds. Absent when not shown. */
  date?: Timestamp;
  /** The media category. Absent when the page shows none. */
  category?: {
    /** Category id. */
    id: number;
    /** Category name. */
    title: string;
    /** Absolute URL of the category. */
    url: string;
  };
  /** The album it's in. Absent when it isn't in one. */
  album?: {
    /** Album id. */
    id: number;
    /** Album title. */
    title: string;
    /** Absolute URL of the album. */
    url: string;
  };
  /** Number of views. Absent when not shown. */
  views?: number;
  /** Comments shown on the page. */
  comments: MediaComment[];
  /** You can comment (the comment form is shown). */
  canComment: boolean;
  /** Reaction the logged-in user gave, if any. */
  myReactionId?: number;
}

/** A resource row in a resource list. */
export interface ResourceSummary {
  /** The site's numeric resource id. */
  id: number;
  /** Resource title, without the version. */
  title: string;
  /** Absolute URL of the resource. */
  url: string;
  /** Current version string, e.g. "1.2". Absent when not shown. */
  version?: string;
  /** Short tag line under the title. Absent when there is none. */
  tagLine?: string;
  /** Absolute URL of the resource icon. Absent when it has none. */
  iconUrl?: string;
  /** Who posted it. Absent when the row has no member link. */
  author?: UserRef;
  /** When it was first posted, in Unix seconds. Absent when not shown. */
  date?: Timestamp;
  /** When it was last updated, in Unix seconds. Absent when not shown. */
  updated?: Timestamp;
  /** Average star rating, 0–5 (0 when unrated). Absent when the row shows no rating. */
  rating?: number;
  /** Number of ratings. The resource list parser doesn't fill it; use `resources.get()` for it. */
  ratingCount?: number;
  /** Number of downloads. Absent when not shown. */
  downloads?: number;
  /** You watch this resource. */
  watched: boolean;
}

/** A resource's overview page. */
export interface Resource {
  /** The site's numeric resource id. */
  id: number;
  /** Resource title, without the version. */
  title: string;
  /** Absolute URL of the resource overview. */
  url: string;
  /** Current version string. Absent when not shown. */
  version?: string;
  /** Short tag line under the title. Absent when there is none. */
  tagLine?: string;
  /** Overview body HTML (`.bbWrapper`) as the site sent it. Not sanitized. Empty string when missing. */
  descriptionHtml: string;
  /** Who posted it. Absent when not shown. */
  author?: UserRef;
  /** The resource category (last in the breadcrumbs). Absent when none. */
  category?: {
    /** Category id. */
    id: number;
    /** Category name. */
    title: string;
    /** Absolute URL of the category. */
    url: string;
  };
  /** Number of downloads. Absent when not shown. */
  downloads?: number;
  /** Number of views. Absent when not shown. */
  views?: number;
  /** When it was first released, in Unix seconds. Absent when not shown. */
  firstRelease?: Timestamp;
  /** When it was last updated, in Unix seconds. Absent when not shown. */
  lastUpdate?: Timestamp;
  /** Average star rating, 0–5 (0 when unrated). Absent when the page shows no rating. */
  rating?: number;
  /** Number of ratings, from the rating block. Absent when not shown. */
  ratingCount?: number;
  /** "Download" / "Go to download" button target. */
  downloadUrl?: string;
  /** Resource icon (public image), when the author set one. */
  iconUrl?: string;
  /** Written reviews, from the "Reviews (n)" tab. Ratings without text count in `ratingCount` only. */
  reviewCount?: number;
  /** "Latest reviews" from the overview page, newest first. */
  reviews: ResourceReview[];
  /** Tabs present on the page, e.g. ["Overview", "Updates", "Reviews", "History"]. */
  tabs: string[];
  /** You can edit the resource (the page links to this resource's own `/edit` route). */
  canEdit: boolean;
  /** You can post updates and new versions (`resources.postUpdate`). Absent when the page doesn't link this resource's `/post-update`. */
  canPostUpdate?: boolean;
}

/** An update (announcement) on a resource's Updates tab. */
export interface ResourceUpdate {
  /** The site's numeric update id. */
  id: number;
  /** Update title. */
  title: string;
  /** Absolute URL of the update. */
  url: string;
  /** When it was posted, in Unix seconds. Absent when not shown. */
  date?: Timestamp;
  /** Body HTML (`.bbWrapper`). */
  html: string;
}

/** Choices on the thread search form (`search.form()`), in the site's order. */
export interface SearchForm {
  /** Thread prefixes, with their group ("Marketplace Prefixes", …). */
  prefixes: {
    /** Prefix id. */
    id: number;
    /** Prefix label text. */
    title: string;
    /** Prefix group name. Absent for ungrouped prefixes. */
    group?: string;
  }[];
  /** Forums, nested by `depth` (0 = top level; top-level entries are categories). */
  forums: {
    /** Node id. */
    id: number;
    /** Forum or category name. */
    title: string;
    /** Nesting level, 0 for top level. */
    depth: number;
  }[];
  /** e.g. relevance, date, replies. */
  orders: {
    /** Value to send as `order`. */
    value: string;
    /** Label shown on the form. */
    label: string;
  }[];
  /** Search tabs: post (threads), resource, xfmg_media, conversation_message, … */
  types: {
    /** Value to send as `type`. */
    value: string;
    /** Tab label. */
    label: string;
  }[];
}

/** A review of a resource. */
export interface ResourceReview {
  /** The site's numeric review id. */
  id: number;
  /** Who wrote it. Absent when the review has no member link. */
  author?: UserRef;
  /**
   * 1–5 stars (the site requires a rating with every review). 0 when the stars can't be read from the page,
   * which only a change to the site's markup would cause.
   */
  rating: number;
  /** When it was posted, in Unix seconds. Absent when not shown. */
  date?: Timestamp;
  /** Resource version the review was written for. Absent when the review doesn't name one. */
  version?: string;
  /** Plain text; line breaks kept. */
  message: string;
}
