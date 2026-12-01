const KEYS = { user: 'nb_user_token', admin: 'nb_admin_token', staff: 'nb_staff_token' };

export const tokens = {
  get: (g) => { try { return localStorage.getItem(KEYS[g]); } catch { return null; } },
  set: (g, t) => { try { localStorage.setItem(KEYS[g], t); } catch { /* storage blocked */ } },
  clear: (g) => { try { localStorage.removeItem(KEYS[g]); } catch { /* storage blocked */ } },
};

export class ApiError extends Error {
  constructor(message, status, data) { super(message); this.status = status; this.data = data; }
}

/** Which session to send: derived from the API path, or the current page area for shared paths. */
function guardFor(path) {
  const m = path.match(/^\/(user|admin|staff)\b/);
  if (m) return m[1];
  const area = window.location.pathname.match(/^\/(admin|staff)\b/);
  return area ? area[1] : 'user';
}

export async function api(path, { method = 'GET', body, raw = false } = {}) {
  const guard = guardFor(path);
  const headers = {};
  const t = tokens.get(guard);
  if (t) headers.Authorization = `Bearer ${t}`;
  let payload = body;
  if (body && !(body instanceof FormData)) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(`/api${path}`, { method, headers, body: payload });
  if (raw && res.ok) return res;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/auth')) {
      tokens.clear(guard);
      window.dispatchEvent(new CustomEvent('nb:logout', { detail: guard }));
    }
    throw new ApiError(data.message || `Request failed (${res.status})`, res.status, data);
  }
  return data;
}

export const post = (path, body) => api(path, { method: 'POST', body });
export const put = (path, body) => api(path, { method: 'PUT', body });
export const del = (path) => api(path, { method: 'DELETE' });

/** Download an authenticated file (PDF, upload) and save or open it. */
export async function download(path, filename, open = false) {
  const res = await api(path, { raw: true });
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  if (open) window.open(url, '_blank', 'noopener');
  else {
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Form element → FormData (files) or plain object (JSON). Multi-value fields become arrays. */
export function formBody(form, asFormData = false) {
  const fd = new FormData(form);
  if (asFormData) return fd;
  const o = {};
  for (const [k, v] of fd.entries()) {
    if (k in o) o[k] = [].concat(o[k], v); else o[k] = v;
  }
  return o;
}
