import { fail } from './util.js';
import { saveFile } from './files.js';

export const FIELD_TYPES = ['text', 'textarea', 'number', 'email', 'date', 'select', 'radio', 'checkbox', 'file'];

/** Validate an admin-defined form definition (array of fields). */
export function cleanFormDef(def) {
  if (!Array.isArray(def)) return [];
  const names = new Set();
  return def.map((f, i) => {
    const label = String(f.label || '').trim();
    if (!label) fail(`Field #${i + 1} needs a label`);
    const type = FIELD_TYPES.includes(f.type) ? f.type : 'text';
    let name = String(f.name || label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `field_${i}`;
    while (names.has(name)) name += '_';
    names.add(name);
    const out = { name, label, type, required: !!f.required };
    if (['select', 'radio', 'checkbox'].includes(type)) {
      out.options = (Array.isArray(f.options) ? f.options : String(f.options || '').split(','))
        .map((o) => String(o).trim()).filter(Boolean);
      if (!out.options.length) fail(`Field "${label}" needs at least one option`);
    }
    if (type === 'file') out.extensions = String(f.extensions || 'jpg,jpeg,png,pdf').replace(/\s/g, '');
    return out;
  });
}

/**
 * Validate a user submission against a form definition.
 * Returns [{name,label,type,value}] where file values are stored file names.
 */
export function fillForm(def = [], body = {}, files = [], ownerId = null) {
  const out = [];
  for (const f of def) {
    let v = body[f.name];
    if (f.type === 'file') {
      const file = files.find((x) => x.fieldname === f.name);
      if (!file) {
        if (f.required) fail(`${f.label} is required`);
        v = null;
      } else v = saveFile(file, 'user', ownerId, f.extensions);
    } else if (f.type === 'checkbox') {
      v = (Array.isArray(v) ? v : v === undefined || v === '' ? [] : [v]).map(String);
      if (f.required && !v.length) fail(`${f.label} is required`);
      if (v.some((x) => !f.options.includes(x))) fail(`${f.label} has an invalid choice`);
    } else {
      v = v === undefined || v === null ? '' : String(v).trim();
      if (f.required && !v) fail(`${f.label} is required`);
      if (v && ['select', 'radio'].includes(f.type) && !f.options.includes(v)) fail(`${f.label} has an invalid choice`);
      if (v && f.type === 'number' && !Number.isFinite(Number(v))) fail(`${f.label} must be a number`);
      if (v.length > 2000) fail(`${f.label} is too long`);
    }
    out.push({ name: f.name, label: f.label, type: f.type, value: v });
  }
  return out;
}
