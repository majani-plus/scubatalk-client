// Generic XenForo form handling: read a form, change some fields, submit exactly what a browser would.
// Used for settings pages (profile, preferences, privacy, signature) and anything else form-shaped.
import type { HTMLElement } from 'node-html-parser';
import { dom } from './parse.ts';

/** One named field of a {@link FormModel}, with its current value. */
export interface FormField {
  /** The field's `name` attribute, as submitted (e.g. `labels[]`). */
  name: string;
  /** input type, or 'select' / 'textarea'. */
  type: string;
  /** Human label from the form row, when there is one. */
  label?: string;
  /** Current value(s). Multi-value fields (checkbox groups, `name[]`) are arrays. */
  value: string | string[];
  /** For selects, radios and checkbox groups. */
  options?: {
    /** Value submitted when this option is picked. */
    value: string;
    /** Text shown for it (the option or its label); for checkboxes and radios without one, the value. */
    label: string;
  }[];
}

/** A form read from a page by {@link parseForm}: where it submits, and its fields with their current values. */
export interface FormModel {
  /** The form's `action` attribute as written in the page; `''` when missing. */
  action: string;
  /** The form's `method` attribute, lowercase; `get` when missing. */
  method: string;
  /** Fields in page order, one per name. The security token, disabled fields and buttons are left out. */
  fields: FormField[];
}

const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

const labelFor = (el: HTMLElement, root: HTMLElement) => {
  const id = el.getAttribute('id');
  const explicit = id ? root.querySelector(`label[for="${id}"]`) : null;
  if (explicit) return clean(explicit.text);
  // XenForo form rows: <dl class="formRow"><dt><label>…</label></dt><dd>…field…</dd></dl>
  let p: HTMLElement | null = el.parentNode as HTMLElement | null;
  while (p && !p.classList?.contains('formRow')) p = p.parentNode as HTMLElement | null;
  return clean(p?.querySelector('dt')?.text) || undefined;
};

const optionLabel = (input: HTMLElement) => {
  const label = input.closest('label');
  return clean(label?.text) || input.getAttribute('value') || '';
};

/** Parse one form (by action suffix, or the first non-search form) into fields with current values. */
export function parseForm(html: string, action?: string): FormModel | undefined {
  const root = dom(html);
  const forms = root.querySelectorAll('form').filter((f) => !/\/search\/search$/.test(f.getAttribute('action') ?? ''));
  const form = action ? forms.find((f) => (f.getAttribute('action') ?? '').endsWith(action)) : forms.find((f) => f.getAttribute('action'));
  if (!form) return undefined;
  const fields = new Map<string, FormField>();
  for (const el of form.querySelectorAll('input[name], select[name], textarea[name]')) {
    const name = el.getAttribute('name')!;
    if (name === '_xfToken' || el.hasAttribute('disabled')) continue;
    const tag = el.tagName.toLowerCase();
    const type = tag === 'input' ? (el.getAttribute('type') ?? 'text').toLowerCase() : tag;
    if (['submit', 'button', 'reset', 'image'].includes(type)) continue;
    const multi = name.endsWith('[]') || type === 'checkbox';
    let f = fields.get(name);
    if (!f) {
      f = { name, type, label: labelFor(el, root), value: multi ? [] : '' };
      fields.set(name, f);
    }
    if (type === 'checkbox' || type === 'radio') {
      f.options ??= [];
      f.options.push({ value: el.getAttribute('value') ?? 'on', label: optionLabel(el) });
      if (el.hasAttribute('checked')) {
        if (Array.isArray(f.value)) f.value.push(el.getAttribute('value') ?? 'on');
        else f.value = el.getAttribute('value') ?? 'on';
      }
    } else if (tag === 'select') {
      const opts = el.querySelectorAll('option');
      f.options = opts.map((o) => ({ value: o.getAttribute('value') ?? clean(o.text), label: clean(o.text) }));
      const sel = opts.filter((o) => o.hasAttribute('selected'));
      const picked = (sel.length ? sel : el.hasAttribute('multiple') ? [] : opts.slice(0, 1)).map(
        (o) => o.getAttribute('value') ?? clean(o.text),
      );
      f.value = el.hasAttribute('multiple') || name.endsWith('[]') ? picked : (picked[0] ?? '');
    } else if (tag === 'textarea') {
      // The site escapes markup inside textareas; tolerate unescaped markup too.
      f.value = el.childNodes.some((n) => n.nodeType === 1) ? el.innerHTML : el.text;
    } else if (type !== 'file') {
      const v = el.getAttribute('value') ?? '';
      if (Array.isArray(f.value)) f.value.push(v);
      else f.value = v;
    }
  }
  return {
    action: form.getAttribute('action') ?? '',
    method: (form.getAttribute('method') ?? 'get').toLowerCase(),
    fields: [...fields.values()],
  };
}

/**
 * Field changes for {@link formBody}: field name → new value. `null` clears a field, `false` unchecks a checkbox,
 * `true` checks it, `undefined` keeps the current value, and arrays set multi-value fields. Names not in the form are added.
 */
export type FormChanges = Record<string, string | number | boolean | string[] | null | undefined>;

/**
 * Body for submitting a form with some fields changed. Unchanged fields are sent exactly as a browser would,
 * so settings you didn't touch are kept. `null` clears a field; `false` unchecks a checkbox.
 */
export function formBody(model: FormModel, changes: FormChanges = {}): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  const touched = new Set(Object.keys(changes));
  for (const f of model.fields) {
    if (f.type === 'file') continue;
    let v: unknown = touched.has(f.name) ? changes[f.name] : f.value;
    if (v === undefined) v = f.value;
    if (v === null || v === false) {
      if (f.type === 'checkbox' || f.type === 'radio') continue; // unchecked boxes are simply not sent
      v = '';
    }
    if (v === true) v = f.options?.[0]?.value ?? '1';
    if (Array.isArray(v)) {
      if (v.length) out[f.name] = v.map(String);
    } else if (!((f.type === 'checkbox' || f.type === 'radio') && v === '')) {
      out[f.name] = String(v);
    }
  }
  for (const [k, v] of Object.entries(changes)) {
    if (model.fields.some((f) => f.name === k) || v === undefined || v === null || v === false) continue;
    out[k] = Array.isArray(v) ? v.map(String) : String(v === true ? 1 : v);
  }
  return out;
}

/** Current values as a flat map (for diffing before/after a save). */
export function formValues(model: FormModel): Record<string, string | string[]> {
  return Object.fromEntries(model.fields.filter((f) => f.type !== 'file').map((f) => [f.name, f.value]));
}
