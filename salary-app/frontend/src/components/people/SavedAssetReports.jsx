import { useEffect, useMemo, useState } from 'react';
import { STANDALONE, api } from '../../api.js';
import { DEFAULT_FIELDS, fieldGroups } from '../../../../shared/assetExport.js';
import { ASSET_STATUSES } from '../../../../shared/assetStatus.js';
import { describeFilters } from '../../../../shared/savedAssetReport.js';
import ReportTable from '../ReportTable.jsx';

/**
 * SAVED ASSET REPORTS (v2.55.0).
 *
 * Dinesh picked "Asset: saved custom reports". A report is a name, the
 * columns ticked, and what it narrows to - kept on the server, so the
 * accountant's "laptops with cost and invoice" is there for whoever opens
 * Assets → Reports next, at any desk. Opening one shows it on the screen
 * with its total, Print and CSV; the server builds the rows exactly as the
 * Export button does.
 */
const BLANK = { name: '', fields: [...DEFAULT_FIELDS], filters: {} };
const kindOf = (type) => (type === 'money' ? 'money' : type === 'number' ? 'num' : 'text');

export default function SavedAssetReports({ companies = [], branches = [], employees = [], assets = [], onError }) {
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(null); // { report, built }
  const [editing, setEditing] = useState(null); // draft
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(null);

  const load = () =>
    api
      .get('/people/assets/saved-reports')
      .then((r) => setList(r.reports || []))
      .catch((err) => {
        setList([]);
        onError?.(err);
      });

  useEffect(() => {
    if (!STANDALONE) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const options = useMemo(() => {
    const uniq = (f) => [...new Set(assets.map(f).map((v) => String(v || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    return { kinds: uniq((a) => a.kind), departments: uniq((a) => a.department), locations: uniq((a) => a.location) };
  }, [assets]);

  const holders = useMemo(() => {
    const ids = new Set(assets.filter((a) => a.employee_id).map((a) => a.employee_id));
    return employees.filter((e) => ids.has(e.id)).sort((a, b) => a.name.localeCompare(b.name));
  }, [assets, employees]);

  /* How many assets the draft would hold - asked of the server, which runs it. */
  useEffect(() => {
    if (!editing || STANDALONE) return undefined;
    let off = false;
    const t = setTimeout(() => {
      api
        .post('/people/assets/saved-reports/preview', { fields: editing.fields.length ? editing.fields : ['code'], filters: editing.filters })
        .then((r) => !off && setCount(r.rows.length))
        .catch(() => !off && setCount(null));
    }, 250);
    return () => {
      off = true;
      clearTimeout(t);
    };
  }, [editing]);

  if (STANDALONE) {
    return (
      <div className="card">
        <h3>Saved reports</h3>
        <p className="muted small">Saved reports are kept on the server for the whole office, so they are not in the single-file copy. Use Export on the Asset Register.</p>
      </div>
    );
  }

  const run = async (report) => {
    setBusy(true);
    try {
      const built = await api.get(`/people/assets/saved-reports/${report.id}/run`);
      setOpen({ report: built.report, built });
      setEditing(null);
    } catch (err) {
      onError?.(err);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      const body = { name: editing.name, fields: editing.fields, filters: editing.filters };
      const saved = editing.id
        ? await api.patch(`/people/assets/saved-reports/${editing.id}`, body)
        : await api.post('/people/assets/saved-reports', body);
      await load();
      await run(saved);
    } catch (err) {
      onError?.(err);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (report) => {
    if (!window.confirm(`Delete the saved report “${report.name}”? The assets are not touched — only the saved choice goes.`)) return;
    try {
      await api.del(`/people/assets/saved-reports/${report.id}`);
      setOpen(null);
      await load();
    } catch (err) {
      onError?.(err);
    }
  };

  const setFilter = (key, value) =>
    setEditing((d) => {
      const filters = { ...d.filters };
      if (value === '' || value === false || value === null) delete filters[key];
      else filters[key] = value;
      return { ...d, filters };
    });
  const toggle = (key) =>
    setEditing((d) => ({ ...d, fields: d.fields.includes(key) ? d.fields.filter((k) => k !== key) : [...d.fields, key] }));

  const words = (filters) => describeFilters(filters, { companies, branches, people: employees });

  return (
    <div className="card sar">
      <div className="late-head">
        <div>
          <h3>Saved reports</h3>
          <p className="muted small">
            A name, the columns you want and what it covers — saved for the whole office. Open one any time and it reads the
            register as it is now.
          </p>
        </div>
        <button className="primary" onClick={() => { setEditing({ ...BLANK, fields: [...BLANK.fields] }); setOpen(null); }}>
          New report
        </button>
      </div>

      {list === null ? (
        <p className="muted small">Reading…</p>
      ) : !list.length && !editing ? (
        <p className="muted small">None saved yet. Press <strong>New report</strong>, tick the columns, choose what it covers, and give it a name.</p>
      ) : (
        <ul className="sar-list">
          {list.map((r) => (
            <li key={r.id} className={open?.report?.id === r.id ? 'on' : undefined}>
              <button type="button" className="link" disabled={busy} onClick={() => run(r)}>
                {r.name}
              </button>
              <span className="muted small">
                {r.fields.length} columns · {words(r.filters)}
              </span>
            </li>
          ))}
        </ul>
      )}

      {editing && (
        <div className="sar-edit stack">
          <label className="block">
            Name
            <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="e.g. Laptops at Vesu with cost" />
          </label>
          <div className="form-grid">
            <label>
              Company
              <select value={editing.filters.company_id || ''} onChange={(e) => setFilter('company_id', Number(e.target.value) || '')}>
                <option value="">Every company</option>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label>
              Branch
              <select value={editing.filters.branch_id || ''} onChange={(e) => setFilter('branch_id', Number(e.target.value) || '')}>
                <option value="">Every branch</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
            <label>
              Kind
              <select value={editing.filters.kind || ''} onChange={(e) => setFilter('kind', e.target.value)}>
                <option value="">Every kind</option>
                {options.kinds.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
            <label>
              Department
              <select value={editing.filters.department || ''} onChange={(e) => setFilter('department', e.target.value)}>
                <option value="">Every department</option>
                {options.departments.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
            <label>
              Location
              <select value={editing.filters.location || ''} onChange={(e) => setFilter('location', e.target.value)}>
                <option value="">Everywhere</option>
                {options.locations.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
            <label>
              Status
              <select value={editing.filters.status || ''} onChange={(e) => setFilter('status', e.target.value)}>
                <option value="">Anything on the register</option>
                {ASSET_STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </label>
            <label>
              Held by
              <select
                value={editing.filters.holder ?? ''}
                onChange={(e) => {
                  const v = e.target.value;
                  setFilter('holder', v === 'anyone' || v === 'nobody' ? v : Number(v) || '');
                }}
              >
                <option value="">Anybody or nobody</option>
                <option value="anyone">With somebody</option>
                <option value="nobody">In the office</option>
                {holders.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </label>
            {!editing.filters.status && (
              <label className="check">
                <input type="checkbox" checked={Boolean(editing.filters.include_gone)} onChange={(e) => setFilter('include_gone', e.target.checked)} />
                Include written off and disposed
              </label>
            )}
          </div>
          <div className="export-fields">
            {fieldGroups().map((g) => (
              <div key={g.name}>
                <p className="ask" style={{ margin: '0 0 0.3rem' }}>{g.name}</p>
                {g.fields.map((f) => (
                  <label key={f.key} className="check">
                    <input type="checkbox" checked={editing.fields.includes(f.key)} onChange={() => toggle(f.key)} /> {f.label}
                  </label>
                ))}
              </div>
            ))}
          </div>
          <div className="row">
            <button className="primary" disabled={busy || !editing.name.trim() || !editing.fields.length} onClick={save}>
              {editing.id ? 'Save changes' : 'Save the report'}
            </button>
            <button className="ghost" onClick={() => setEditing(null)}>Cancel</button>
            <span className="muted small">
              {words(editing.filters)}
              {count === null ? '' : ` · ${count} ${count === 1 ? 'asset' : 'assets'} today`}
            </span>
          </div>
        </div>
      )}

      {open && !editing && (
        <div className="stack">
          <div className="row">
            <strong>{open.report.name}</strong>
            <span className="muted small">{words(open.report.filters)}</span>
            <span className="grow" />
            <button className="ghost" onClick={() => setEditing({ id: open.report.id, name: open.report.name, fields: [...open.report.fields], filters: { ...open.report.filters } })}>
              Change it
            </button>
            <button className="ghost danger" onClick={() => remove(open.report)}>Delete</button>
          </div>
          <ReportTable
            title={open.report.name}
            subtitle={words(open.report.filters)}
            filename={`${open.report.name.replace(/[^A-Za-z0-9]+/g, '-')}.csv`}
            columns={open.built.columns.map((c, i) => [c.label, `c${i}`, kindOf(c.type)])}
            rows={open.built.rows.map((r) => Object.fromEntries(r.map((v, i) => [`c${i}`, v])))}
            notes={[]}
            empty="No asset on the register fits this report today."
          />
        </div>
      )}
    </div>
  );
}
