import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Bell, ChevronDown, LogOut, Menu } from 'lucide-react';
import { NavLink, Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api, tokens } from './api.js';
import { useApp } from './app.jsx';
import { Avatar } from './ui.jsx';
import { Logo } from './brand.jsx';
import { OtpProvider } from './forms.jsx';

const SessionCtx = createContext(null);
export const useSession = () => useContext(SessionCtx);

/** Loads /<guard>/me and exposes it; redirects to the login page if unauthenticated. */
function Area({ guard, loginPath, children, check }) {
  const [me, setMe] = useState(undefined);
  const nav = useNavigate();
  const loc = useLocation();
  const load = useCallback(() => {
    if (!tokens.get(guard)) { setMe(null); return Promise.resolve(); }
    return api(`/${guard}/me`).then(setMe).catch(() => setMe(null));
  }, [guard]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const h = (e) => e.detail === guard && nav(loginPath);
    window.addEventListener('nb:logout', h);
    return () => window.removeEventListener('nb:logout', h);
  }, [guard, loginPath, nav]);
  if (me === undefined) return <div className="auth-wrap muted">Loading…</div>;
  if (me === null) return <Navigate to={loginPath} replace state={{ from: loc.pathname }} />;
  const redirect = check?.(me, loc.pathname);
  if (redirect) return <Navigate to={redirect} replace />;
  const logout = () => { tokens.clear(guard); nav(loginPath); };
  return <SessionCtx.Provider value={{ me, reload: load, logout, guard }}>{children}</SessionCtx.Provider>;
}

export function UserArea() {
  return (
    <Area guard="user" loginPath="/login" check={(me, path) => (me.needs.length && path !== '/user/authorize' ? '/user/authorize' : null)}>
      <OtpProvider><Outlet /></OtpProvider>
    </Area>
  );
}
export const AdminArea = () => <Area guard="admin" loginPath="/admin/login"><Outlet /></Area>;
export const StaffArea = () => <Area guard="staff" loginPath="/staff/login"><Outlet /></Area>;

/** Sidebar + topbar dashboard shell. nav = [{ group, items: [{to, label, icon, count, show}] }] */
export function Shell({ nav, user, menu, onLogout, children }) {
  const { settings, t, setLang, lang } = useApp();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  return (
    <div className="shell">
      <aside className={`side ${open ? 'open' : ''}`}>
        <Link to="/" className="side-brand">
          <Logo size={50} />
          <span className="name">{settings.site_name}</span>
          {settings.frontend.tagline && <span className="tag">{settings.frontend.tagline}</span>}
        </Link>
        <nav className="nav">
          {nav.map((g) => {
            const items = g.items.filter((i) => i.show !== false);
            if (!items.length) return null;
            return (
              <div className="nav-group" key={g.group || 'main'}>
                {g.group && <div className="gl">{t(g.group)}</div>}
                {items.map(({ to, end, label, count, icon: Icon }) => (
                  <NavLink key={to} to={to} end={end}>
                    <span className="ni">{Icon ? <Icon size={19} strokeWidth={1.8} /> : <span className="dot" />}</span>
                    <span className="nl">{t(label)}</span>{count > 0 && <span className="count">{count}</span>}
                  </NavLink>
                ))}
              </div>
            );
          })}
        </nav>
        {onLogout && (
          <button type="button" className="side-logout" onClick={onLogout}><LogOut size={19} strokeWidth={1.8} />{t('Logout')}</button>
        )}
      </aside>
      {open && <div className="side-scrim" onClick={() => setOpen(false)} />}
      <div className="main">
        <header className="topbar">
          <div className="row">
            <button type="button" className="icon-btn burger" onClick={() => setOpen(true)} aria-label="Open menu"><Menu size={22} /></button>
            {menu}
          </div>
          <div className="row">
            {settings.languages.length > 1 && (
              <select className="input" style={{ width: 'auto' }} value={lang || settings.languages.find((l) => l.is_default)?.code} onChange={(e) => setLang(e.target.value)} aria-label="Language">
                {settings.languages.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
              </select>
            )}
            {user}
          </div>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}

/** Notification bell + avatar with a dropdown menu. */
export function UserMenu({ name, sub, image, links = [], onLogout, bell }) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  return (
    <div className="row" style={{ gap: '1rem' }}>
      {bell && (
        <>
          <Link to={bell.to} className="icon-btn bell" aria-label={`${t('Notifications')}${bell.count ? ` (${bell.count})` : ''}`}>
            <Bell size={23} strokeWidth={1.8} />{bell.count > 0 && <span className="bell-n">{bell.count > 9 ? '9+' : bell.count}</span>}
          </Link>
          <span className="vdiv" />
        </>
      )}
      <div className="umenu" ref={ref}>
        <button type="button" className="umenu-btn" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
          <Avatar name={name} image={image} />
          <span className="umenu-name"><strong>{name}</strong><span className="muted small">{sub}</span></span>
          <ChevronDown size={18} />
        </button>
        {open && (
          <div className="umenu-pop card" role="menu">
            <div className="umenu-head"><strong>{name}</strong><div className="muted small">{sub}</div></div>
            {links.map((l) => <Link key={l.to} to={l.to} role="menuitem">{t(l.label)}</Link>)}
            <button type="button" role="menuitem" onClick={onLogout}><LogOut size={16} />{t('Logout')}</button>
          </div>
        )}
      </div>
    </div>
  );
}

export function UserChip({ name, sub, image, onLogout, profilePath }) {
  return <UserMenu name={name} sub={sub} image={image} onLogout={onLogout} links={[{ to: profilePath, label: 'Profile' }]} />;
}
