/** Brand artwork drawn as inline SVG so it follows the configured site name and theme. */

export function Logo({ size = 40, color = 'currentColor' }) {
  return (
    <svg width={size} height={size * 0.9} viewBox="0 0 40 36" fill={color} aria-hidden="true" className="logo-mark">
      <path d="M20 1.5 38 10.5H2z" />
      <rect x="3" y="12" width="34" height="3" rx=".5" />
      <rect x="6.5" y="16.5" width="6" height="12.5" rx=".6" />
      <rect x="17" y="16.5" width="6" height="12.5" rx=".6" />
      <rect x="27.5" y="16.5" width="6" height="12.5" rx=".6" />
      <rect x="3" y="30.5" width="34" height="2.2" rx=".5" />
      <rect x="1" y="33.6" width="38" height="2.2" rx=".5" />
    </svg>
  );
}

const range = (from, to, step) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

/** Modern glass headquarters with the bank's name on the sign band. */
export function BuildingArt({ name }) {
  const slope = -110 / 460; // top edge of the main facade
  const top = (x) => 290 + slope * (x - 300);
  const fontSize = Math.min(40, Math.max(18, 520 / Math.max(name.length, 1)));
  const trees = [
    [250, 600, 46], [300, 585, 38], [345, 605, 44], [200, 610, 40], [395, 598, 30], [150, 612, 34],
    [600, 612, 30], [640, 600, 40], [690, 612, 34], [840, 600, 44], [880, 590, 38], [800, 615, 30],
  ];
  return (
    <svg viewBox="0 0 900 620" preserveAspectRatio="xMaxYMax slice" className="building-art" role="img" aria-label={`${name} headquarters`}>
      <defs>
        <linearGradient id="ba-glass" x1="0" y1="0" x2=".4" y2="1">
          <stop offset="0" stopColor="#b9d0ef" />
          <stop offset=".45" stopColor="#5f86c0" />
          <stop offset="1" stopColor="#1d3a6e" />
        </linearGradient>
        <linearGradient id="ba-side" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#e3e7ee" />
          <stop offset="1" stopColor="#a8b3c4" />
        </linearGradient>
        <linearGradient id="ba-band" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#14336f" />
          <stop offset="1" stopColor="#0b214d" />
        </linearGradient>
        <linearGradient id="ba-ground" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#f6e7d2" stopOpacity="0" />
          <stop offset="1" stopColor="#f3dcc0" stopOpacity=".55" />
        </linearGradient>
        <filter id="ba-blur" x="-20%" y="-100%" width="140%" height="300%"><feGaussianBlur stdDeviation="9" /></filter>
      </defs>

      <g filter="url(#ba-blur)" fill="#fff">
        <ellipse cx="560" cy="70" rx="170" ry="20" opacity=".5" />
        <ellipse cx="470" cy="62" rx="70" ry="16" opacity=".4" />
        <ellipse cx="380" cy="122" rx="120" ry="12" opacity=".35" />
      </g>

      {/* right side face */}
      <polygon points="760,95 900,135 900,620 760,620" fill="url(#ba-side)" />
      {range(790, 880, 30).map((x) => <line key={x} x1={x} y1={95 + (x - 760) * 0.29 + 8} x2={x} y2="620" stroke="#8d99ad" strokeWidth="3" opacity=".6" />)}
      {range(0, 7, 1).map((k) => <line key={k} x1="760" y1={190 + k * 58} x2="900" y2={215 + k * 58} stroke="#7b879b" strokeWidth="2" opacity=".55" />)}

      {/* lower wing */}
      <polygon points="40,400 300,345 300,620 40,620" fill="url(#ba-glass)" />
      <polygon points="40,400 300,345 300,378 40,432" fill="#e1e6ed" />
      {range(70, 280, 35).map((x) => <line key={x} x1={x} y1={432 - (x - 40) * 0.208} x2={x} y2="620" stroke="#fff" strokeOpacity=".35" strokeWidth="2.5" />)}
      {[0, 1, 2].map((k) => <line key={k} x1="40" y1={480 + k * 50} x2="300" y2={430 + k * 50 + k * 8} stroke="#1b3768" strokeOpacity=".45" strokeWidth="3" />)}

      {/* main tower */}
      <polygon points="300,290 760,180 760,620 300,620" fill="url(#ba-glass)" />
      <polygon points="300,290 520,238 360,620 300,620" fill="#fff" opacity=".08" />
      {range(346, 714, 46).map((x) => <line key={x} x1={x} y1={top(x)} x2={x} y2="620" stroke="#fff" strokeOpacity=".38" strokeWidth="3" />)}
      {range(1, 7, 1).map((k) => {
        const y0 = 290 + k * 48;
        return <line key={k} x1="300" y1={y0} x2="760" y2={y0 + slope * (1 - k / 9) * 460} stroke="#132e5e" strokeOpacity=".55" strokeWidth="4" />;
      })}
      <polygon points="300,205 760,95 760,180 300,290" fill="url(#ba-band)" />
      <polygon points="282,206 304,201 304,620 282,620" fill="#e6eaf0" />
      <polygon points="752,97 772,93 772,620 752,620" fill="#d9dfe7" />

      <g transform={`translate(400 ${top(400) - 34}) skewY(-13.4)`} fill="#fff">
        <g transform="translate(0 -30) scale(1.15)"><Logo size={40} color="#fff" /></g>
        <text x="58" y="0" fontFamily="'Source Serif 4', Georgia, serif" fontWeight="700" fontSize={fontSize}>{name}</text>
      </g>

      <rect x="0" y="470" width="900" height="150" fill="url(#ba-ground)" />
      {trees.map(([x, y, r], i) => (
        <g key={i}>
          <circle cx={x} cy={y} r={r} fill={i % 2 ? '#2f4d33' : '#3c5f3a'} />
          <circle cx={x - r * 0.45} cy={y - r * 0.35} r={r * 0.6} fill="#4d7146" opacity=".8" />
        </g>
      ))}
    </svg>
  );
}

/** Faint colonnade used on the balance card. */
export function ColumnsArt() {
  return (
    <svg viewBox="0 0 260 200" className="columns-art" aria-hidden="true" fill="none" stroke="#fff" strokeWidth="2">
      <path d="M20 58 130 12l110 46z" />
      <path d="M14 62h232M18 72h224" />
      {[40, 80, 120, 160, 200].map((x) => (
        <g key={x}>
          <rect x={x - 9} y="80" width="18" height="100" />
          <path d={`M${x - 4} 84v92M${x + 4} 84v92`} opacity=".6" />
        </g>
      ))}
      <path d="M10 184h240M4 194h252" />
    </svg>
  );
}

/** Phone showing the app, used on the promo banner. */
export function PhoneArt() {
  return (
    <svg viewBox="0 0 300 220" className="phone-art" aria-hidden="true">
      <ellipse cx="210" cy="70" rx="90" ry="34" transform="rotate(-38 210 70)" fill="#5d9bff" opacity=".35" />
      <ellipse cx="250" cy="150" rx="80" ry="28" transform="rotate(-62 250 150)" fill="#8ab8ff" opacity=".3" />
      <ellipse cx="150" cy="170" rx="70" ry="22" transform="rotate(-20 150 170)" fill="#3f7fe8" opacity=".35" />
      <g transform="rotate(-10 170 120)">
        <rect x="120" y="22" width="104" height="196" rx="18" fill="#0a1a3f" />
        <rect x="127" y="32" width="90" height="176" rx="12" fill="#f4f7fc" />
        <rect x="160" y="26" width="24" height="4" rx="2" fill="#24345c" />
        <rect x="135" y="44" width="74" height="40" rx="8" fill="#1f5fd1" />
        <rect x="142" y="52" width="30" height="4" rx="2" fill="#fff" opacity=".7" />
        <rect x="142" y="62" width="48" height="8" rx="3" fill="#fff" />
        {[0, 1, 2, 3].map((i) => (
          <g key={i}>
            <circle cx={144} cy={100 + i * 24} r="6" fill={i % 2 ? '#fde3e3' : '#dff3e6'} />
            <rect x="155" y={96 + i * 24} width="32" height="4" rx="2" fill="#b7c2d6" />
            <rect x="155" y={103 + i * 24} width="20" height="3" rx="1.5" fill="#d5dcea" />
            <rect x="193" y={97 + i * 24} width="14" height="4" rx="2" fill={i % 2 ? '#e06464' : '#2f9e5b'} />
          </g>
        ))}
      </g>
    </svg>
  );
}

/** Shield with a padlock for the security card. */
export function ShieldArt() {
  return (
    <svg viewBox="0 0 100 116" className="shield-art" aria-hidden="true">
      <path d="M50 3 92 18v36c0 28-18 48-42 59C26 102 8 82 8 54V18z" fill="var(--accent)" />
      <path d="M50 3 92 18v36c0 28-18 48-42 59z" fill="#000" opacity=".1" />
      <rect x="31" y="52" width="38" height="30" rx="5" fill="#fff" />
      <path d="M38 52v-8a12 12 0 0 1 24 0v8" fill="none" stroke="#fff" strokeWidth="6" />
      <circle cx="50" cy="64" r="4" fill="var(--accent)" />
      <rect x="48" y="65" width="4" height="9" rx="2" fill="var(--accent)" />
    </svg>
  );
}
