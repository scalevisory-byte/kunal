import { useEffect, useState } from 'react';
import { BrandName, logoOf, useBrand } from '../brand.js';
import { rupees } from '../format.js';

/*
 * A STICKER SCANNED WITH A PHONE (v2.66.0) - /a/<code>?k=<key>.
 *
 * One request, and the SERVER decides what comes back from who is signed in
 * (backend/src/assetScan.js): a stranger gets what is printed on the sticker
 * anyway, a staff login where it is and who has it, an office login with the
 * asset register everything. This page draws whatever it was given and hides
 * nothing itself - there is nothing extra in the answer to hide.
 */
const RETURN_KEY = 'bnf-return-to';

const Row = ({ k, v }) =>
  v === null || v === undefined || v === '' ? null : (
    <div className="scan-row">
      <span>{k}</span>
      <b>{v}</b>
    </div>
  );

function signIn() {
  try {
    sessionStorage.setItem(RETURN_KEY, window.location.pathname + window.location.search);
  } catch {
    /* A private window may refuse; signing in still works, it just lands on the dashboard. */
  }
  window.location.href = '/';
}

export default function AssetScanPage({ code, k }) {
  const brand = useBrand();
  const logo = logoOf(brand);
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    const q = k ? `?k=${encodeURIComponent(k)}` : '';
    fetch(`/api/scan/asset/${encodeURIComponent(code)}${q}`, { credentials: 'same-origin' })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        setState({ loading: false, status: res.status, ...body });
      })
      .catch(() => setState({ loading: false, error: 'Could not reach the office’s server. Check the phone’s internet and scan again.' }));
  }, [code, k]);

  const a = state.asset;
  const level = state.level;

  return (
    <div className="scan-page">
      <header className="scan-top">
        {logo && <img src={logo} alt="" />}
        <span>
          <BrandName /> · Asset
        </span>
      </header>

      {state.loading && <p className="muted scan-msg">Looking it up…</p>}

      {!state.loading && (state.error || !a) && level !== 'signin' && (
        <div className="scan-card">
          <div className="scan-code">{code}</div>
          <p className="scan-msg">{state.error || 'This asset could not be found.'}</p>
        </div>
      )}

      {!state.loading && level === 'signin' && (
        <div className="scan-card">
          <div className="scan-code">{code}</div>
          <p className="scan-msg">This sticker is from before the public view existed, so it shows nothing without a sign-in.</p>
          <button className="primary" onClick={signIn}>
            Sign in to see this asset
          </button>
        </div>
      )}

      {a && (
        <>
          <div className="scan-card">
            {a.company && <div className="scan-co">{a.company}</div>}
            <div className="scan-code">{a.code}</div>
            <div className="scan-name">{a.name}</div>
            <div className="scan-meta">
              <span className={`pill scan-st st-${a.status?.key}`}>{a.status?.label}</span>
              <span>{a.category}</span>
            </div>
            {a.status?.note && <p className="scan-note">{a.status.note}</p>}
          </div>

          {level === 'public' && (
            <div className="scan-card">
              <p className="muted">That is all a sticker shows to somebody who is not signed in.</p>
              <button onClick={signIn}>Staff: sign in to see more</button>
            </div>
          )}

          {(level === 'staff' || level === 'full') && (
            <div className="scan-card">
              <h3>Where it is</h3>
              <Row k="Held by" v={a.holder || 'Nobody — it is in the office'} />
              <Row k="Location" v={a.location} />
              <Row k="Department" v={a.department} />
              <Row k="Type" v={a.type} />
              <Row k="Brand / model" v={[a.brand, a.model].filter(Boolean).join(' ')} />
              <Row k="Serial number" v={a.serial} />
              {level === 'full' && <Row k="Issued on" v={a.issued_on} />}
              {level === 'full' && a.detailed_status !== a.status?.label && <Row k="Register status" v={a.detailed_status} />}
            </div>
          )}

          {(level === 'staff' || level === 'full') && a.maintenance && (
            <div className="scan-card">
              <h3>Maintenance</h3>
              <Row
                k="Last service"
                v={a.maintenance.last ? `${a.maintenance.last.on} — ${a.maintenance.last.what}${a.maintenance.last.work ? `: ${a.maintenance.last.work}` : ''}` : 'None recorded'}
              />
              <Row k="Next due" v={a.maintenance.next_due || 'Not scheduled'} />
              {a.maintenance.open.map((o, i) => (
                <Row key={i} k="Open job" v={`${o.what} — ${o.status} (${o.on})`} />
              ))}
            </div>
          )}

          {level === 'full' && (
            <>
              <div className="scan-card">
                <h3>Purchase</h3>
                <Row k="Bought on" v={a.purchase.date || 'Not recorded'} />
                <Row k="Cost" v={a.purchase.cost ? rupees(a.purchase.cost) : 'Not recorded'} />
                <Row k="Vendor" v={a.purchase.vendor} />
                <Row k="Invoice" v={a.purchase.invoice_no} />
                <Row k="Remarks" v={a.purchase.remarks} />
              </div>
              <div className="scan-card">
                <h3>Warranty &amp; AMC</h3>
                <Row
                  k="Warranty"
                  v={
                    a.warranty.until
                      ? `${a.warranty.from ? `${a.warranty.from} to ` : 'until '}${a.warranty.until}${a.warranty.days_left < 0 ? ' (ended)' : ''}`
                      : 'Not recorded'
                  }
                />
                <Row k="Provider" v={a.warranty.provider} />
                <Row k="AMC until" v={a.warranty.amc_until} />
                <Row k="AMC vendor" v={a.warranty.amc_vendor} />
                <Row k="AMC cost" v={a.warranty.amc_cost ? rupees(a.warranty.amc_cost) : ''} />
              </div>
              <div className="scan-card">
                <h3>Depreciation</h3>
                <p className="muted">Not worked out here — the register keeps what it cost; the book value is in the accounts.</p>
              </div>
              {(a.written_off || a.disposals.length > 0) && (
                <div className="scan-card">
                  <h3>Write-off &amp; disposal</h3>
                  {a.written_off && <Row k="Written off" v={`${a.written_off.on}${a.written_off.why ? ` — ${a.written_off.why}` : ''}`} />}
                  {a.disposals.map((d) => (
                    <Row
                      key={d.number}
                      k={`${d.number} (${d.status})`}
                      v={[d.action === 'dispose' ? 'Disposal' : 'Write-off', d.method, d.party, d.amount ? rupees(d.amount) : '', d.on, d.reason]
                        .filter(Boolean)
                        .join(' · ')}
                    />
                  ))}
                </div>
              )}
              {a.services.length > 0 && (
                <div className="scan-card">
                  <h3>Service record</h3>
                  {a.services.map((s, i) => (
                    <Row
                      key={i}
                      k={`${s.on} · ${s.what}`}
                      v={[s.status !== 'Completed' ? s.status : '', s.work, s.vendor, s.cost ? rupees(s.cost) : '', s.under_warranty ? 'under warranty' : '']
                        .filter(Boolean)
                        .join(' · ')}
                    />
                  ))}
                </div>
              )}
              <div className="scan-card">
                <h3>History</h3>
                {a.events.length ? (
                  <ol className="scan-events">
                    {[...a.events].reverse().map((e, i) => (
                      <li key={i}>
                        <span>{e.on}</span>
                        <b>{e.what}</b>
                        {e.who && <> — {e.who}</>}
                        {e.detail && <div className="muted">{e.detail}</div>}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="muted">Nothing recorded yet.</p>
                )}
              </div>
              <div className="scan-card">
                <button className="primary" onClick={() => (window.location.href = `/?asset=${encodeURIComponent(a.code)}`)}>
                  Open in the asset register
                </button>
              </div>
            </>
          )}

          {level === 'staff' && (
            <div className="scan-card">
              <button onClick={() => (window.location.href = '/')}>Back to my page</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** After signing in, go back to the asset that was scanned. Called once by the app. */
export function takeReturnTo() {
  try {
    const to = sessionStorage.getItem(RETURN_KEY);
    if (!to) return '';
    sessionStorage.removeItem(RETURN_KEY);
    return /^\/a\//.test(to) ? to : '';
  } catch {
    return '';
  }
}
