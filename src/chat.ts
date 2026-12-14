// Site chat ("General chit-chat", the Siropu Chat add-on at /chat/). Built only on public primitives.
// Routes come from the add-on's own script (js/siropu/chat/core.min.js); see docs/site-map.md.
import type { HTMLElement } from 'node-html-parser';
import type { CallOptions, ScubaTalk, VerifyResult, WriteOptions, XfJson } from './client.ts';
import { ScubaTalkError } from './errors.ts';
import { absUrl, dom } from './parse.ts';
import { call, int, normalizeMessageHtml, plain } from './resources.ts';
import type { Timestamp, UserRef } from './types.ts';

/** A line in the chat room. */
export interface ChatMessage {
  /** Message id. Ids grow over time, so they order messages. */
  id: number;
  /** Who wrote it. Absent on system lines (`bot`), e.g. "X has left the room". */
  user?: UserRef;
  /** Message body HTML (`.bbWrapper` contents), like `Post.html`. Feed it to `parseContent`. */
  html: string;
  /** When it was posted (Unix seconds). */
  date: Timestamp;
  /** A line the chat itself wrote, e.g. "X has left the room." No `user` on these. */
  bot: boolean;
  /** You may like it (the like link is shown). */
  canLike: boolean;
  /** You liked it (the like link reads "Unlike"). */
  liked: boolean;
  /** Members who liked it, when the site lists them. */
  likes: UserRef[];
  /** You may report it (the report link is shown). */
  canReport: boolean;
}

/**
 * A member in the room's user list: members of the room who were recently active. Posting sets the activity
 * time; viewing the chat and polling don't. Seen on ScubaBoard: `active` 455 s after a message, `idle` at 640 s,
 * gone from the list between 25.6 and 30.4 minutes (likely 30), without a line in the room.
 */
export interface ChatUser extends UserRef {
  /** Activity the site shows next to the name. Absent when the row doesn't say. `inactive` members leave the list. */
  activity?: 'active' | 'idle' | 'inactive';
  /** Last activity (posting, joining) as the site recorded it, in Unix seconds. */
  lastActive?: Timestamp;
  /** The member's chat status line (`chat.setStatus`). */
  status?: string;
}

/** The chat page's room, from `chat.room()`. */
export interface ChatRoom {
  /** Room id (1, "General chit-chat", on ScubaBoard). */
  id: number;
  /** Room name as the tab or header shows it. */
  name: string;
  /** Oldest first. The site shows the latest ones only (`messageDisplayLimit`, 25 on ScubaBoard). */
  messages: ChatMessage[];
  /** Members in the room's user list (joined and recently active). */
  users: ChatUser[];
  /** You are a member of this room (the page shows its tab). */
  joined?: boolean;
  /** The visitor may write here (has chat permission, and the room isn't read-only). */
  canPost: boolean;
  /** Highest message id seen: pass it to `since()`. */
  lastId: number;
}

/** What changed in the room since a message id, from `chat.since()` and `chat.send()`. */
export interface ChatUpdate {
  /** New messages, oldest first. */
  messages: ChatMessage[];
  /** Pass to the next `since()`. Unchanged when nothing is new. */
  lastId: number;
  /** Members active in the room. */
  userCount: number;
  /** The site's "someone is chatting" flag; when false it polls slowly itself. */
  active: boolean;
  /** Messages edited since, with their new HTML. Replace their bodies in what you show. */
  edited: {
    /** Message id. */
    id: number;
    /** The new body HTML (`.bbWrapper` contents). */
    html: string;
  }[];
  /** Ids of messages removed since. Remove them from what you show. */
  deleted: number[];
  /**
   * Messages whose likes changed since, with everyone who likes them now (empty: no likes left). Doesn't say
   * whether you like it: keep `liked` from your own toggles.
   */
  likes?: {
    /** Message id. */
    id: number;
    /** Everyone who likes it now. */
    users: UserRef[];
  }[];
  /** The room's user list, when the site sent it (it changed, or on the first poll). Omits inactive members. */
  users?: ChatUser[];
  /** Rooms you are a member of. */
  joinedRooms?: number[];
}

const DEFAULT_ROOM = 1;

const msgUser = (a: HTMLElement | null): UserRef | undefined => {
  const id = Number(a?.getAttribute('data-user-id'));
  return a && id ? { id, name: a.text.replace(/\s+/g, ' ').trim(), url: absUrl(a.getAttribute('href')) } : undefined;
};

const activities = ['active', 'idle', 'inactive'] as const;
const activityOf = (v: string | undefined) => activities.find((a) => a === v);

/** Rows of a room's user list (`.siropuChatUsers li[data-user-id]`), from the page or an update's `html`. */
export function parseChatUsers(html: string): ChatUser[] {
  return dom(html)
    .querySelectorAll('li[data-user-id]')
    .map((li): ChatUser => {
      const id = Number(li.getAttribute('data-user-id'));
      const img = li.querySelector('a.avatar img');
      const status = li.querySelector('.siropuChatUserStatus')?.text.replace(/\s+/g, ' ').trim();
      const activity = activityOf(li.querySelector('.siropuChatActivityStatus')?.getAttribute('data-status'));
      const lastActive = Number(li.getAttribute('data-last-active'));
      return {
        id,
        name: li.getAttribute('data-username') ?? li.querySelector('.username')?.text.trim() ?? '',
        url: absUrl(li.querySelector('a[href*="/members/"]')?.getAttribute('href') ?? `/community/members/${id}/`),
        ...(img && { avatarUrl: absUrl(img.getAttribute('src')) }),
        ...(activity && { activity }),
        ...(lastActive && { lastActive }),
        ...(status && { status }),
      };
    })
    .filter((u) => u.id > 0);
}

/** Message rows (`li.siropuChatMessageRow`) in a page or a reply fragment, oldest first. */
export function parseChatMessages(html: string): ChatMessage[] {
  const rows = dom(html)
    .querySelectorAll('li.siropuChatMessageRow[data-id]')
    .map((li): ChatMessage => {
      const id = Number(li.getAttribute('data-id'));
      const bot = li.classList.contains('siropuChatBot');
      const like = li.querySelector(`.siropuChatMessageActions a[href$="/message/${id}/like"]`);
      // ponytail: like markup is from the add-on's script, not seen live yet (no liked message in the room).
      const likes = li
        .querySelectorAll('.siropuChatMessageLikes a[data-user-id]')
        .map(msgUser)
        .filter((u) => !!u);
      return {
        id,
        ...(!bot && { user: msgUser(li.querySelector('.siropuChatMessageContentLeft > a.username[data-user-id]')) }),
        html: li.querySelector('.siropuChatMessageText .bbWrapper')?.innerHTML.trim() ?? '',
        date: Number(li.querySelector('time[data-timestamp]')?.getAttribute('data-timestamp')) || 0,
        bot,
        canLike: !!like,
        liked: /unlike/i.test(like?.getAttribute('title') ?? ''),
        likes: likes as UserRef[],
        canReport: !!li.querySelector(`.siropuChatMessageActions a[href$="/message/${id}/report"]`),
      };
    })
    .filter((m) => m.id > 0);
  // The archive lists newest first; rooms and updates oldest first.
  return rows.sort((a, b) => a.id - b.id);
}

/** The chat page (`/chat/`), for the first room shown. */
export function parseChatRoom(html: string): ChatRoom {
  const root = dom(html);
  const script = root.querySelectorAll('script').find((s) => s.text.includes('XF.SiropuChat.prototype'))?.text ?? '';
  const cfg = (key: string) => script.match(new RegExp(`\\b${key}:\\s*([^,\\n]+)`))?.[1]?.trim();
  const tab = root.querySelector('#siropuChatTabs a[data-room-id]');
  const id = Number(cfg('roomId')) || Number(tab?.getAttribute('data-room-id')) || DEFAULT_ROOM;
  const box = root.querySelector(`.siropuChatMessages[data-room-id="${id}"]`) ?? root.querySelector('.siropuChatMessages');
  const messages = parseChatMessages(box?.innerHTML ?? '');
  const fromCfg = Number(cfg('lastId')?.match(new RegExp(`"${id}":(\\d+)`))?.[1]);
  return {
    id,
    name: tab?.getAttribute('data-title') ?? root.querySelector('#siropuChatHeader span')?.text.replace(/\s+/g, ' ').trim() ?? '',
    messages,
    users: parseChatUsers(root.querySelector(`.siropuChatUsers[data-room-id="${id}"]`)?.innerHTML ?? ''),
    joined: !!tab,
    canPost:
      cfg('canUseChat') === 'true' &&
      !!root.querySelector('[data-xf-init="siropu-chat-form"]') &&
      tab?.getAttribute('data-readonly') !== '1',
    lastId: Math.max(fromCfg || 0, ...messages.map((m) => m.id), 0),
  };
}

/**
 * Reply to `chat/update` and `chat/submit`. PHP sends empty maps as `[]`, so every map may be an array.
 * `known`: members you already show; the site sends their activity without their row, so names come from here.
 */
export function parseChatUpdate(json: XfJson, roomId = DEFAULT_ROOM, lastId = 0, known: ChatUser[] = []): ChatUpdate {
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const room = obj(obj(json.rooms)[roomId]);
  const messages = parseChatMessages(String(room.messages ?? ''));
  const edited: ChatUpdate['edited'] = [];
  const deleted: number[] = [];
  const likes: NonNullable<ChatUpdate['likes']> = [];
  for (const [mid, a] of Object.entries(obj(obj(obj(json.actions).rooms)[roomId]))) {
    const kinds = obj(obj(a).action);
    // The add-on's script swaps `.siropuChatMessageLikes` for `action.likes` (HTML; empty removes it).
    if ('like' in kinds && typeof obj(a).likes === 'string')
      likes.push({
        id: Number(mid),
        users: dom(String(obj(a).likes))
          .querySelectorAll('a[data-user-id]')
          .map(msgUser)
          .filter((u): u is UserRef => !!u),
      });
    if ('delete' in kinds) deleted.push(Number(mid));
    else if ('edit' in kinds)
      edited.push({
        id: Number(mid),
        html:
          dom(String(obj(a).html ?? ''))
            .querySelector('.bbWrapper')
            ?.innerHTML.trim() ?? '',
      });
  }
  // Like the site's script: apply the map to the list you show. Rows come for members you don't list yet;
  // `inactive` removes one; a count of 0 empties the list; members not in the map stay.
  let users: ChatUser[] | undefined;
  if (json.updateUsers === true) {
    const list = new Map(Number(room.userCount) === 0 ? [] : known.map((k) => [k.id, k]));
    for (const [uid, raw] of Object.entries(obj(room.users))) {
      const u = obj(raw);
      const activity = activityOf(String(u.activity ?? ''));
      const row = parseChatUsers(String(u.html ?? ''))[0] ?? list.get(Number(uid));
      if (activity === 'inactive') list.delete(Number(uid));
      else if (row)
        list.set(row.id, { ...row, ...(activity && { activity }), ...(typeof u.status === 'string' && u.status && { status: u.status }) });
    }
    users = [...list.values()];
  }
  const joined = Array.isArray(json.joinedRooms) ? json.joinedRooms.map(Number) : undefined;
  return {
    messages,
    lastId: Math.max(Number(obj(json.lastId)[roomId]) || 0, lastId, ...messages.map((m) => m.id)),
    userCount: Number(room.userCount ?? json.userCount) || 0,
    active: json.active === true,
    edited,
    deleted,
    ...(likes.length > 0 && { likes }),
    ...(users && { users }),
    ...(joined && { joinedRooms: joined }),
  };
}

export function createChat(db: ScubaTalk) {
  let roomId = DEFAULT_ROOM;
  let seen = 0;
  // The user list as last seen, and when (the site's serverTime): the poll sends both, like the page does.
  let users: ChatUser[] = [];
  let usersAt = 0;
  let joined: number[] | undefined;
  const track = <T extends { lastId: number; users?: ChatUser[]; joinedRooms?: number[] }>(r: T, serverTime?: unknown) => {
    seen = Math.max(seen, r.lastId);
    if (r.users) {
      users = r.users;
      usersAt = Number(serverTime) || usersAt;
    }
    if (r.joinedRooms) joined = r.joinedRooms;
    return r;
  };

  const since = async (lastId: number, o?: CallOptions): Promise<ChatUpdate> => {
    const json = await db.request({
      operation: 'chat.since',
      action: 'check the chat for new messages',
      path: '/chat/update',
      method: 'POST',
      idempotent: true,
      fields: {
        channel: 'room',
        room_id: roomId,
        [`last_id[${roomId}]`]: lastId,
        is_chat_page: 1,
        [`users[${roomId}][]`]: users.map((u) => u.id),
        user_last_update: usersAt,
      },
      ...call(o),
      parse: (x) => x.json ?? {},
    });
    return track(parseChatUpdate(json, roomId, lastId, users), json.serverTime);
  };

  /**
   * Join or leave a room. Not retried blindly (leaving posts a public line): after an uncertain failure the
   * poll's `joinedRooms` says whether it happened.
   */
  const membership = async (kind: 'join' | 'leave', id: number, fields: Record<string, string>, o?: WriteOptions) => {
    await db.request({
      operation: `chat.${kind}`,
      action: `${kind} chat room ${id}`,
      path: `/chat/room/${int(id, 'chat room')}/${kind}`,
      method: 'POST',
      fields,
      verifyOption: o?.verify,
      ...call(o),
      parse: () => undefined,
      verify: async ({ signal }) => {
        const rooms = (await since(seen, { signal, timeout: 20_000 }).catch(() => undefined))?.joinedRooms;
        if (!rooms) return { result: 'unknown' };
        return rooms.includes(id) === (kind === 'join') ? { result: 'landed', value: undefined } : { result: 'not-landed' };
      },
    });
    if (joined) joined = kind === 'join' ? [...new Set([...joined, id])] : joined.filter((r) => r !== id);
  };

  return {
    /**
     * The room with its latest messages. Guests get `AUTH_REQUIRED`: the chat is for members. Call it first: the
     * other methods use the room id and user list it loads.
     *
     * @example
     * ```ts
     * const ctl = new AbortController();
     * const room = await db.chat.room({ signal: ctl.signal });
     * let lastId = room.lastId;
     * show(room.messages);
     *
     * while (!ctl.signal.aborted) {
     *   try {
     *     const u = await db.chat.since(lastId, { priority: 'low', signal: ctl.signal });
     *     lastId = u.lastId;
     *     append(u.messages);
     *     for (const e of u.edited) replaceBody(e.id, e.html);
     *     for (const id of u.deleted) remove(id);
     *     if (u.users) setUsers(u.users);
     *     await sleep(u.active ? 5_000 : 30_000);
     *   } catch (e) {
     *     if (isScubaTalkError(e, 'ABORTED')) break;
     *     await sleep(30_000); // retryable failures were already retried
     *   }
     * }
     * // when the chat screen closes: ctl.abort();
     * ```
     */
    async room(o?: CallOptions): Promise<ChatRoom> {
      const r = await db.request({ operation: 'chat.room', action: 'load the chat', path: '/chat/', ...call(o) });
      const room = parseChatRoom(r.text);
      roomId = room.id;
      users = room.users;
      usersAt = Number(r.text.match(/\bserverTime:\s*(\d+)/)?.[1]) || 0;
      if (room.joined) joined = [...new Set([...(joined ?? []), room.id])];
      return track(room);
    },

    /**
     * Join a room (default: the current one). No request when you are known to be in it already. No "has joined"
     * line has been seen in the room, unlike `leave`, which posts one.
     * Verified: after an uncertain failure the poll's `joinedRooms` is checked before resending.
     */
    async join(id = roomId, opts: WriteOptions & { password?: string } = {}) {
      if (joined?.includes(id)) return;
      await membership('join', id, { password: opts.password ?? '' }, opts);
    },

    /**
     * Leave a room (default: the current one). **Public:** the site posts "<name> has left the room." in it.
     * Not a way to go "offline" when the chat screen closes: use it only when the member asks to leave.
     * Verified like `join`.
     */
    async leave(id = roomId, o?: WriteOptions) {
      await membership('leave', id, {}, o);
    },

    /**
     * Set your chat status line (shown under your name in the user list; up to 80 characters). Empty clears it.
     * Safe to repeat, so it's retried like a read.
     */
    async setStatus(status: string, o?: WriteOptions) {
      await db.request({
        operation: 'chat.setStatus',
        action: 'update the chat status',
        path: '/chat/update-status',
        method: 'POST',
        idempotent: true,
        fields: { status },
        ...call(o),
      });
    },

    /**
     * Messages newer than `lastId`, plus edits and removals. The poll: the site's own page calls it every
     * 5 to 60 seconds. Call it only while the chat is on screen, and slow down while nothing happens. Pass the
     * previous update's `lastId`. Safe to repeat, so it's retried like a read. See `room()` for a poll loop.
     */
    since,

    /**
     * Post a public message (HTML, e.g. from `markdownToHtml`). Returns the reply's update: your message and
     * anything else new since `lastId` (default: the latest seen). Slash commands (/join, /whisper…) and empty
     * messages are refused with `VALIDATION` before anything is sent.
     *
     * Not idempotent, but verified: after an uncertain failure the room is polled. Your message there: success.
     * Nothing of yours since `lastId`: sent once more. Otherwise it throws with `outcome: 'unknown'`.
     */
    async send(html: string, opts: WriteOptions & { lastId?: number } = {}): Promise<ChatUpdate> {
      const text = plain(html);
      if (!text && !/<img\b/i.test(html))
        throw new ScubaTalkError({ code: 'VALIDATION', operation: 'chat.send', message: "Couldn't send the message: it's empty." });
      if (text.startsWith('/'))
        throw new ScubaTalkError({
          code: 'VALIDATION',
          operation: 'chat.send',
          message: "Couldn't send the message: chat commands (starting with /) aren't supported.",
        });
      const after = opts.lastId ?? seen;
      return db.request({
        operation: 'chat.send',
        action: 'send the chat message',
        path: '/chat/submit',
        method: 'POST',
        fields: { channel: 'room', room_id: roomId, [`last_id[${roomId}]`]: after, message_html: normalizeMessageHtml(html) },
        verifyOption: opts.verify,
        ...call(opts),
        parse: (r) => track(parseChatUpdate(r.json ?? {}, roomId, after, users), r.json?.serverTime),
        verify: async ({ signal }): Promise<VerifyResult<ChatUpdate>> => {
          const me = db.user?.id;
          const u = me ? await since(after, { signal, timeout: 20_000 }).catch(() => undefined) : undefined;
          if (!u) return { result: 'unknown' };
          const mine = u.messages.filter((m) => m.user?.id === me);
          // The site rewrites bodies (smilies, links), so only "nothing of yours since" is safe to resend.
          if (!mine.length) return { result: 'not-landed' };
          return mine.some((m) => plain(m.html) === text) ? { result: 'landed', value: u } : { result: 'unknown' };
        },
      });
    },

    /**
     * Like or unlike (the site toggles). Returns the message as it now reads, or undefined if the reply had none.
     * No check: an uncertain failure throws with `outcome: 'unknown'`; reload before trying again.
     */
    async like(id: number, o?: WriteOptions): Promise<ChatMessage | undefined> {
      const r = await db.request({
        operation: 'chat.like',
        action: `like chat message ${id}`,
        path: `/chat/message/${int(id, 'chat message')}/like`,
        method: 'POST',
        ...call(o),
        parse: (x) => x.json ?? {},
      });
      return parseChatMessages(r.html?.content ?? '')[0];
    },

    /**
     * Report a message to the moderators, with `reason` as the report text. No check: an uncertain failure throws
     * with `outcome: 'unknown'`.
     */
    async report(id: number, reason: string, o?: WriteOptions) {
      await db.request({
        operation: 'chat.report',
        action: `report chat message ${id}`,
        path: `/chat/message/${int(id, 'chat message')}/report`,
        method: 'POST',
        fields: { message: reason },
        ...call(o),
      });
    },

    /** Up to a page of messages older than `beforeId`, oldest first (the page's "load more"). */
    async older(
      beforeId: number,
      o?: CallOptions,
    ): Promise<{
      /** Messages before `beforeId`, oldest first. */
      messages: ChatMessage[];
      /** There are older messages still: call again with the first id. */
      hasMore: boolean;
    }> {
      const r = await db.request({
        operation: 'chat.older',
        action: 'load older chat messages',
        path: `/chat/room/${int(roomId, 'chat room')}/load-more-messages`,
        method: 'POST',
        idempotent: true,
        fields: { message_id: int(beforeId, 'chat message') },
        ...call(o),
        parse: (x) => x.json ?? {},
      });
      return { messages: parseChatMessages(String(r.messages ?? '')), hasMore: r.hasMore === true || r.hasMore === 'true' };
    },
  };
}
