import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';

const AppCtx = createContext(null);
export const useApp = () => useContext(AppCtx);

/** Global app state: public settings, translations and toasts. */
export function AppProvider({ children }) {
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState(null);
  const [lang, setLangState] = useState(() => { try { return localStorage.getItem('nb_lang') || ''; } catch { return ''; } });
  const [dict, setDict] = useState({});
  const [toasts, setToasts] = useState([]);
  const seq = useRef(0);

  const loadSettings = useCallback(() => api('/public/settings').then(setSettings).catch((e) => setError(e.message)), []);
  useEffect(() => { loadSettings(); }, [loadSettings]);

  useEffect(() => {
    if (!settings) return;
    document.title = settings.site_name;
    const code = lang || settings.languages.find((l) => l.is_default)?.code || 'en';
    api(`/public/lang/${code}`).then(setDict).catch(() => setDict({}));
  }, [settings, lang]);

  const setLang = (c) => { setLangState(c); try { localStorage.setItem('nb_lang', c); } catch { /* ignore */ } };
  const t = useCallback((s) => dict[s] || s, [dict]);

  const toast = useCallback((message, type = 'info') => {
    const id = ++seq.current;
    setToasts((x) => [...x, { id, message, type }]);
    setTimeout(() => setToasts((x) => x.filter((y) => y.id !== id)), 4500);
  }, []);

  const value = useMemo(() => ({ settings, reloadSettings: loadSettings, t, lang, setLang, toast }), [settings, loadSettings, t, lang, toast]);

  if (error) return <div className="auth-wrap"><div className="card card-b">Cannot reach the server: {error}. Is the API running on port 4000?</div></div>;
  if (!settings) return <div className="auth-wrap muted">Loading…</div>;
  return (
    <AppCtx.Provider value={value}>
      {children}
      <div className="toasts" role="status">{toasts.map((x) => <div key={x.id} className={`toast ${x.type}`}>{x.message}</div>)}</div>
    </AppCtx.Provider>
  );
}

/** Fetch JSON with loading/error state. Pass null path to skip. */
export function useFetch(path, deps = []) {
  const [state, setState] = useState({ data: null, loading: !!path, error: null });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!path) return undefined;
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    api(path).then((data) => live && setState({ data, loading: false, error: null }))
      .catch((e) => live && setState({ data: null, loading: false, error: e }));
    return () => { live = false; };
  }, [path, n, ...deps]);
  return { ...state, reload: () => setN((x) => x + 1), setData: (data) => setState((s) => ({ ...s, data })) };
}

/** Run an async action with a busy flag and toast on success/failure. */
export function useAction() {
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn, { success } = {}) => {
    setBusy(true);
    try {
      const r = await fn();
      const msg = success ?? r?.message;
      if (msg && !r?.otp_required) toast(msg, 'success');
      return r;
    } catch (e) {
      toast(e.message, 'error');
      return undefined;
    } finally { setBusy(false); }
  }, [toast]);
  return [run, busy];
}

/** Query-string state for list pages. */
export function useQuery(initial = {}) {
  const [q, setQ] = useState({ page: 1, ...initial });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== '' && v !== undefined && v !== null)).toString();
  const set = (patch) => setQ((x) => ({ ...x, page: 1, ...patch }));
  return [q, set, qs];
}
