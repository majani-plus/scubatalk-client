// 0.3 coverage: account settings, media gallery, resources, push, and extra methods on the core namespaces.
// Built only on public primitives (request, ajax, page), like any extension.
import type { CallOptions, ScubaTalk, WriteOptions } from './client.ts';
import { safeUrl } from './content.ts';
import { ScubaTalkError } from './errors.ts';
import { type FormChanges, type FormModel, formBody, parseForm } from './forms.ts';
import { absUrl, dom, parseNode, parsePollResults, parseReplyForm, parseThreadList, routeId } from './parse.ts';
import {
  parseActivity,
  parseBookmarkForm,
  parseBookmarkLabels,
  parseBookmarks,
  parseMediaItem,
  parseMediaList,
  parseMemberFind,
  parseMemberList,
  parseReactionCounts,
  parseReactionList,
  parseResource,
  parseResourceList,
  parseResourceUpdates,
} from './parse-site.ts';
import {
  asFile,
  call,
  formError,
  type Id,
  int,
  type MessageInput,
  normalizeMessageHtml,
  paged,
  plain,
  queryPaged,
  route,
} from './resources.ts';
import type {
  ActivityItem,
  Bookmark,
  MediaItem,
  MediaSummary,
  MemberListItem,
  Paged,
  PollResult,
  ReactionCount,
  ReactionEntry,
  ReactionType,
  ReplyForm,
  Resource,
  ResourceSummary,
  ResourceUpdate,
  ThreadSummary,
  UserRef,
} from './types.ts';

const sitePath = (db: ScubaTalk, action: string) => action.replace(new URL(db.baseUrl).pathname, '') || '/';
const bool = (v: string | string[] | undefined) => (Array.isArray(v) ? v.length > 0 : !!v && v !== '0');
const inner = (name: string) => name.match(/\[([^\]]+)\]/)?.[1] ?? name;

/**
 * The avatar reply's `avatars` map: by size (`o`, `h`, `l`, `m`, `s`), the avatar as the site renders it
 * (`<a …><img src="…" srcset="… 2x"></a>`), not a URL. Keeps each size's image URL (its `src`, else the
 * largest `srcset` entry); a default letter avatar has no image and is left out.
 */
function avatarUrls(avatars: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!avatars || typeof avatars !== 'object') return out;
  for (const [size, snippet] of Object.entries(avatars)) {
    const img = dom(String(snippet)).querySelector('img');
    const srcset = (img?.getAttribute('srcset') ?? '')
      .split(',')
      .map((c) => c.trim().split(/\s+/))
      .filter(([u]) => u)
      .sort((a, b) => Number.parseFloat(b[1] ?? '1') - Number.parseFloat(a[1] ?? '1'));
    const url = safeUrl(img?.getAttribute('src') || srcset[0]?.[0]);
    if (url) out[size] = url;
  }
  return out;
}

// ---------------------------------------------------------------- generic forms

export function createForms(db: ScubaTalk) {
  const load = async (
    path: string,
    opts: CallOptions & { action?: string; operation?: string; what?: string } = {},
  ): Promise<FormModel> => {
    const r = await db.request({
      operation: opts.operation ?? 'forms.load',
      action: `load ${opts.what ?? 'the form'}`,
      path,
      ...call(opts),
    });
    const model = parseForm(r.text, opts.action);
    if (!model)
      throw new ScubaTalkError({
        code: 'UNEXPECTED_RESPONSE',
        operation: opts.operation ?? 'forms.load',
        message: `Couldn't load ${opts.what ?? 'the form'}: no form found on the page. The site may have changed; please report it.`,
      });
    return model;
  };

  /**
   * Read a form, change some fields, submit what a browser would, then reload and check the changes stuck.
   * Rich-text fields (`*_html`) keep their paragraph spacing. Returns the form as saved.
   */
  const save = async (
    path: string,
    changes: FormChanges,
    opts: WriteOptions & { action?: string; operation?: string; what?: string; files?: Record<string, Blob> } = {},
  ): Promise<FormModel> => {
    const operation = opts.operation ?? 'forms.save';
    const what = opts.what ?? 'the form';
    const model = await load(path, { ...opts, operation });
    const body: Record<string, string | string[] | Blob> = formBody(model, changes);
    for (const k of Object.keys(body))
      if (k.endsWith('_html') && typeof body[k] === 'string') body[k] = normalizeMessageHtml(body[k] as string);
    Object.assign(body, opts.files);
    await db.request({
      operation,
      action: `save ${what}`,
      path: sitePath(db, model.action),
      method: 'POST',
      idempotent: true,
      fields: body,
      ...call(opts),
    });
    const after = await load(path, { ...opts, operation });
    const wanted = formBody(model, changes);
    const got = formBody(after);
    // A checked box is sent as "1" but reads back as ["1"], so compare values as lists ('' counts as absent).
    const norm = (k: string, v: string | string[] | undefined) =>
      k.endsWith('_html') ? plain(String(v ?? '')) : JSON.stringify([v ?? []].flat().filter((x) => x !== ''));
    const unapplied = Object.keys(changes)
      .filter((k) => k in wanted || k in got)
      .filter((k) => norm(k, wanted[k]) !== norm(k, got[k]));
    if (unapplied.length) {
      throw new ScubaTalkError({
        code: 'UNEXPECTED_RESPONSE',
        operation,
        message: `Couldn't save ${what}: the site accepted the request but these fields didn't change: ${unapplied.join(', ')}.`,
        details: unapplied,
      });
    }
    return after;
  };

  return { load, save };
}

// ---------------------------------------------------------------- account

export interface ProfileSettings {
  location: string;
  website: string;
  /** "About you" rich text (HTML). */
  aboutHtml: string;
  /** Site-specific profile fields (dive history, certification level, number of dives…), with labels and options. */
  customFields: { id: string; label?: string; type: string; value: string | string[]; options?: { value: string; label: string }[] }[];
}

export interface PreferenceSettings {
  styleId: string;
  languageId: string;
  timezone: string;
  /** What the site offers for `styleId`, `languageId` and `timezone` (value and label, in the site's order). */
  choices: {
    styles: { value: string; label: string }[];
    languages: { value: string; label: string }[];
    timezones: { value: string; label: string }[];
  };
  /** Checkbox preferences by key, e.g. { email_on_conversation: true, content_show_signature: true, visible: true }. */
  options: Record<string, boolean>;
  /** Per alert type: show as alert, send as push. Keys like "post_quote", "post_reaction", "user_following". */
  alerts: Record<string, { alert: boolean; push: boolean }>;
}

export interface TwoStepMethod {
  /** "totp" (authenticator app), "email", "backup" (backup codes). */
  id: string;
  title: string;
  description: string;
  enabled: boolean;
}

export interface PrivacySettings {
  visible: boolean;
  activityVisible: boolean;
  /** Show the day and month of your birthday on your profile. */
  showDobDate: boolean;
  /** Show your birth year (your age); only applies with `showDobDate`. */
  showDobYear: boolean;
  allowViewProfile: string;
  allowReceiveNewsFeed: string;
  allowSendConversation: string;
  allowViewIdentities: string;
}

export function createAccount(db: ScubaTalk, forms: ReturnType<typeof createForms>) {
  const value = (m: FormModel, name: string) => m.fields.find((f) => f.name === name)?.value;
  const str = (m: FormModel, name: string) => {
    const v = value(m, name);
    return Array.isArray(v) ? (v[0] ?? '') : (v ?? '');
  };
  const choices = (m: FormModel, name: string) => m.fields.find((f) => f.name === name)?.options ?? [];
  const upload = async (
    path: string,
    operation: string,
    what: string,
    fields: Record<string, string | number | Blob | undefined>,
    o?: WriteOptions,
  ) =>
    db.request({ operation, action: `upload ${what}`, path, method: 'POST', idempotent: true, fields, ...call(o), parse: (x) => x.json! });

  const profile = {
    async get(o?: CallOptions): Promise<ProfileSettings> {
      const m = await forms.load('/account/account-details', {
        ...o,
        action: '/account-details',
        operation: 'account.profile.get',
        what: 'profile settings',
      });
      return {
        location: str(m, 'profile[location]'),
        website: str(m, 'profile[website]'),
        aboutHtml: str(m, 'about_html'),
        customFields: m.fields
          .filter((f) => f.name.startsWith('custom_fields['))
          .map((f) => ({ id: inner(f.name), label: f.label, type: f.type, value: f.value, ...(f.options && { options: f.options }) })),
      };
    },
    async update(
      patch: { location?: string; website?: string; aboutHtml?: string; customFields?: Record<string, string | string[]> },
      o?: WriteOptions,
    ) {
      const changes: FormChanges = {
        'profile[location]': patch.location,
        'profile[website]': patch.website,
        about_html: patch.aboutHtml,
      };
      for (const [k, v] of Object.entries(patch.customFields ?? {}))
        changes[Array.isArray(v) ? `custom_fields[${k}][]` : `custom_fields[${k}]`] = v;
      for (const k of Object.keys(changes)) if (changes[k] === undefined) delete changes[k];
      await forms.save('/account/account-details', changes, {
        ...o,
        action: '/account-details',
        operation: 'account.profile.update',
        what: 'profile settings',
      });
      return profile.get(o);
    },
  };

  const prefsPath = '/account/preferences';
  const preferences = {
    async get(o?: CallOptions): Promise<PreferenceSettings> {
      const m = await forms.load(prefsPath, { ...o, action: '/preferences', operation: 'account.preferences.get', what: 'preferences' });
      const options: Record<string, boolean> = {};
      const alerts: PreferenceSettings['alerts'] = {};
      for (const f of m.fields) {
        if (f.type !== 'checkbox') continue;
        const key = inner(f.name);
        if (f.name.startsWith('alert[') || f.name.startsWith('push[')) {
          alerts[key] ??= { alert: false, push: false };
          alerts[key][f.name.startsWith('alert[') ? 'alert' : 'push'] = bool(f.value);
        } else if (!f.name.startsWith('custom_fields[')) options[key] = bool(f.value);
      }
      return {
        styleId: str(m, 'user[style_id]'),
        languageId: str(m, 'user[language_id]'),
        timezone: str(m, 'user[timezone]'),
        choices: {
          styles: choices(m, 'user[style_id]'),
          languages: choices(m, 'user[language_id]'),
          timezones: choices(m, 'user[timezone]'),
        },
        options,
        alerts,
      };
    },
    async update(
      patch: {
        styleId?: string;
        languageId?: string;
        timezone?: string;
        options?: Record<string, boolean>;
        alerts?: Record<string, { alert?: boolean; push?: boolean }>;
      },
      o?: WriteOptions,
    ) {
      const m = await forms.load(prefsPath, { ...o, action: '/preferences', operation: 'account.preferences.update', what: 'preferences' });
      const changes: FormChanges = {};
      if (patch.styleId !== undefined) changes['user[style_id]'] = patch.styleId;
      if (patch.languageId !== undefined) changes['user[language_id]'] = patch.languageId;
      if (patch.timezone !== undefined) changes['user[timezone]'] = patch.timezone;
      for (const [k, v] of Object.entries(patch.options ?? {})) {
        const name = [`option[${k}]`, `user[${k}]`, k].find((n) => m.fields.some((f) => f.name === n));
        if (!name)
          throw new ScubaTalkError({
            code: 'VALIDATION',
            operation: 'account.preferences.update',
            message: `Couldn't save preferences: unknown option "${k}".`,
          });
        changes[name] = v;
      }
      for (const [type, v] of Object.entries(patch.alerts ?? {})) {
        if (v.alert !== undefined) changes[`alert[${type}]`] = v.alert;
        if (v.push !== undefined) changes[`push[${type}]`] = v.push;
      }
      await forms.save(prefsPath, changes, { ...o, action: '/preferences', operation: 'account.preferences.update', what: 'preferences' });
      return preferences.get(o);
    },
  };

  const privacyNames: Record<keyof PrivacySettings, string> = {
    visible: 'user[visible]',
    activityVisible: 'user[activity_visible]',
    showDobDate: 'option[show_dob_date]',
    showDobYear: 'option[show_dob_year]',
    allowViewProfile: 'privacy[allow_view_profile]',
    allowReceiveNewsFeed: 'privacy[allow_receive_news_feed]',
    allowSendConversation: 'privacy[allow_send_personal_conversation]',
    allowViewIdentities: 'privacy[allow_view_identities]',
  };
  const privacy = {
    async get(o?: CallOptions): Promise<PrivacySettings> {
      const m = await forms.load('/account/privacy', {
        ...o,
        action: '/privacy',
        operation: 'account.privacy.get',
        what: 'privacy settings',
      });
      return {
        visible: bool(value(m, privacyNames.visible)),
        activityVisible: bool(value(m, privacyNames.activityVisible)),
        showDobDate: bool(value(m, privacyNames.showDobDate)),
        showDobYear: bool(value(m, privacyNames.showDobYear)),
        allowViewProfile: str(m, privacyNames.allowViewProfile),
        allowReceiveNewsFeed: str(m, privacyNames.allowReceiveNewsFeed),
        allowSendConversation: str(m, privacyNames.allowSendConversation),
        allowViewIdentities: str(m, privacyNames.allowViewIdentities),
      };
    },
    async update(patch: Partial<PrivacySettings>, o?: WriteOptions) {
      const changes: FormChanges = {};
      for (const [k, v] of Object.entries(patch)) changes[privacyNames[k as keyof PrivacySettings]] = v as string | boolean;
      await forms.save('/account/privacy', changes, {
        ...o,
        action: '/privacy',
        operation: 'account.privacy.update',
        what: 'privacy settings',
      });
      return privacy.get(o);
    },
  };

  // ---- two-step verification (needs a recent password confirmation, like the site)
  const needsConfirm = (html: string) => /action="[^"]*\/login\/password-confirm"/.test(html);
  const confirmPassword = async (password: string, o?: CallOptions) => {
    await db.request({
      operation: 'account.confirmPassword',
      action: 'confirm the password',
      path: '/login/password-confirm',
      method: 'POST',
      idempotent: true,
      fields: { password },
      ...call(o),
    });
  };
  const twoStepPage = async (password?: string, o?: CallOptions) => {
    let html = (await db.request({ operation: 'account.twoStep', action: 'open two-step settings', path: '/account/two-step', ...call(o) }))
      .text;
    if (needsConfirm(html)) {
      if (!password)
        throw new ScubaTalkError({
          code: 'AUTH_REQUIRED',
          operation: 'account.twoStep',
          message: "Couldn't open two-step settings: the site wants your password confirmed first. Pass the password.",
        });
      await confirmPassword(password, o);
      html = (await db.request({ operation: 'account.twoStep', action: 'open two-step settings', path: '/account/two-step', ...call(o) }))
        .text;
    }
    return html;
  };
  const twoStepForm = async (
    path: string,
    operation: string,
    what: string,
    fields: Record<string, string | number> = {},
    o?: CallOptions,
  ) => db.request({ operation, action: what, path, method: 'POST', idempotent: true, fields, ...call(o), parse: (x) => x.json! });
  const pendingStep: Record<string, string> = {};

  const twoStep = {
    /** Re-enter the password; the site asks for this before security settings. */
    confirmPassword,
    /** Methods offered and which are on: "totp" (authenticator app), "email", "backup" (backup codes). */
    async status(password?: string, o?: CallOptions): Promise<TwoStepMethod[]> {
      const root = dom(await twoStepPage(password, o));
      return root
        .querySelectorAll('.block-row')
        .map((row) => {
          const actions = row
            .querySelectorAll('form[action], a[href]')
            .map((e) => e.getAttribute('action') ?? e.getAttribute('href') ?? '');
          const m = actions.map((a) => a.match(/\/two-step\/([a-z_]+)\/(enable|disable|manage)/)).find(Boolean);
          return {
            id: m?.[1] ?? '',
            title: row.querySelector('.contentRow-title')?.text.replace(/\s+/g, ' ').trim() ?? '',
            description: row.querySelector('.contentRow-minor')?.text.replace(/\s+/g, ' ').trim() ?? '',
            enabled: actions.some((a) => /\/(disable|manage)$/.test(a)),
          };
        })
        .filter((p) => p.id);
    },
    /** Start authenticator-app setup. Show `secret` (and `otpauthUrl` as a QR code) to the user, then call `enableTotp(code)`. */
    async setupTotp(password?: string, o?: CallOptions): Promise<{ secret: string; otpauthUrl: string }> {
      await twoStepPage(password, o);
      const r = await twoStepForm('/account/two-step/totp/enable', 'account.twoStep.setupTotp', 'start authenticator setup', {}, o);
      const root = dom(r.html?.content ?? '');
      const secret = root.text.match(/\b[A-Z2-7]{16,64}\b/)?.[0];
      if (!secret)
        throw new ScubaTalkError({
          code: 'UNEXPECTED_RESPONSE',
          operation: 'account.twoStep.setupTotp',
          message: "Couldn't start authenticator setup: no secret in the reply. The site may have changed; please report it.",
        });
      pendingStep.totp = root.querySelector('input[name="step"]')?.getAttribute('value') ?? 'confirm';
      const label = encodeURIComponent(`ScubaBoard:${db.user?.name ?? 'account'}`);
      return { secret, otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=ScubaBoard` };
    },
    /** Finish authenticator setup with a code from the app. Returns backup codes if the site issued them. */
    async enableTotp(code: string, o?: WriteOptions): Promise<{ backupCodes: string[] }> {
      const r = await twoStepForm(
        '/account/two-step/totp/enable',
        'account.twoStep.enableTotp',
        'enable authenticator two-step',
        { code, step: pendingStep.totp ?? 'confirm' },
        o,
      );
      if (!r.redirect && /name="code"/.test(r.html?.content ?? '')) {
        throw db._siteError(
          'account.twoStep.enableTotp',
          'enable authenticator two-step',
          formError(r) ?? 'the code was not accepted',
          'TWO_STEP_FAILED',
        );
      }
      delete pendingStep.totp;
      return { backupCodes: await twoStep.backupCodes(undefined, o).catch(() => []) };
    },
    /** Start email two-step: the site emails a code; finish with `enableEmail(code)`. */
    async setupEmail(password?: string, o?: CallOptions) {
      await twoStepPage(password, o);
      const r = await twoStepForm('/account/two-step/email/enable', 'account.twoStep.setupEmail', 'start email two-step setup', {}, o);
      pendingStep.email =
        dom(r.html?.content ?? '')
          .querySelector('input[name="step"]')
          ?.getAttribute('value') ?? 'confirm';
    },
    async enableEmail(code: string, o?: WriteOptions): Promise<{ backupCodes: string[] }> {
      const r = await twoStepForm(
        '/account/two-step/email/enable',
        'account.twoStep.enableEmail',
        'enable email two-step',
        { code, step: pendingStep.email ?? 'confirm' },
        o,
      );
      if (!r.redirect && /name="code"/.test(r.html?.content ?? '')) {
        throw db._siteError(
          'account.twoStep.enableEmail',
          'enable email two-step',
          formError(r) ?? 'the code was not accepted',
          'TWO_STEP_FAILED',
        );
      }
      delete pendingStep.email;
      return { backupCodes: await twoStep.backupCodes(undefined, o).catch(() => []) };
    },
    /** Turn a method off. */
    async disable(method: string, password?: string, o?: WriteOptions) {
      await twoStepPage(password, o);
      await twoStepForm(
        `/account/two-step/${encodeURIComponent(method)}/disable`,
        'account.twoStep.disable',
        `disable ${method} two-step`,
        { confirm: 1 },
        o,
      );
    },
    /** Backup codes, when that method is on. */
    async backupCodes(password?: string, o?: CallOptions): Promise<string[]> {
      await twoStepPage(password, o);
      const r = await db.request({
        operation: 'account.twoStep.backupCodes',
        action: 'load backup codes',
        path: '/account/two-step/backup/manage',
        ...call(o),
      });
      const box = dom(r.text).querySelector('.p-body-pageContent');
      const codeRe = /^\d{3,5}[ -]?\d{3,5}$/;
      const items = (box?.querySelectorAll('li, code, td, .backupCode') ?? []).map((e) => e.text.trim()).filter((t) => codeRe.test(t));
      return [...new Set(items.length ? items : (box?.text.match(/\b\d{3,5}[ -]?\d{3,5}\b/g) ?? []))];
    },
  };

  const account = {
    twoStep,
    profile,
    preferences,
    privacy,
    signature: {
      async get(o?: CallOptions): Promise<string> {
        const m = await forms.load('/account/signature', {
          ...o,
          action: '/signature',
          operation: 'account.signature.get',
          what: 'the signature',
        });
        return normalizeMessageHtml(str(m, 'signature_html'));
      },
      async set(html: string, o?: WriteOptions) {
        await forms.save(
          '/account/signature',
          { signature_html: html },
          { ...o, action: '/signature', operation: 'account.signature.set', what: 'the signature' },
        );
      },
    },
    /** Replace the avatar. Crop offsets default to 0,0. */
    async uploadAvatar(file: Blob, filename: string, opts: WriteOptions & { cropX?: number; cropY?: number } = {}) {
      // This endpoint replies without `status`: { userId, avatars: { o, h, l, m, s }, cropX, cropY }
      const r = await upload(
        '/account/avatar',
        'account.uploadAvatar',
        'the avatar',
        { use_custom: 1, avatar_crop_x: opts.cropX ?? 0, avatar_crop_y: opts.cropY ?? 0, upload: asFile(file, filename) },
        opts,
      );
      return {
        urls: avatarUrls(r.avatars),
        cropX: r.cropX as number,
        cropY: r.cropY as number,
      };
    },
    /** Replace the profile banner. `positionY` is the vertical focus in percent. */
    async uploadBanner(file: Blob, filename: string, opts: WriteOptions & { positionY?: number } = {}) {
      await upload(
        '/account/banner',
        'account.uploadBanner',
        'the banner',
        { banner_position_y: opts.positionY ?? 50, upload: asFile(file, filename) },
        opts,
      );
    },
    /**
     * The current avatar and its crop, from /account/avatar: the uncropped original (`originalUrl`, absent for the
     * default letter avatar), the crop offsets in pixels of the `size`-px cropper (96), as `setAvatarCrop` takes them.
     */
    async avatar(o?: CallOptions): Promise<{ custom: boolean; originalUrl?: string; cropX: number; cropY: number; size: number }> {
      const r = await db.request({ operation: 'account.avatar', action: 'load the avatar settings', path: '/account/avatar', ...call(o) });
      return parseAvatarForm(r.text);
    },
    /**
     * Re-crop your current custom avatar without uploading: the site's crop offsets (`avatar_crop_x/y`, what its
     * drag-to-crop sends). Returns the new avatar URLs.
     */
    async setAvatarCrop(cropX: number, cropY: number, o?: WriteOptions) {
      const r = await db.request({
        operation: 'account.setAvatarCrop',
        action: 'crop the avatar',
        path: '/account/avatar',
        method: 'POST',
        idempotent: true,
        fields: { use_custom: 1, avatar_crop_x: cropX, avatar_crop_y: cropY },
        ...call(o),
        parse: (x) => x.json!,
      });
      return {
        urls: avatarUrls(r.avatars),
        cropX: r.cropX as number,
        cropY: r.cropY as number,
      };
    },
    /** Move the focal point of your current banner: `positionY` in percent (0 top, 100 bottom). */
    async setBannerPosition(positionY: number, o?: WriteOptions) {
      await db.request({
        operation: 'account.setBannerPosition',
        action: 'position the banner',
        path: '/account/banner',
        method: 'POST',
        idempotent: true,
        fields: { banner_position_y: positionY },
        ...call(o),
      });
    },
    /** Remove the profile banner. */
    async removeBanner(o?: WriteOptions) {
      await upload('/account/banner', 'account.removeBanner', 'the banner', { delete_banner: 1 }, o);
    },
    async changePassword(current: string, next: string, o?: WriteOptions) {
      await db.request({
        operation: 'account.changePassword',
        action: 'change the password',
        path: '/account/security',
        method: 'POST',
        idempotent: true,
        fields: { old_password: current, password: next, password_confirm: next },
        ...call(o),
      });
    },
    /**
     * Change the account email. ScubaBoard then puts the account into "awaiting confirmation" and emails a link
     * to the new address; check `confirmationStatus()` and offer `resendConfirmation()`.
     * Note: logging in by email uses the new address straight away; usernames keep working.
     */
    async changeEmail(email: string, password: string, o?: WriteOptions): Promise<{ confirmationRequired: boolean }> {
      await db.request({
        operation: 'account.changeEmail',
        action: 'change the email address',
        path: '/account/email',
        method: 'POST',
        idempotent: true,
        fields: { email, password },
        ...call(o),
      });
      return { confirmationRequired: (await account.confirmationStatus(o)).pending };
    },
    /** Whether the account is waiting for an email confirmation (after sign-up or an email change). */
    async confirmationStatus(o?: CallOptions): Promise<{ pending: boolean; sentTo?: string }> {
      const r = await db.request({
        operation: 'account.confirmationStatus',
        action: 'check the account status',
        path: '/account/account-details',
        ...call(o),
      });
      const notice = dom(r.text)
        .querySelectorAll('.notice')
        .map((n) => n.text.replace(/\s+/g, ' ').trim())
        .find((t) => /awaiting (?:email )?confirmation/i.test(t));
      const sentTo = notice?.match(/sent to ([^\s]+@[^\s]+?)\.?(?:\s|$)/)?.[1];
      return { pending: !!notice, ...(sentTo && { sentTo }) };
    },
    /** Send the confirmation email again. */
    async resendConfirmation(o?: WriteOptions) {
      await db.request({
        operation: 'account.resendConfirmation',
        action: 'resend the confirmation email',
        path: '/account-confirmation/resend',
        method: 'POST',
        idempotent: true,
        ...call(o),
      });
    },
    async following(o?: CallOptions): Promise<Paged<MemberListItem>> {
      return parseMemberList(
        (await db.request({ operation: 'account.following', action: 'load followed members', path: '/account/following', ...call(o) }))
          .text,
      );
    },
    /** Members you ignore. `page` for long lists (one page when the site doesn't paginate them). */
    async ignored(o: CallOptions & { page?: number } = {}): Promise<Paged<MemberListItem>> {
      return parseMemberList(
        (
          await db.request({
            operation: 'account.ignored',
            action: 'load ignored members',
            path: queryPaged('/account/ignored', o.page),
            ...call(o),
          })
        ).text,
      );
    },
    async bookmarks(opts: CallOptions & { page?: number; label?: string } = {}): Promise<Paged<Bookmark>> {
      const path = queryPaged(`/account/bookmarks${opts.label ? `?label=${encodeURIComponent(opts.label)}` : ''}`, opts.page);
      return parseBookmarks((await db.request({ operation: 'account.bookmarks', action: 'load bookmarks', path, ...call(opts) })).text);
    },
    /** Your bookmark labels (for `bookmarks({ label })` and `posts.bookmark({ labels })`). Unused labels disappear. */
    async bookmarkLabels(o?: CallOptions): Promise<string[]> {
      return parseBookmarkLabels(
        (await db.request({ operation: 'account.bookmarkLabels', action: 'load bookmark labels', path: '/account/bookmarks', ...call(o) }))
          .text,
      );
    },
  };
  return account;
}

// ---------------------------------------------------------------- media gallery

export function createMedia(db: ScubaTalk, forms: ReturnType<typeof createForms>) {
  const list = async (path: string, operation: string, what: string, o?: CallOptions & { page?: number }) =>
    parseMediaList((await db.request({ operation, action: `load ${what}`, path: paged(path, o?.page), ...call(o) })).text);

  return {
    /** Latest media across the gallery. */
    list: (o?: CallOptions & { page?: number }): Promise<Paged<MediaSummary>> => list('/media/', 'media.list', 'the media gallery', o),
    category: (id: Id, o?: CallOptions & { page?: number }) =>
      list(route(db, 'media/categories', id), 'media.category', `media category ${id}`, o),
    albums: (o?: CallOptions & { page?: number }) => list('/media/albums/', 'media.albums', 'albums', o),
    album: (id: Id, o?: CallOptions & { page?: number }) => list(route(db, 'media/albums', id), 'media.album', `album ${id}`, o),
    byMember: (userId: number, o?: CallOptions & { page?: number }) =>
      list(`/media/users/${int(userId, 'member')}/`, 'media.byMember', `media by member ${userId}`, o),
    async get(id: Id, o?: CallOptions): Promise<MediaItem> {
      const m = parseMediaItem(
        (await db.request({ operation: 'media.get', action: `load media ${id}`, path: route(db, 'media', id), ...call(o) })).text,
      );
      db._check('media.get', 'mediaItem', [
        [m.id > 0, 'id', 'no canonical media URL'],
        [!!m.title, 'title', 'no h1.p-title-value'],
      ]);
      return m;
    },
    async comment(id: Id, message: MessageInput, o?: WriteOptions) {
      await db.request({
        operation: 'media.comment',
        action: `comment on media ${id}`,
        path: route(db, 'media/media-comments', id, 'add-comment'),
        method: 'POST',
        fields: { message_html: normalizeMessageHtml(message) },
        verifyOption: o?.verify,
        ...call(o),
        verify: async ({ startedAt, signal }) => {
          const me = db.user?.id;
          if (!me) return { result: 'unknown' };
          const item = parseMediaItem(
            (await db.request({ operation: 'verify.lookup', path: route(db, 'media', id), signal, timeout: 20_000 })).text,
          );
          const want = plain(message).slice(0, 200);
          return item.comments.some((c) => c.author.id === me && c.date >= startedAt / 1000 - 300 && plain(c.html).includes(want))
            ? { result: 'landed', value: {} as never }
            : { result: 'not-landed' };
        },
      });
    },
    /** Change the title or description of your media item. */
    async edit(id: Id, patch: { title?: string; description?: string }, o?: WriteOptions) {
      const changes: FormChanges = {};
      if (patch.title !== undefined) changes.title = patch.title;
      if (patch.description !== undefined) changes.description = patch.description;
      await forms.save(route(db, 'media', id, 'edit'), changes, { ...o, action: '/edit', operation: 'media.edit', what: `media ${id}` });
    },
    /** Delete your media item (soft delete, like the site's own button). */
    async delete(id: Id, reason = '', o?: WriteOptions) {
      await db.request({
        operation: 'media.delete',
        action: `delete media ${id}`,
        path: route(db, 'media', id, 'delete'),
        method: 'POST',
        idempotent: true,
        fields: { reason, hard_delete: 0 },
        ...call(o),
      });
    },
    /** Toggle a reaction on a media item (1 = Like). */
    async react(id: Id, reactionId = 1, o?: WriteOptions): Promise<{ reactionId: number | null }> {
      const r = await db.request({
        operation: 'media.react',
        action: `react to media ${id}`,
        path: `${route(db, 'media', id)}react?reaction_id=${int(reactionId, 'reaction')}`,
        method: 'POST',
        ...call(o),
        parse: (x) => x.json!,
      });
      return { reactionId: (r.reactionId as number | undefined) ?? null };
    },
    /**
     * Upload a file to a category (e.g. member galleries) or one of your albums.
     * Returns the new media item's id and URL.
     */
    async upload(
      target: { categoryId: number } | { albumId: number },
      file: Blob,
      filename: string,
      opts: WriteOptions & { title?: string; description?: string } = {},
    ): Promise<{ mediaId: number; url: string }> {
      const addPath =
        'categoryId' in target
          ? `/media/categories/${int(target.categoryId, 'category')}/add`
          : `/media/albums/${int(target.albumId, 'album')}/add`;
      const form = parseForm(
        (await db.request({ operation: 'media.upload', action: 'open the media upload form', path: addPath, ...call(opts) })).text,
        '/save-media',
      );
      const combined = form?.fields.find((f) => f.name === 'attachment_hash_combined')?.value as string | undefined;
      if (!form || !combined)
        throw new ScubaTalkError({
          code: 'FORBIDDEN',
          operation: 'media.upload',
          message: "Couldn't upload media: you can't add media here.",
        });
      const { type, context, hash } = JSON.parse(combined) as { type: string; context: Record<string, number>; hash: string };
      const qs = new URLSearchParams({ type, hash });
      for (const [k, v] of Object.entries(context)) qs.set(`context[${k}]`, String(v));
      const up = await db.request({
        operation: 'media.upload',
        action: `upload ${filename}`,
        path: `/attachments/upload?${qs}`,
        method: 'POST',
        fields: { upload: asFile(file, filename) },
        ...call(opts),
        parse: (x) => x.json!,
      });
      const a = up.attachment as { attachment_id: number; temp_media_id: number; media_hash: string; media_type: string } | undefined;
      if (!a)
        throw new ScubaTalkError({
          code: 'UNEXPECTED_RESPONSE',
          operation: 'media.upload',
          message: `Couldn't upload ${filename}: the reply had no attachment.`,
        });
      const t = a.temp_media_id;
      const fields: Record<string, string | number> = {
        ...formBody(form),
        attachment_hash: hash,
        attachment_hash_combined: combined,
      } as Record<string, string>;
      Object.assign(fields, {
        [`media[${t}][temp_media_id]`]: t,
        [`media[${t}][attachment_id]`]: a.attachment_id,
        [`media[${t}][media_hash]`]: a.media_hash,
        [`media[${t}][media_type]`]: a.media_type,
        [`media[${t}][title]`]: opts.title ?? filename,
        [`media[${t}][description]`]: opts.description ?? '',
      });
      const r = await db.request({
        operation: 'media.upload',
        action: `save ${filename} to the gallery`,
        path: '/media/save-media',
        method: 'POST',
        fields,
        ...call(opts),
        parse: (x) => x.json!,
      });
      const url = absUrl(r.redirect);
      return { mediaId: routeId(url), url };
    },
  };
}

// ---------------------------------------------------------------- resources

export function createResourceLibrary(db: ScubaTalk, forms: ReturnType<typeof createForms>) {
  const list = async (path: string, operation: string, what: string, o?: CallOptions & { page?: number }) =>
    parseResourceList((await db.request({ operation, action: `load ${what}`, path: paged(path, o?.page), ...call(o) })).text);
  const fieldMap = {
    title: 'title',
    tagLine: 'tag_line',
    descriptionHtml: 'description_html',
    externalUrl: 'external_url',
    downloadUrl: 'external_download_url',
    supportUrl: 'alt_support_url',
  } as const;

  return {
    list: (o?: CallOptions & { page?: number }): Promise<Paged<ResourceSummary>> => list('/resources/', 'resources.list', 'resources', o),
    category: (id: Id, o?: CallOptions & { page?: number }) =>
      list(route(db, 'resources/categories', id), 'resources.category', `resource category ${id}`, o),
    byAuthor: (userId: number, o?: CallOptions & { page?: number }) =>
      list(`/resources/authors/${int(userId, 'member')}/`, 'resources.byAuthor', `resources by member ${userId}`, o),
    /** Resource overview. Resource pages need a login on ScubaBoard. */
    async get(id: Id, o?: CallOptions): Promise<Resource> {
      const r = parseResource(
        (await db.request({ operation: 'resources.get', action: `load resource ${id}`, path: route(db, 'resources', id), ...call(o) }))
          .text,
      );
      db._check('resources.get', 'resource', [
        [r.id > 0, 'id', 'no canonical resource URL'],
        [!!r.title, 'title', 'no h1.p-title-value'],
      ]);
      return r;
    },
    /** Edit your resource. Only the fields you pass change; the rest are re-sent as they are. */
    async edit(
      id: Id,
      patch: Partial<Record<keyof typeof fieldMap, string>>,
      opts: WriteOptions & { icon?: { file: Blob; filename: string } } = {},
    ) {
      const changes: FormChanges = {};
      for (const [k, v] of Object.entries(patch)) changes[fieldMap[k as keyof typeof fieldMap]] = v;
      if (opts.icon) changes.icon_action = 'custom';
      await forms.save(route(db, 'resources', id, 'edit'), changes, {
        ...opts,
        action: '/edit',
        operation: 'resources.edit',
        what: `resource ${id}`,
        ...(opts.icon && { files: { upload: asFile(opts.icon.file, opts.icon.filename) } }),
      });
    },
    /**
     * Render your resource description as it would look after `edit(id, patch)`, without saving.
     * Returns the description HTML (the site's preview, minus scripts).
     */
    async preview(id: Id, patch: Partial<Record<keyof typeof fieldMap, string>> = {}, o?: CallOptions): Promise<string> {
      const model = await forms.load(route(db, 'resources', id, 'edit'), {
        ...o,
        action: '/edit',
        operation: 'resources.preview',
        what: `resource ${id}`,
      });
      const changes: FormChanges = {};
      for (const [k, v] of Object.entries(patch)) changes[fieldMap[k as keyof typeof fieldMap]] = v;
      const body = formBody(model, changes);
      if (typeof body.description_html === 'string') body.description_html = normalizeMessageHtml(body.description_html);
      const r = await db.request({
        operation: 'resources.preview',
        action: `preview resource ${id}`,
        path: route(db, 'resources', id, 'preview'),
        method: 'POST',
        idempotent: true,
        fields: body,
        ...call(o),
        parse: (x) => x.json!,
      });
      return (dom(r.html?.content ?? '').querySelector('.bbWrapper')?.innerHTML ?? '').replace(/<script[\s\S]*?<\/script>/g, '').trim();
    },
    /**
     * Register a download with the site and get where it points. External resources return their website
     * (`external: true`, open it in a browser); hosted files return the file URL. The site only lets members
     * review a resource version they have downloaded.
     */
    async download(id: Id, o?: CallOptions): Promise<{ url: string; external: boolean }> {
      const r = await db.request({
        operation: 'resources.download',
        action: `download resource ${id}`,
        path: route(db, 'resources', id, 'download'),
        reportRedirects: true,
        skipBody: true,
        ...call(o),
      });
      const site = new URL(db.baseUrl);
      const u = new URL(r.url);
      const onSite =
        u.protocol === 'https:' &&
        (u.hostname === site.hostname ||
          u.hostname === `www.${site.hostname.replace(/^www\./, '')}` ||
          u.hostname === site.hostname.replace(/^www\./, ''));
      return { url: u.href, external: !onSite };
    },
    /** The resource's updates (announcements), newest first. */
    async updates(id: Id, o?: CallOptions & { page?: number }): Promise<Paged<ResourceUpdate>> {
      return parseResourceUpdates(
        (
          await db.request({
            operation: 'resources.updates',
            action: `load updates of resource ${id}`,
            path: queryPaged(route(db, 'resources', id, 'updates'), o?.page),
            ...call(o),
          })
        ).text,
      );
    },
    /**
     * The post-update form, for attachments: upload images for the update into `update`, and a new version's file
     * into `version` (when the resource hosts its files), with `attachments.upload`.
     */
    async updateForm(id: Id, o?: CallOptions): Promise<{ update: ReplyForm; version?: ReplyForm }> {
      const html = (
        await db.request({
          operation: 'resources.updateForm',
          action: `open the update form of resource ${id}`,
          path: route(db, 'resources', id, 'post-update'),
          ...call(o),
        })
      ).text;
      const val = (name: string) => dom(html).querySelector(`input[name="${name}"]`)?.getAttribute('value') ?? undefined;
      const combined = val('version_attachment_hash_combined');
      return {
        update: parseReplyForm(html),
        ...(combined && { version: { attachmentHash: val('version_attachment_hash'), attachmentHashCombined: combined, prefixes: [] } }),
      };
    },
    /**
     * Post an update (title + message) and/or release a new version (`version`, with a file uploaded via
     * `updateForm().version` or an external `downloadUrl`). Notifies everyone watching the resource.
     */
    async postUpdate(
      id: Id,
      update: {
        title?: string;
        message?: MessageInput;
        version?: string;
        attachmentHash?: string;
        versionAttachmentHash?: string;
        downloadUrl?: string;
      },
      o?: WriteOptions,
    ) {
      if (!update.title && !update.version)
        throw new ScubaTalkError({
          code: 'VALIDATION',
          operation: 'resources.postUpdate',
          message: "Couldn't post the update: give it a title, a new version, or both.",
        });
      await db.request({
        operation: 'resources.postUpdate',
        action: `post an update to resource ${id}`,
        path: route(db, 'resources', id, 'post-update'),
        method: 'POST',
        fields: {
          ...(update.title && {
            new_update: 1,
            update_title: update.title,
            update_message_html: normalizeMessageHtml(update.message ?? ''),
            attachment_hash: update.attachmentHash,
          }),
          ...(update.version && {
            new_version: 1,
            version_string: update.version,
            version_type: update.downloadUrl ? 'external' : update.versionAttachmentHash ? 'local' : undefined,
            version_attachment_hash: update.versionAttachmentHash,
            external_download_url: update.downloadUrl,
          }),
        },
        verifyOption: o?.verify,
        ...call(o),
        parse: () => undefined,
        verify: async ({ startedAt, signal }) => {
          const landed = update.title
            ? (await this.updates(id, { signal, timeout: 20_000 })).items.some(
                (u) => u.title === update.title && (u.date ?? 0) >= startedAt / 1000 - 300,
              )
            : (await this.get(id, { signal, timeout: 20_000 })).version === update.version;
          return landed ? { result: 'landed', value: undefined } : { result: 'not-landed' };
        },
      });
    },
    /** Rate and review someone else's resource (1–5 stars). */
    async review(id: Id, rating: 1 | 2 | 3 | 4 | 5, message: string, o?: WriteOptions) {
      await db.request({
        operation: 'resources.review',
        action: `review resource ${id}`,
        path: route(db, 'resources', id, 'rate'),
        method: 'POST',
        fields: { rating, message },
        ...call(o),
      });
    },
    async watch(id: Id, opts: WriteOptions & { email?: boolean } = {}) {
      await db.request({
        operation: 'resources.watch',
        action: `watch resource ${id}`,
        path: route(db, 'resources', id, 'watch'),
        method: 'POST',
        idempotent: true,
        fields: { email_subscribe: opts.email ?? false },
        ...call(opts),
      });
    },
    async unwatch(id: Id, o?: WriteOptions) {
      await db.request({
        operation: 'resources.unwatch',
        action: `unwatch resource ${id}`,
        path: route(db, 'resources', id, 'watch'),
        method: 'POST',
        idempotent: true,
        fields: { stop: 1 },
        ...call(o),
      });
    },
  };
}

// ---------------------------------------------------------------- push

export interface PushSubscription {
  /** Where the site will POST encrypted Web Push messages (a browser push service or your own relay). */
  endpoint: string;
  /** Client public key (P-256, uncompressed point), base64. */
  p256dh: string;
  /** 16-byte auth secret, base64. */
  auth: string;
  /** Default "aes128gcm". */
  encoding?: 'aes128gcm' | 'aesgcm';
}

/**
 * Web Push registration. ScubaBoard encrypts each notification for the subscription's keys (RFC 8291) and
 * POSTs it to `endpoint`. A native app can point `endpoint` at a relay that forwards the still-encrypted
 * payload to APNs/FCM, and decrypt on the device. See docs/push.md.
 */
export function createPush(db: ScubaTalk) {
  const send = (s: PushSubscription, unsubscribed: 0 | 1, operation: string, o?: WriteOptions) =>
    db.request({
      operation,
      action: unsubscribed ? 'remove the push subscription' : 'register for push notifications',
      path: '/index.php?misc/update-push-subscription',
      method: 'POST',
      idempotent: true,
      fields: { endpoint: s.endpoint, key: s.p256dh, token: s.auth, encoding: s.encoding ?? 'aes128gcm', unsubscribed },
      ...call(o),
    });
  return {
    subscribe: async (s: PushSubscription, o?: WriteOptions) => void (await send(s, 0, 'push.subscribe', o)),
    unsubscribe: async (s: PushSubscription, o?: WriteOptions) => void (await send(s, 1, 'push.unsubscribe', o)),
  };
}

// ---------------------------------------------------------------- additions to core namespaces

export function createAdditions(db: ScubaTalk, forms: ReturnType<typeof createForms>) {
  const toggle = (path: string, operation: string, what: string, o?: WriteOptions) =>
    db.request({ operation, action: what, path, method: 'POST', ...call(o), parse: (x) => x.json! });
  const feed = async (start: string, kind: string, operation: string, opts: CallOptions & { page?: number; url?: string } = {}) => {
    const re = new RegExp(`/whats-new/${kind}/(\\d+)/?$`);
    let base = opts.url;
    if (base) {
      const m = new URL(base, 'https://x/community/').pathname.match(re);
      if (!m) throw new ScubaTalkError({ code: 'CONFIG', operation, message: `Couldn't use ${JSON.stringify(base)} as a feed URL.` });
      base = `/whats-new/${kind}/${m[1]}/`;
    } else {
      const r = await db.request({ operation, action: `load new ${kind}`, path: start, ...call(opts) });
      const m = r.url.match(re);
      base = m ? `/whats-new/${kind}/${m[1]}/` : start;
    }
    const r = await db.request({ operation, action: `load new ${kind}`, path: paged(base, opts.page), ...call(opts) });
    return { text: r.text, url: base };
  };

  return {
    members: {
      /** Username autocomplete (for `@mentions` and DM recipients). Minimum 2 characters. */
      async find(prefix: string, o?: CallOptions): Promise<UserRef[]> {
        if (prefix.trim().length < 2) return [];
        const r = await db.ajax('/members/find', {
          operation: 'members.find',
          fields: { q: prefix },
          ...call(o),
          priority: o?.priority ?? 'low',
        });
        return parseMemberFind(r as never);
      },
      followers: async (id: Id, o?: CallOptions & { page?: number }) =>
        parseMemberList(
          (
            await db.request({
              operation: 'members.followers',
              action: `load followers of member ${id}`,
              path: queryPaged(route(db, 'members', id, 'followers'), o?.page),
              ...call(o),
            })
          ).text,
        ),
      following: async (id: Id, o?: CallOptions & { page?: number }) =>
        parseMemberList(
          (
            await db.request({
              operation: 'members.following',
              action: `load members followed by ${id}`,
              path: queryPaged(route(db, 'members', id, 'following'), o?.page),
              ...call(o),
            })
          ).text,
        ),
      /** Hide a member's content (no-op if already ignored). */
      async ignore(id: Id, o?: WriteOptions) {
        if ((await toggle(route(db, 'members', id, 'ignore'), 'members.ignore', `ignore member ${id}`, o)).switchKey === 'ignore')
          await toggle(route(db, 'members', id, 'ignore'), 'members.ignore', `ignore member ${id}`, o);
      },
      async unignore(id: Id, o?: WriteOptions) {
        if ((await toggle(route(db, 'members', id, 'ignore'), 'members.unignore', `unignore member ${id}`, o)).switchKey === 'unignore')
          await toggle(route(db, 'members', id, 'ignore'), 'members.unignore', `unignore member ${id}`, o);
      },
      async report(id: Id, message: string, o?: WriteOptions) {
        await db.request({
          operation: 'members.report',
          action: `report member ${id}`,
          path: route(db, 'members', id, 'report'),
          method: 'POST',
          fields: { message },
          ...call(o),
        });
      },
    },
    posts: {
      /** Who reacted to a post, and how; `counts` has the total per reaction type (from the same page). */
      async reactions(postId: number, o?: CallOptions & { page?: number }): Promise<Paged<ReactionEntry> & { counts: ReactionCount[] }> {
        const html = (
          await db.request({
            operation: 'posts.reactions',
            action: `load reactions on post ${postId}`,
            path: queryPaged(route(db, 'posts', postId, 'reactions'), o?.page),
            ...call(o),
          })
        ).text;
        return { ...parseReactionList(html), counts: parseReactionCounts(html) };
      },
      /** Your note and labels on a post's bookmark, plus all your labels (for a label picker). */
      async bookmarkForm(postId: number, o?: CallOptions) {
        const r = await db.ajax(route(db, 'posts', postId, 'bookmark'), { operation: 'posts.bookmarkForm', ...call(o) });
        return parseBookmarkForm(r.html?.content ?? '');
      },
      async report(postId: number, message: string, o?: WriteOptions) {
        await db.request({
          operation: 'posts.report',
          action: `report post ${postId}`,
          path: route(db, 'posts', postId, 'report'),
          method: 'POST',
          fields: { message },
          ...call(o),
        });
      },
      /** Question threads: vote a post up or down. Voting the same way again removes the vote. */
      async vote(postId: number, direction: 'up' | 'down', o?: WriteOptions): Promise<{ vote: 'up' | 'down' | null; score: number }> {
        const r = await toggle(
          `${route(db, 'posts', postId, 'vote')}?type=${direction === 'down' ? 'down' : 'up'}`,
          'posts.vote',
          `vote on post ${postId}`,
          o,
        );
        const v = r.vote === 'up' || r.vote === 'down' ? r.vote : null;
        return { vote: v, score: Number(r.voteScore ?? 0) };
      },
      /** Question threads (thread starter): mark or unmark a post as the solution. */
      async toggleSolution(postId: number, o?: WriteOptions) {
        await toggle(route(db, 'posts', postId, 'mark-solution'), 'posts.toggleSolution', `mark post ${postId} as the solution`, o);
      },
    },
    reactions: {
      /** Reaction types offered on the site (ids, names, images). Cached after the first call. */
      async list(o?: CallOptions): Promise<ReactionType[]> {
        if (db.reactionTypes.length) return db.reactionTypes;
        const recent = parseThreadList(
          (await db.request({ operation: 'reactions.list', action: 'load reaction types', path: '/whats-new/posts/', ...call(o) })).text,
        ).items[0];
        if (recent)
          await db
            .request({ operation: 'reactions.list', action: 'load reaction types', path: route(db, 'threads', recent.id), ...call(o) })
            .then((r) => db._rememberReactionTypes(r.text));
        return db.reactionTypes;
      },
    },
    threads: {
      /** Current poll results (counts and percentages). */
      async pollResults(id: Id, o?: CallOptions): Promise<PollResult[]> {
        const r = await db.ajax(route(db, 'threads', id, 'poll/results'), { operation: 'threads.pollResults', ...call(o) });
        return parsePollResults(r.html?.content ?? '');
      },
      /** Vote in a thread's poll. Pass the response ids from `thread.poll.responses`. */
      async vote(id: Id, responseIds: number[], o?: WriteOptions): Promise<PollResult[]> {
        await db.request({
          operation: 'threads.vote',
          action: `vote in the poll in thread ${id}`,
          path: route(db, 'threads', id, 'poll/vote'),
          method: 'POST',
          idempotent: true,
          fields: { 'responses[]': responseIds.map((r) => int(r, 'poll response')) },
          ...call(o),
        });
        return this.pollResults(id, o);
      },
      /** Change a thread's title and/or prefix (thread starters, within the site's edit time limit; see `canEditTitle`). */
      async edit(id: Id, patch: { title?: string; prefixId?: number }, o?: WriteOptions) {
        const changes: FormChanges = {};
        if (patch.title !== undefined) changes.title = patch.title;
        if (patch.prefixId !== undefined) changes.prefix_id = patch.prefixId;
        await forms.save(route(db, 'threads', id, 'edit'), changes, {
          ...o,
          action: '/edit',
          operation: 'threads.edit',
          what: `thread ${id}`,
        });
      },
      /** Replace a thread's tags (thread starters and moderators). */
      async setTags(id: Id, tags: string[], o?: WriteOptions) {
        await forms.save(
          route(db, 'threads', id, 'tags'),
          { tags: tags.join(', ') },
          { ...o, action: '/tags', operation: 'threads.setTags', what: `tags on thread ${id}` },
        );
      },
    },
    forums: {
      /** Forums you watch. */
      async watched(o?: CallOptions) {
        const r = await db.request({ operation: 'forums.watched', action: 'load watched forums', path: '/watched/forums', ...call(o) });
        return dom(r.text)
          .querySelectorAll('.node')
          .map((el) => {
            // "New threads" / "New messages", "Alerts", "Emails" under each forum.
            const how = el.querySelectorAll('.node-bonus li').map((li) => li.text.trim());
            return {
              ...parseNode(el),
              watch: {
                notify: how.includes('New threads') ? 'thread' : how.includes('New messages') ? 'message' : 'none',
                alerts: how.includes('Alerts'),
                email: how.includes('Emails'),
              } as const,
            };
          });
      },
    },
    feeds: {
      /** Posts in threads with unread content. */
      async unreadPosts(opts: CallOptions & { page?: number; url?: string } = {}): Promise<Paged<ThreadSummary> & { url: string }> {
        let start = '/whats-new/posts/';
        if (!opts.url) {
          const r = await db.ajax('/whats-new/posts/', {
            method: 'POST',
            idempotent: true,
            operation: 'feeds.unreadPosts',
            fields: { unread: 1 },
            ...call(opts),
          });
          start = r.redirect ?? start;
        }
        const f = await feed(start, 'posts', 'feeds.unreadPosts', { ...opts, url: opts.url ?? start });
        return { ...parseThreadList(f.text), url: f.url };
      },
      async latestActivity(opts: CallOptions & { page?: number } = {}): Promise<Paged<ActivityItem>> {
        return parseActivity(
          (
            await db.request({
              operation: 'feeds.latestActivity',
              action: 'load latest activity',
              path: queryPaged('/whats-new/latest-activity', opts.page),
              ...call(opts),
            })
          ).text,
        );
      },
      async newMedia(opts: CallOptions & { page?: number; url?: string } = {}): Promise<Paged<MediaSummary> & { url: string }> {
        const f = await feed('/whats-new/media/', 'media', 'feeds.newMedia', opts);
        return { ...parseMediaList(f.text), url: f.url };
      },
      async newResources(opts: CallOptions & { page?: number; url?: string } = {}): Promise<Paged<ResourceSummary> & { url: string }> {
        const f = await feed('/whats-new/resources/', 'resources', 'feeds.newResources', opts);
        return { ...parseResourceList(f.text), url: f.url };
      },
    },
    messages: {
      /** Star or unstar a conversation (toggle). */
      async toggleStar(id: Id, o?: WriteOptions) {
        await toggle(route(db, 'direct-messages', id, 'star'), 'messages.toggleStar', `star conversation ${id}`, o);
      },
      /** Mark read/unread (toggle). */
      async toggleRead(id: Id, o?: WriteOptions) {
        await toggle(route(db, 'direct-messages', id, 'mark-unread'), 'messages.toggleRead', `mark conversation ${id}`, o);
      },
      /** The reply form of a conversation, for attachments (`attachments.upload`, then `reply(…, { attachmentHash })`). */
      async replyForm(id: Id, o?: CallOptions): Promise<ReplyForm> {
        return parseReplyForm(
          (
            await db.request({
              operation: 'messages.replyForm',
              action: `open the reply form of conversation ${id}`,
              path: route(db, 'direct-messages', id),
              ...call(o),
            })
          ).text,
        );
      },
      /** The new-conversation form, for attachments (`attachments.upload`, then `start(…, { attachmentHash })`). */
      async startForm(o?: CallOptions): Promise<ReplyForm> {
        return parseReplyForm(
          (
            await db.request({
              operation: 'messages.startForm',
              action: 'open the new conversation form',
              path: '/direct-messages/add',
              ...call(o),
            })
          ).text,
        );
      },
      /** Add members to a conversation (`canInvite`). `usernames` are names, like `start()`'s recipients. */
      async invite(id: Id, usernames: string[], o?: WriteOptions) {
        await db.request({
          operation: 'messages.invite',
          action: `invite ${usernames.join(', ')} to conversation ${id}`,
          path: route(db, 'direct-messages', id, 'invite'),
          method: 'POST',
          fields: { recipients: usernames.join(', ') },
          ...call(o),
        });
      },
      /** A conversation's current title, open-invite and locked settings, from its edit form (`canEdit`). */
      async editForm(id: Id, o?: CallOptions): Promise<{ title: string; openInvite: boolean; locked: boolean }> {
        const m = await forms.load(route(db, 'direct-messages', id, 'edit'), {
          ...o,
          action: '/edit',
          operation: 'messages.editForm',
          what: `settings of conversation ${id}`,
        });
        const v = (name: string) => m.fields.find((f) => f.name === name)?.value;
        const title = v('title');
        return {
          title: typeof title === 'string' ? title : '',
          openInvite: bool(v('open_invite')),
          locked: bool(v('conversation_locked')),
        };
      },
      /** Change a conversation's title, whether members may invite others, and whether it's locked (`canEdit`). */
      async edit(id: Id, patch: { title?: string; openInvite?: boolean; locked?: boolean }, o?: WriteOptions) {
        const changes: FormChanges = {};
        if (patch.title !== undefined) changes.title = patch.title;
        if (patch.openInvite !== undefined) changes.open_invite = patch.openInvite;
        if (patch.locked !== undefined) changes.conversation_locked = patch.locked;
        await forms.save(route(db, 'direct-messages', id, 'edit'), changes, {
          ...o,
          action: '/edit',
          operation: 'messages.edit',
          what: `conversation ${id}`,
        });
      },
      /** Leave a conversation. `ignoreFuture` also blocks new messages in it. */
      async leave(id: Id, opts: WriteOptions & { ignoreFuture?: boolean } = {}) {
        await db.request({
          operation: 'messages.leave',
          action: `leave conversation ${id}`,
          path: route(db, 'direct-messages', id, 'leave'),
          method: 'POST',
          idempotent: true,
          fields: { recipient_state: opts.ignoreFuture ? 'deleted_ignored' : 'deleted' },
          ...call(opts),
        });
      },
    },
  };
}

/** The avatar cropper on /account/avatar (`data-x`, `data-y`, `data-size`, the original image). */
export function parseAvatarForm(html: string): { custom: boolean; originalUrl?: string; cropX: number; cropY: number; size: number } {
  const root = dom(html);
  const cropper = root.querySelector('.js-avatarCropper');
  const img = cropper?.querySelector('img');
  const originalUrl = absUrl(img?.getAttribute('src'));
  const n = (v: string | undefined) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return {
    custom: !!originalUrl && !/avatar--default/.test(cropper?.getAttribute('class') ?? ''),
    ...(originalUrl && { originalUrl }),
    cropX: n(cropper?.getAttribute('data-x') ?? root.querySelector('input[name="avatar_crop_x"]')?.getAttribute('value')),
    cropY: n(cropper?.getAttribute('data-y') ?? root.querySelector('input[name="avatar_crop_y"]')?.getAttribute('value')),
    size: n(cropper?.getAttribute('data-size')) || 96,
  };
}
