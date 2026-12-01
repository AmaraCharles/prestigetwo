import { get, all, insert, update, run } from './db.js';
import { can } from './auth.js';
import { cleanFormDef } from './forms.js';
import { fail, toC, bool } from './util.js';

/** Convert an incoming body into DB values according to a field spec {name: type}. */
export function pick(body, spec, { partial = false, required = [] } = {}) {
  const o = {};
  for (const [k, t] of Object.entries(spec)) {
    let v = body[k];
    if (v === undefined) {
      if (!partial && required.includes(k)) fail(`The ${k.replace(/_/g, ' ')} field is required`);
      continue;
    }
    switch (t) {
      case 'money': v = toC(v); if (!Number.isFinite(v) || v < 0) fail(`${k.replace(/_/g, ' ')} must be a valid amount`); break;
      case 'num': v = Number(v); if (!Number.isFinite(v) || v < 0) fail(`${k.replace(/_/g, ' ')} must be a valid number`); break;
      case 'int': v = parseInt(v, 10); if (!Number.isFinite(v) || v < 0) fail(`${k.replace(/_/g, ' ')} must be a whole number`); break;
      case 'bool': v = bool(v) ? 1 : 0; break;
      case 'form': v = cleanFormDef(v); break;
      case 'json': break;
      default: v = v === null ? null : String(v).trim();
        if (required.includes(k) && !v) fail(`The ${k.replace(/_/g, ' ')} field is required`);
    }
    o[k] = v;
  }
  return o;
}

/** Register list/get/create/update/delete routes for a table. */
export function crud(router, base, table, spec, perm, opts = {}) {
  const { required = [], validate = () => {}, order = 'id DESC', noDelete = false } = opts;
  const guard = can(perm);
  router.get(base, guard, (_req, res) => res.ok(all(`SELECT * FROM ${table} ORDER BY ${order}`)));
  router.get(`${base}/:id`, guard, (req, res) => {
    const row = get(`SELECT * FROM ${table} WHERE id = ?`, req.params.id);
    if (!row) fail('Not found', 404);
    res.ok(row);
  });
  router.post(base, guard, (req, res) => {
    const data = pick(req.body, spec, { required });
    validate(data);
    const id = insert(table, data);
    res.ok({ message: 'Created', item: get(`SELECT * FROM ${table} WHERE id = ?`, id) });
  });
  router.put(`${base}/:id`, guard, (req, res) => {
    if (!get(`SELECT 1 FROM ${table} WHERE id = ?`, req.params.id)) fail('Not found', 404);
    const data = pick(req.body, spec, { partial: true, required });
    validate(data, req.params.id);
    update(table, req.params.id, data);
    res.ok({ message: 'Saved', item: get(`SELECT * FROM ${table} WHERE id = ?`, req.params.id) });
  });
  if (!noDelete) {
    router.delete(`${base}/:id`, guard, (req, res) => {
      try {
        run(`DELETE FROM ${table} WHERE id = ?`, req.params.id);
      } catch {
        fail('This item is in use and cannot be deleted. Disable it instead.');
      }
      res.ok({ message: 'Deleted' });
    });
  }
}
