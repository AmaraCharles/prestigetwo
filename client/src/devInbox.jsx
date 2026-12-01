import { useEffect, useRef, useState } from 'react';
import { Mail, MessageSquare, X, Copy, Check } from 'lucide-react';
import { useApp } from './app.jsx';
import { api, tokens } from './api.js';

const codeOf = (text) => (String(text).match(/\b\d{6}\b/) || [])[0];

/**
 * Local-development inbox. While email/SMS are in "log" mode the server keeps the
 * last messages in memory (loopback requests only, never in production); this shows
 * them so verification codes and OTPs can be used without an SMTP server.
 */
export function DevInbox() {
  const { settings } = useApp();
  const [msgs, setMsgs] = useState([]);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(null);
  const last = useRef(0);
  const loaded = useRef(false);
  const who = useRef(null);
  const screen = !settings?.dev_inbox && !!settings?.screen_inbox; // live site: own messages only
  const enabled = !!settings?.dev_inbox || screen;

  useEffect(() => {
    if (!enabled) return undefined;
    let stop = false;
    const poll = async () => {
      try {
        let fresh;
        if (screen) {
          const t = tokens.get('user');
          if (t !== who.current) { who.current = t; last.current = 0; loaded.current = false; setMsgs([]); setOpen(false); } // account changed
          if (!t) return; // signed-out visitors have no inbox
          fresh = await api(`/user/inbox?since=${last.current}`);
        } else {
          const r = await fetch(`/api/dev/outbox?since=${last.current}`);
          if (!r.ok) return;
          fresh = await r.json();
        }
        if (stop || !Array.isArray(fresh)) return;
        const firstLoad = !loaded.current;
        loaded.current = true;
        if (!fresh.length) return;
        last.current = Math.max(...fresh.map((m) => m.id));
        setMsgs((old) => [...fresh, ...old].slice(0, 30));
        // Pop open for new messages, but not for old ones on every page load.
        if (!firstLoad || fresh.some((m) => Date.now() - Date.parse(m.at) < 30000)) setOpen(true);
      } catch { /* server restarting */ }
    };
    poll();
    const id = setInterval(poll, screen ? 4000 : 2500);
    return () => { stop = true; clearInterval(id); };
  }, [enabled, screen]);

  if (!enabled || (screen && msgs.length === 0)) return null; // live: appears once a message arrives
  const copy = async (m, code) => {
    try { await navigator.clipboard.writeText(code); setCopied(m.id); setTimeout(() => setCopied(null), 1500); } catch { /* ignore */ }
  };

  return (
    <div className="dev-inbox">
      {open && (
        <div className="dev-panel card" role="dialog" aria-label="Local inbox">
          <div className="dev-h">
            <div><strong>{screen ? 'Your messages' : 'Local inbox'}</strong><div className="muted small">{screen ? 'Email delivery isn’t switched on yet, so your codes appear here.' : 'Email isn’t set up, so messages appear here instead of being sent.'}</div></div>
            <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close"><X size={18} /></button>
          </div>
          <div className="dev-list">
            {msgs.length === 0 && <div className="empty">No messages yet. Codes you request will show up here.</div>}
            {msgs.map((m) => {
              const code = codeOf(m.text);
              return (
                <div key={m.id} className="dev-msg">
                  <div className="dev-meta">
                    {m.channel === 'sms' ? <MessageSquare size={14} /> : <Mail size={14} />}
                    <span className="dev-to">{m.to}</span>
                    <span className="muted">{new Date(m.at).toLocaleTimeString()}</span>
                  </div>
                  {m.subject && <div className="dev-subj">{m.subject}</div>}
                  {code && (
                    <div className="dev-code">
                      <span>{code}</span>
                      <button type="button" className="btn sm ghost" onClick={() => copy(m, code)}>{copied === m.id ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy</>}</button>
                    </div>
                  )}
                  <div className="dev-text">{m.text}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <button type="button" className="dev-fab" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Mail size={18} /> Inbox{msgs.length > 0 && <span className="dev-n">{msgs.length}</span>}
      </button>
    </div>
  );
}
