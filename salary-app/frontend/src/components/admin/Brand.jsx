import { useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';
import { logoOf, paintRail, setBrand, useBrand } from '../../brand.js';
import {
  BUILT_IN_ACCENT, BUILT_IN_BUTTON, BUILT_IN_RAIL, MAX_BRAND_LOGO_BYTES, RAIL_PRESETS, inkOn, isLight,
  logoColour, readableRail,
} from '../../../../shared/branding.js';

/**
 * Whose software this looks like: the name on the sign-in page and the rail,
 * the logo beside it, the line at the foot of the sign-in page and every
 * printed report (shared/branding.js).
 *
 * The per-company logos for letters are a different thing and stay where they
 * are (Company logos) - an offer from one company must not go out under
 * another's mark, while this is the one name the whole install carries.
 */
export default function Brand({ onError }) {
  const brand = useBrand();
  const [form, setForm] = useState({
    name: brand.name, company: brand.company, footer: brand.footer, tagline: brand.tagline,
  });
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  const logo = logoOf(brand);

  const save = async (patch) => {
    setBusy(true);
    setSaid('');
    try {
      const { brand: saved } = await api.put('/auth/brand', patch);
      setBrand(saved);
      setSaid('Saved. Every screen now carries it.');
    } catch (err) {
      setSaid(err.message);
    } finally {
      setBusy(false);
    }
  };

  const pick = (file) => {
    if (!file) return;
    if (file.size > MAX_BRAND_LOGO_BYTES) {
      setSaid(`That picture is ${Math.round(file.size / 1024)} KB. The limit is ${Math.round(MAX_BRAND_LOGO_BYTES / 1024)} KB.`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => save({ logo: String(reader.result) });
    reader.onerror = () => onError?.(new Error('That file could not be read.'));
    reader.readAsDataURL(file);
  };

  const box = (key, label, hint) => (
    <label>
      {label}
      <input value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
      {hint ? <span className="muted small">{hint}</span> : null}
    </label>
  );

  return (
    <div className="card narrow">
      <h3>Brand</h3>
      <p className="muted small">
        The name and logo on the sign-in page, the side rail, the staff portal and the foot of every
        printed report. The logos on offer letters are per company — that is <strong>Company logos</strong>.
      </p>
      <div className="form-grid">
        {box('name', 'Name of the software', 'e.g. ACME HRMS — the sign-in heading and the browser tab')}
        {box('company', 'Company', 'on the staff portal and the public hiring pages')}
        {box('tagline', 'Tagline', 'under the logo on the sign-in page — blank shows nothing')}
        {box('footer', 'Footer', 'at the foot of the sign-in page — blank shows nothing')}
      </div>
      <p>
        <button className="primary" disabled={busy} onClick={() => save(form)}>Save</button>
      </p>

      <h3>Logo</h3>
      <div className="brand-logo-row">
        {logo ? (
          <span className="side-plate"><img className="side-logo" src={logo} alt="" /></span>
        ) : (
          <span className="muted small">No logo — the name is shown on its own.</span>
        )}
        <input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy}
          aria-label="Choose a logo"
          onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
        {logo ? (
          <button className="ghost" disabled={busy}
            onClick={() => window.confirm('Remove the logo? The name is shown on its own.') && save({ logo: null, builtin_logo: false })}>
            Remove
          </button>
        ) : null}
      </div>
      <p className="muted small">
        PNG, JPG or WEBP, up to {Math.round(MAX_BRAND_LOGO_BYTES / 1024)} KB. SVG is not accepted — it can carry
        script, and this picture is drawn on the sign-in page.
      </p>
      {said ? <p className="muted small">{said}</p> : null}

      <RailColours brand={brand} logo={logo} busy={busy} save={save} setSaid={setSaid} />
    </div>
  );
}

/*
 * The side bar's colours (v2.74.0, four of them since v2.75.0): "side bar k
 * colour change karne ka option / jisse logo k sath match ho sake", then "or
 * bhi option do colour k". Picking only previews - the whole page changes as
 * you pick, so it can be judged against the logo - and Save keeps it. Leaving
 * the panel without saving puts the saved colours back.
 */
const COLOUR_KEYS = ['rail', 'topbar', 'accent', 'button'];
const BUILT_IN = { rail: BUILT_IN_RAIL, accent: BUILT_IN_ACCENT, button: BUILT_IN_BUTTON };

function RailColours({ brand, logo, busy, save, setSaid }) {
  const savedPick = (b) => Object.fromEntries(COLOUR_KEYS.map((k) => [k, b[k] || null]));
  const [pick, setPick] = useState(() => savedPick(brand));
  const [dirty, setDirty] = useState(false);
  const set = (patch) => { setPick((p) => ({ ...p, ...patch })); setDirty(true); };

  // Preview on the real page while choosing; hand back the saved look on leave.
  useEffect(() => {
    if (dirty) paintRail(pick);
  }, [pick, dirty]);
  // Read at unmount, not captured: a save replaces the brand, and a cleanup
  // holding the old one would paint the old colours back over the new.
  const saved = useRef(brand);
  saved.current = brand;
  useEffect(() => () => paintRail(saved.current), []);

  const rail = pick.rail || BUILT_IN_RAIL;
  const top = pick.topbar || rail;
  const accent = pick.accent || BUILT_IN_ACCENT;
  const button = pick.button || BUILT_IN_BUTTON;
  const buttonDrawn = readableRail(button);

  const fromLogo = () => {
    if (!logo) return;
    const img = new Image();
    img.onload = () => {
      try {
        const w = Math.min(img.naturalWidth || 1, 200);
        const h = Math.max(1, Math.round(((img.naturalHeight || 1) * w) / (img.naturalWidth || 1)));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const found = logoColour(ctx.getImageData(0, 0, w, h).data);
        if (!found) {
          setSaid('The logo has no strong colour to take - it is mostly white, black or grey. Pick one below.');
          return;
        }
        set({ rail: found, topbar: null, button: found });
        setSaid(`Taken from the logo: ${found}, for the side bar, the top bar and the buttons. Look at the page, then Save colours.`);
      } catch {
        setSaid('The logo could not be read here. Pick the colour below.');
      }
    };
    img.onerror = () => setSaid('The logo could not be read here. Pick the colour below.');
    img.src = logo;
  };

  const keep = async () => {
    const out = {};
    for (const k of COLOUR_KEYS) {
      const v = pick[k] ? pick[k].toLowerCase() : null;
      out[k] = v && BUILT_IN[k] && v === BUILT_IN[k] ? null : v;
    }
    await save(out);
    setDirty(false);
  };

  const onPreset = (p) => (p.rail || BUILT_IN_RAIL) === rail.toLowerCase() && (p.accent || BUILT_IN_ACCENT) === accent.toLowerCase();

  const colour = (label, value, onChange, extra) => (
    <label>
      {label}
      <input type="color" value={value} disabled={busy} aria-label={`${label} colour`}
        onChange={(e) => onChange(e.target.value)} />
      {extra}
    </label>
  );

  return (
    <>
      <h3>Colours</h3>
      <p className="muted small">
        The side bar, the top bar, the highlight on the tab you are on, and the buttons - match them to the
        logo. The page changes as you pick; nothing is kept until <strong>Save colours</strong>.
      </p>
      <p className="muted small"><strong>Ready sets</strong> - side bar and highlight together:</p>
      <div className="rail-presets">
        {RAIL_PRESETS.map((p) => (
          <button key={p.name} type="button" className={onPreset(p) ? 'on' : ''} disabled={busy}
            onClick={() => set({ rail: p.rail, accent: p.accent, topbar: null })}>
            <span className="rail-swatch" style={{ background: p.rail || BUILT_IN_RAIL }}>
              <i style={{ background: p.accent || BUILT_IN_ACCENT }} />
            </span>
            {p.name}
          </button>
        ))}
      </div>
      <div className="rail-pick">
        {colour('Side bar', rail, (v) => set({ rail: v }))}
        {colour('Top bar', top, (v) => set({ topbar: v }), (
          <span className="rail-same">
            <input type="checkbox" checked={!pick.topbar} disabled={busy}
              onChange={(e) => set({ topbar: e.target.checked ? null : top })} />
            same as side bar
          </span>
        ))}
        {colour('Highlight', accent, (v) => set({ accent: v }))}
        {colour('Buttons & links', button, (v) => set({ button: v }), pick.button ? (
          <button type="button" className="ghost small" disabled={busy} onClick={() => set({ button: null })}>built-in blue</button>
        ) : null)}
        {logo ? (
          <button type="button" className="ghost" disabled={busy} onClick={fromLogo}>Take it from the logo</button>
        ) : null}
      </div>
      <p className="muted small">
        A light side bar or top bar gets dark writing by itself.
        {buttonDrawn !== button.toLowerCase()
          ? ` That button colour is too light for the white writing on a button, so buttons are drawn a little darker (${buttonDrawn}).`
          : ''}
      </p>
      <div className="rail-sample" aria-hidden="true">
        <span className="rail-sample-top" style={{ background: top, color: isLight(top) ? '#111827' : '#fff' }}>Top bar</span>
        <span className="rail-sample-side" style={{ background: rail, color: isLight(rail) ? '#374151' : '#c3cfe6' }}>
          <span style={{ color: isLight(rail) ? '#111827' : '#fff' }}>{brand.name}</span>
          <span className="on" style={{ background: accent, color: inkOn(accent) }}>Dashboard</span>
          <span>Salary sheet</span>
          <span>Attendance</span>
        </span>
        <span className="rail-sample-btn" style={{ background: buttonDrawn }}>Save</span>
      </div>
      <p>
        <button className="primary" disabled={busy || !dirty} onClick={keep}>Save colours</button>{' '}
        <button className="ghost" disabled={busy}
          onClick={() => set({ rail: null, topbar: null, accent: null, button: null })}>
          Back to the built-in colours
        </button>{' '}
        {dirty ? (
          <button className="ghost" disabled={busy}
            onClick={() => { setPick(savedPick(brand)); setDirty(false); paintRail(brand); }}>
            Undo
          </button>
        ) : null}
      </p>
    </>
  );
}
