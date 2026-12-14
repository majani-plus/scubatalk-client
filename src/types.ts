/** Unix timestamp in seconds, as XenForo renders it (`data-timestamp`). */
export type Timestamp = number;

export interface UserRef {
  id: number;
  name: string;
  url: string;
  avatarUrl?: string;
}

export interface Paged<T> {
  items: T[];
  page: number;
  totalPages: number;
}

/**
 * The logged-in account's standing, from the notices the site shows on every page.
 * `awaiting-approval`: registered but not yet approved by an administrator (can read, can't post).
 * `awaiting-email`: the email address isn't confirmed yet.
 */
export type AccountState = 'valid' | 'awaiting-approval' | 'awaiting-email' | 'banned';
export interface AccountStatus {
  state: AccountState;
  /** The site's own sentences for those notices (show these to the user). */
  notices: string[];
}

export interface Visitor {
  conversationsUnread: number;
  alertsUnviewed: number;
  totalUnread: number;
}

export interface LastPost {
  date: Timestamp;
  user?: UserRef;
  threadTitle?: string;
  threadUrl?: string;
}

export interface ForumNode {
  id: number;
  type: 'forum' | 'category' | 'link' | 'page' | 'other';
  title: string;
  url: string;
  description?: string;
  threads?: number;
  messages?: number;
  unread: boolean;
  lastPost?: LastPost;
  subforums: { id: number; title: string; url: string }[];
  /** On `forums.watched()`: how you watch it. `notify: 'none'` lists the forum without notifications. */
  watch?: { notify: 'thread' | 'message' | 'none'; alerts: boolean; email: boolean };
}

export interface Category {
  id: number;
  title: string;
  url: string;
  description?: string;
  forums: ForumNode[];
}

export interface ThreadSummary {
  id: number;
  title: string;
  url: string;
  prefix?: string;
  author?: UserRef;
  startDate?: Timestamp;
  replies?: number;
  views?: number;
  lastPost?: LastPost;
  sticky: boolean;
  locked: boolean;
  unread: boolean;
  /** Set on "what's new" and watched lists, where threads come from many forums. */
  forum?: { id: number; title: string; url: string };
  /** On `threads.watched()`: you also get emails for this thread. */
  watchEmail?: boolean;
}

export interface ForumPage extends Paged<ThreadSummary> {
  id: number;
  title: string;
  description?: string;
  subforums: ForumNode[];
  canPostThread: boolean;
}

export interface PostAuthor extends UserRef {
  title?: string;
  /** Profile extras shown next to posts, e.g. { Messages: "51", Location: "Australia", "# of dives": "200 - 499" }. */
  extras: Record<string, string>;
}

export interface Reaction {
  id: number;
  title: string;
}

export interface Attachment {
  id: number;
  name: string;
  url: string;
  thumbnailUrl?: string;
}

export interface Post {
  id: number;
  /** The "#n" position in the thread. */
  position?: number;
  author: PostAuthor;
  date: Timestamp;
  /** Rendered post body HTML (`.bbWrapper`). Relative links are left as the site rendered them. */
  html: string;
  reactions: Reaction[];
  /** e.g. "divebuddy and reefwalker" or "divebuddy, reefwalker and 3 others". */
  reactionsText?: string;
  attachments: Attachment[];
  lastEdit?: Timestamp;
  unread: boolean;
  bookmarked: boolean;
  canEdit: boolean;
  canDelete: boolean;
  /** Reaction the logged-in user gave, if any. */
  myReactionId?: number;
  /** Question threads: vote score, your vote, whether you can vote. */
  votes?: { score: number; mine?: 'up' | 'down'; canVote: boolean };
  /** Question threads: this post is the accepted solution. */
  isSolution: boolean;
  /** You can mark/unmark this post as the solution (thread starter). */
  canMarkSolution: boolean;
}

export interface PollResult {
  text: string;
  votes: number;
  percentage: number;
  /** You chose this one. */
  voted: boolean;
}

export interface Poll {
  id: number;
  question: string;
  /** Checkboxes (several answers allowed) vs radio buttons. */
  multiple: boolean;
  responses: { id: number; text: string }[];
  /** The vote form is shown (you haven't voted, or changing votes is allowed). */
  canVote: boolean;
  /** Present when the thread page already shows results (e.g. after you voted). */
  results?: PollResult[];
}

export interface Thread extends Paged<Post> {
  id: number;
  title: string;
  url: string;
  prefix?: string;
  author?: UserRef;
  startDate?: Timestamp;
  forum?: { id: number; title: string; url: string };
  tags: string[];
  canReply: boolean;
  watched: boolean;
  poll?: Poll;
  /** You can change the title and prefix (`threads.edit`): thread starters, within the site's edit time limit. */
  canEditTitle?: boolean;
  /** You can change the tags (`threads.setTags`). */
  canEditTags?: boolean;
}

/** A poll to attach to a new thread (`threads.create(…, { poll })`). Defaults match the site's form. */
export interface NewPoll {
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
  closeAfter?: { length: number; units: 'hours' | 'days' | 'weeks' | 'months' };
}

export interface SearchResult {
  title: string;
  url: string;
  prefix?: string;
  /** "Thread", "Post #12", "Media", "Resource", etc. */
  kind: string;
  threadId?: number;
  postId?: number;
  snippet: string;
  author?: UserRef;
  date?: Timestamp;
  forum?: { id: number; title: string; url: string };
  /** Thread results only. */
  replies?: number;
}

export interface SearchPage extends Paged<SearchResult> {
  searchId: number;
  url: string;
}

export interface Alert {
  id: number;
  unread: boolean;
  user?: UserRef;
  /** Plain-text alert, e.g. "divebuddy updated the resource Reef Planner." */
  text: string;
  html: string;
  url?: string;
  date?: Timestamp;
}

export interface ConversationSummary {
  id: number;
  title: string;
  url: string;
  starter?: UserRef;
  participants: UserRef[];
  startDate?: Timestamp;
  replies?: number;
  participantCount?: number;
  lastMessage?: LastPost;
  unread: boolean;
  locked: boolean;
}

export interface ConversationMessage {
  id: number;
  author: PostAuthor;
  date: Timestamp;
  html: string;
}

export interface Conversation extends Paged<ConversationMessage> {
  id: number;
  title: string;
  url: string;
  canReply: boolean;
  /** You can add members (`messages.invite`). */
  canInvite?: boolean;
  /** You can change the title and options (`messages.edit`). */
  canEdit?: boolean;
}

export interface Member extends UserRef {
  title?: string;
  location?: string;
  joined?: Timestamp;
  lastSeen?: Timestamp;
  messages?: number;
  reactionScore?: number;
  canMessage: boolean;
  /**
   * Profile banner, when the member has one: image URL and vertical position (0–100, percent). Read from the
   * banner's inline style; not yet seen live on ScubaBoard (few members have banners).
   */
  banner?: { url: string; positionY: number };
}

export interface ReplyForm {
  /** Ties uploaded attachments to the message being written. */
  attachmentHash?: string;
  attachmentHashCombined?: string;
  /** Raw editor contents, when editing. */
  messageHtml?: string;
  prefixes: { id: number; title: string }[];
  /** New-thread forms: thread types offered, e.g. ["discussion", "poll"]. */
  threadTypes?: string[];
  /** New-thread forms: most poll answers allowed. */
  pollMaxResponses?: number;
}

/**
 * `providers`: methods the account can use ("totp", "email", "backup").
 * `current`: the method the site's two-step screen opened with. For "email", the site has already sent a code.
 */
export type LoginResult = { status: 'ok' } | { status: 'two-step'; providers: string[]; current?: string };

/** Cookie name → value. Persist this to restore a login later. */
export type SessionCookies = Record<string, string>;

// ---------------------------------------------------------------- 0.3 coverage

export interface ReactionType {
  id: number;
  title: string;
  imageUrl?: string;
}

export interface MemberListItem extends UserRef {
  /** Line under the name, e.g. "Contributor · 1,737 messages". */
  blurb?: string;
}

/** How many of each reaction a post got (the tabs of the who-reacted page). */
export interface ReactionCount {
  reactionId: number;
  count: number;
}

export interface ReactionEntry {
  user: UserRef;
  reaction: ReactionType;
  date?: Timestamp;
}

export interface Bookmark {
  title: string;
  url: string;
  postId?: number;
  /** Your note when the bookmark has one, otherwise the start of the post: the list shows one or the other. `posts.bookmarkForm` gives the note itself. */
  snippet: string;
  author?: UserRef;
  date?: Timestamp;
  labels: string[];
  note?: string;
}

export interface ActivityItem {
  user?: UserRef;
  /** Plain text, e.g. "divebuddy replied to the thread Night dive at the pier". */
  text: string;
  url?: string;
  snippet?: string;
  date?: Timestamp;
}

export interface MediaSummary {
  id: number;
  title: string;
  url: string;
  type: 'image' | 'video' | 'audio' | 'embed' | 'album' | 'other';
  thumbnailUrl?: string;
  author?: UserRef;
  date?: Timestamp;
}

export interface MediaComment {
  id: number;
  author: PostAuthorLite;
  date: Timestamp;
  html: string;
}

export interface PostAuthorLite extends UserRef {
  title?: string;
}

export interface MediaItem {
  id: number;
  title: string;
  url: string;
  type: MediaSummary['type'];
  /** Full-size image URL for images. */
  imageUrl?: string;
  width?: number;
  height?: number;
  /** Rendered embed (YouTube etc.) for embed items. */
  embedHtml?: string;
  descriptionHtml?: string;
  author?: UserRef;
  date?: Timestamp;
  category?: { id: number; title: string; url: string };
  album?: { id: number; title: string; url: string };
  views?: number;
  comments: MediaComment[];
  canComment: boolean;
  /** Reaction the logged-in user gave, if any. */
  myReactionId?: number;
}

export interface ResourceSummary {
  id: number;
  title: string;
  url: string;
  version?: string;
  tagLine?: string;
  iconUrl?: string;
  author?: UserRef;
  date?: Timestamp;
  updated?: Timestamp;
  rating?: number;
  ratingCount?: number;
  downloads?: number;
  watched: boolean;
}

export interface Resource {
  id: number;
  title: string;
  url: string;
  version?: string;
  tagLine?: string;
  descriptionHtml: string;
  author?: UserRef;
  category?: { id: number; title: string; url: string };
  downloads?: number;
  views?: number;
  firstRelease?: Timestamp;
  lastUpdate?: Timestamp;
  rating?: number;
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
  canEdit: boolean;
  /** You can post updates and new versions (`resources.postUpdate`). */
  canPostUpdate?: boolean;
}

/** An update (announcement) on a resource's Updates tab. */
export interface ResourceUpdate {
  id: number;
  title: string;
  url: string;
  date?: Timestamp;
  /** Body HTML (`.bbWrapper`). */
  html: string;
}

/** Choices on the thread search form (`search.form()`), in the site's order. */
export interface SearchForm {
  /** Thread prefixes, with their group ("Marketplace Prefixes", …). */
  prefixes: { id: number; title: string; group?: string }[];
  /** Forums, nested by `depth` (0 = top level; top-level entries are categories). */
  forums: { id: number; title: string; depth: number }[];
  /** e.g. relevance, date, replies. */
  orders: { value: string; label: string }[];
  /** Search tabs: post (threads), resource, xfmg_media, conversation_message, … */
  types: { value: string; label: string }[];
}

export interface ResourceReview {
  id: number;
  author?: UserRef;
  /** 1–5 stars. */
  rating: number;
  date?: Timestamp;
  /** Resource version the review was written for. */
  version?: string;
  /** Plain text; line breaks kept. */
  message: string;
}
