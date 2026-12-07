import { useState } from 'react';
import { api } from '../../api.js';
import { logoOf, setBrand, useBrand } from '../../brand.js';
import { MAX_BRAND_LOGO_BYTES } from '../../../../shared/branding.js';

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
    </div>
  );
}
