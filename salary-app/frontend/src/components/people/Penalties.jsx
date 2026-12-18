import { useEffect, useMemo, useState } from 'react';
import { col, num, printReport } from '../../printReport.js';
import { api } from '../../api.js';
import { rupees } from '../../format.js';
import { onStaff } from '../../onStaff.js';
import { todayIso } from '../../../../shared/today.js';

/*
 * Fines, losses and damage recovered from somebody's salary.
 *
 * Dinesh: *"haan bana do penalty wala / salary me se decut hoga / and uska
 * reporting bhi / kyu kata he kis chiz ka kata he uska note dalne ka option
 * bhi dena"*.
 *
 * The Deduct box on the salary sheet already took money out perfectly well.
 * What it could not do is remember: what broke, when, who decided, whether the
 * person was ever told, and whether ₹5,000 was meant to come out in one month
 * or five. This panel is that memory — and the deduction still happens through
 * one call that names the month it comes out of.
 *
 * Two things it will not do: record a penalty with no reason, and take money
 * out without first saying what it would do to that month's pay.
 */

const today = () => todayIso();

const BLANK = {
  employee_id: '',
  kind: 'damage',
  amount: '',
  what: '',
  note: '',
  happened_on: today(),
  told_on: '',
  acknowledged_on: '',
  months: 1,
};

export default function Penalties({ employees, period, onError, onReload }) {
  const [rows, setRows] = useState([]);
  const [kinds, setKinds] = useState([]);
  const [report, setReport] = useState(null);
  const [status, setStatus] = useState('');
  const [form, setForm] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null); // the one being recovered
  const [preview, setPreview] = useState(null);
  const [take, setTake] = useState('');

  const load = async () => {
    try {
      const { penalties, kinds: list, report: made } = await api.get(
        `/people/penalties${status ? `?status=${status}` : ''}`
      );
      setRows(penalties);
      setKinds(list);
      setReport(made);
    } catch (err) {
      onError(err);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  const kindOf = (key) => kinds.find((k) => k.key === key) || null;
  const needsThing = kindOf(form.kind)?.needsThing;

  const add = async () => {
    setBusy(true);
    try {
      await api.post('/people/penalties', { ...form, amount: Number(form.amount) });
      setForm({ ...BLANK, kind: form.kind });
      await load();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  /* What it would do, before it does it. */
  const lookAt = async (penalty) => {
    setOpen(penalty);
    setPreview(null);
    setTake('');
    if (!period) return;
    try {
      setPreview(
        await api.get(`/people/penalties/${penalty.id}/preview?period_id=${period.id}`)
      );
    } catch (err) {
      onError(err);
    }
  };

  /** On hold, or off it. The money is owed either way. */
  const setHold = async (row) => {
    try {
      await api.patch(`/people/penalties/${row.id}`, {
        status: row.status === 'held' ? 'open' : 'held',
      });
      await load();
      onReload?.();
    } catch (err) {
      onError(err);
    }
  };

  const recover = async () => {
    if (!open || !period) return;
    setBusy(true);
    try {
      await api.post(`/people/penalties/${open.id}/recover`, {
        period_id: period.id,
        amount: take ? Number(take) : undefined,
      });
      setOpen(null);
      setPreview(null);
      await load();
      await onReload?.();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const waive = async (penalty) => {
    const note = window.prompt(
      `Stop collecting ${rupees(penalty.outstanding)} from ${penalty.employee_name}?\n\n` +
        'The record stays and what has already come out is not handed back.\n\nWhy?'
    );
    if (!note) return;
    try {
      await api.post(`/people/penalties/${penalty.id}/waive`, { note });
      await load();
    } catch (err) {
      onError(err);
    }
  };

  /*
   * The whole entry comes off in one go (Dinesh: "month wise nahi entry
   * wise"). The server is asked first what it would do - what goes back from
   * an open month, and what stays taken because that month is closed - and
   * the question names both before anything is written.
   */
  const remove = async (penalty) => {
    try {
      const plan = await api.post(`/people/penalties/${penalty.id}/remove`, { dry_run: true });
      const lines = [`Remove this ${penalty.kind_label.toLowerCase()} for ${penalty.employee_name} (${rupees(penalty.amount)})?`, ''];
      if (plan.handed_back.length) {
        lines.push(
          `${rupees(plan.handed_back_total)} goes back - it comes off the deduction on ` +
            plan.handed_back.map((r) => `${r.period} (${rupees(r.amount)})`).join(', ') + '.'
        );
      } else {
        lines.push('Nothing has been taken yet, so nobody\'s pay changes.');
      }
      if (plan.kept.length) {
        lines.push(
          '',
          `${rupees(plan.kept_total)} stays taken: ` +
            plan.kept.map((r) => `${r.period} ${rupees(r.amount)} (${r.why})`).join(', ') +
            '. To give it back, type it as an Add on this month\'s salary sheet.',
          'The entry stays on the list as waived, with your reason.'
        );
      } else {
        lines.push('', 'The entry is deleted entirely.');
      }
      lines.push('', 'Why is it being removed?');
      const note = window.prompt(lines.join('\n'));
      if (!note || !note.trim()) return;
      await api.post(`/people/penalties/${penalty.id}/remove`, { note: note.trim() });
      await load();
      await onReload?.();
    } catch (err) {
      onError(err);
    }
  };

  const csv = useMemo(() => {
    const head = [
      'Employee', 'Code', 'Company', 'Kind', 'What', 'Why', 'Happened on',
      'Told on', 'Acknowledged', 'Amount', 'Recovered', 'Outstanding', 'Over months', 'Status',
    ];
    const lines = [head, ...rows.map((r) => [
      r.employee_name, r.employee_code || '', r.company_name || '', r.kind_label,
      r.what || '', r.note, r.happened_on || '', r.told_on || '', r.acknowledged_on || '',
      r.amount, r.recovered, r.outstanding, r.months, r.status,
    ])];
    return lines
      .map((line) => line.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
  }, [rows]);

  /**
   * THE PENALTY REGISTER.
   *
   * Every figure is the server's own `report.totals`, so the paper and the
   * panel cannot disagree — including the one line people get wrong:
   * **held money is still owed**, it is only not being taken this month, so
   * it is inside the outstanding; **waived money has left**, because nobody
   * is collecting it.
   *
   * And the note is on every row, because the note is the whole reason the
   * module exists: the Deduct box always deducted fine, it just could not
   * say what for.
   */
  const printIt = () => {
    const names = [...new Set(rows.map((r) => r.company_name).filter(Boolean))];
    const t = report?.totals || {};
    printReport({
      title: 'Penalties, losses and damage',
      subtitle: [
        names.length === 1 ? names[0] : 'All companies',
        status ? `only ${status}` : 'every status',
      ].join(' · '),
      meta: [
        `${rows.length} recorded · ${rupees(t.amount || 0)} charged`,
        `${rupees(t.recovered || 0)} recovered · ${rupees(t.outstanding || 0)} outstanding`,
        t.held ? `${rupees(t.held)} of that is on hold` : '',
        t.waived ? `${rupees(t.waived)} waived` : '',
      ].filter(Boolean),
      landscape: true,
      /* Fourteen columns, and the reason has to be readable: at the report's
         usual size "Happened on" wrapped to "HAPPENE / D". */
      compact: true,
      columns: [
        col('#', (_r, i) => i + 1, '3%'),
        col('Employee', (r) => r.employee_name),
        col('Code', (r) => r.employee_code || ''),
        col('Kind', (r) => r.kind_label),
        col('What', (r) => r.what || ''),
        col('Why it was charged', (r) => r.note || ''),
        col('Happened', (r) => r.happened_on || ''),
        col('Told', (r) => r.told_on || ''),
        col('Accepted', (r) => r.acknowledged_on || ''),
        num('Amount', (r) => rupees(r.amount)),
        num('Recovered', (r) => rupees(r.recovered)),
        num('Outstanding', (r) => rupees(r.outstanding)),
        num('Months', (r) => r.months),
        col('Status', (r) => r.status),
      ],
      rows,
      totals: {
        label: `Total (${rows.length})`,
        Amount: rupees(t.amount || 0),
        Recovered: rupees(t.recovered || 0),
        Outstanding: rupees(t.outstanding || 0),
      },
      /*
       * The Act is REPORTED, never enforced - the panel's own rule, said on
       * the paper where somebody signing it off will read it.
       */
      footer:
        'Held money is still owed and is inside the outstanding; only waived money has left it. Recovery posts an instalment each month like a running loan — a month set to nothing by hand stays nothing, and a penalty on hold takes nothing. The Payment of Wages Act caps deductions at half of a month’s wages: this register reports, it does not enforce.',
    });
  };

  const download = () => {
    // A BOM, like every other export here, so Excel reads the rupee names.
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'penalties.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="stack">
      <div className="card">
        <h3>Deduct a penalty, a loss or damage</h3>
        <p className="muted small">
          It comes off the salary <strong>by itself, every month</strong>, like a loan
          instalment — spread over however many months you choose below, until it is paid
          off. The reason you type here goes onto each of those payslips. Put it on hold any
          time to stop the next one.
        </p>
        <div className="vf-grid">
          <label className="vf-field">
            <span className="vf-label">Who</span>
            <select
              value={form.employee_id}
              onChange={(e) => setForm({ ...form, employee_id: e.target.value })}
            >
              <option value="">Choose…</option>
              {onStaff(employees).map((e) => (
                <option key={e.id} value={e.id}>{e.name}</option>
              ))}
            </select>
          </label>
          <label className="vf-field">
            <span className="vf-label">What kind</span>
            <select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              {kinds.map((k) => (
                <option key={k.key} value={k.key}>{k.label}</option>
              ))}
            </select>
            <span className="vf-hint">{kindOf(form.kind)?.why}</span>
          </label>
          <label className="vf-field">
            <span className="vf-label">How much</span>
            <input
              inputMode="numeric"
              value={form.amount}
              placeholder="5000"
              onChange={(e) => setForm({ ...form, amount: e.target.value })}
            />
          </label>
          <label className="vf-field">
            <span className="vf-label">Over how many months</span>
            <select value={form.months} onChange={(e) => setForm({ ...form, months: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6, 10, 12].map((m) => (
                <option key={m} value={m}>{m === 1 ? 'all at once' : `${m} months`}</option>
              ))}
            </select>
          </label>
          {needsThing ? (
            <label className="vf-field">
              <span className="vf-label">What was it</span>
              <input
                value={form.what}
                placeholder="BPL-LAP-014 Dell Latitude"
                onChange={(e) => setForm({ ...form, what: e.target.value })}
              />
            </label>
          ) : null}
          <label className="vf-field">
            <span className="vf-label">When it happened</span>
            <input
              type="date"
              value={form.happened_on}
              onChange={(e) => setForm({ ...form, happened_on: e.target.value })}
            />
          </label>
          <label className="vf-field">
            <span className="vf-label">Told them on</span>
            <input
              type="date"
              value={form.told_on}
              onChange={(e) => setForm({ ...form, told_on: e.target.value })}
            />
            <span className="vf-hint">blank = not yet, which is not the same as refused</span>
          </label>
          <label className="vf-field">
            <span className="vf-label">They accepted on</span>
            <input
              type="date"
              value={form.acknowledged_on}
              onChange={(e) => setForm({ ...form, acknowledged_on: e.target.value })}
            />
          </label>
          <label className="vf-field wide">
            <span className="vf-label">Why — what is being deducted and for what</span>
            <input
              value={form.note}
              placeholder="Dropped the laptop in the cab, screen replaced"
              onChange={(e) => setForm({ ...form, note: e.target.value })}
            />
            <span className="vf-hint">
              This goes on the payslip. Without it nothing is recorded.
            </span>
          </label>
        </div>
        <div className="row" style={{ marginTop: '0.6rem' }}>
          <button
            className="primary"
            disabled={busy || !form.employee_id || !form.amount || !form.note.trim()}
            onClick={add}
          >
            Record it
          </button>
          <span className="muted small">
            The law caps a damage or loss deduction at the actual loss, and the month's total
            deductions at half the wages. The app says when a recovery crosses that — it does
            not refuse.
          </span>
        </div>
      </div>

      {report ? (
        <div className="card">
          <div className="pf-find-row">
            <h3 style={{ margin: 0 }}>The register</h3>
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Everything</option>
              <option value="open">Still coming out</option>
              <option value="held">On hold</option>
              <option value="recovered">Recovered in full</option>
              <option value="waived">Waived</option>
            </select>
            {/* The register somebody files, beside the sheet they open in Excel. */}
            <button className="ghost" onClick={printIt} disabled={!rows.length}>
              Print {rows.length}
            </button>
            <button onClick={download} disabled={!rows.length}>CSV</button>
          </div>
          <div className="figures">
            <div className="figure">
              <span className="n">{report.totals.count}</span>
              <span className="k">penalties</span>
            </div>
            <div className="figure">
              <span className="n">{rupees(report.totals.amount)}</span>
              <span className="k">in all</span>
            </div>
            <div className="figure">
              <span className="n">{rupees(report.totals.recovered)}</span>
              <span className="k">recovered</span>
            </div>
            <div className="figure">
              <span className="n">{rupees(report.totals.outstanding)}</span>
              <span className="k">still to come</span>
            </div>
            {report.totals.waived ? (
              <div className="figure">
                <span className="n">{rupees(report.totals.waived)}</span>
                <span className="k">waived</span>
              </div>
            ) : null}
          </div>
          {report.by_kind.length > 1 ? (
            <p className="muted small">
              {report.by_kind.map((k) => `${k.label} ${rupees(k.amount)}`).join(' · ')}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="card">
        {!rows.length ? (
          <p className="muted small">Nothing here.</p>
        ) : (
          <div className="table-wrap">
            <table className="sheet">
              <thead>
                <tr>
                  <th>Who</th>
                  <th>What for</th>
                  <th className="num">Amount</th>
                  <th className="num">Recovered</th>
                  <th className="num">Left</th>
                  <th>Told</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={r.status === 'waived' ? 'muted' : undefined}>
                    <td className="sticky-name">
                      {r.employee_name}
                      <div className="muted small">{r.company_name}</div>
                    </td>
                    <td>
                      <strong>{r.kind_label}</strong>
                      {r.what ? <span className="muted"> · {r.what}</span> : null}
                      <div className="muted small">{r.note}</div>
                      <div className="muted small">
                        {r.happened_on}
                        {r.months > 1 ? ` · over ${r.months} months` : ''}
                        {r.status === 'waived' ? ` · waived: ${r.waived_note || ''}` : ''}
                      </div>
                    </td>
                    <td className="num">{rupees(r.amount)}</td>
                    <td className="num">
                      {r.recovered ? rupees(r.recovered) : '—'}
                      {/* How much of it has come back, as a bar. Waived is
                          not "recovered" and gets no bar at all. */}
                      {r.status !== 'waived' && Number(r.amount) > 0 ? (
                        <span className="pn-track" title={`${Math.round((Number(r.recovered || 0) / Number(r.amount)) * 100)}% recovered`}>
                          <i style={{ width: `${Math.min(100, Math.round((Number(r.recovered || 0) / Number(r.amount)) * 100))}%` }} />
                        </span>
                      ) : null}
                    </td>
                    <td className="num">
                      {r.status === 'waived' ? (
                        <span className="muted">waived</span>
                      ) : r.outstanding > 0 ? (
                        <>
                          {rupees(r.outstanding)}
                          {/* An automatic deduction that nobody can see is
                              the one thing this must not be. Every row says
                              whether it is running, and what comes off next. */}
                          <div className="muted small">
                            {r.status === 'held'
                              ? 'on hold — nothing coming off'
                              : `${rupees(
                                  Math.min(
                                    Math.round(r.amount / Math.max(1, r.months || 1)),
                                    r.outstanding
                                  )
                                )} a month`}
                          </div>
                        </>
                      ) : (
                        <span className="muted">done</span>
                      )}
                    </td>
                    <td className="small">
                      {/* Three states, like everything else here: blank is
                          "not yet", never "they refused". */}
                      {r.acknowledged_on ? (
                        <span title={`accepted ${r.acknowledged_on}`}>accepted</span>
                      ) : r.told_on ? (
                        <span className="muted" title={`told ${r.told_on}`}>told</span>
                      ) : (
                        <span className="muted">not yet</span>
                      )}
                    </td>
                    <td>
                      {r.outstanding > 0 && r.status !== 'waived' ? (
                        <>
                          {/* Hold is a loan's On hold: the money is still
                              owed, it is simply not being taken. Deliberately
                              NOT the same button as waive, which writes it
                              off for good and wants a reason. */}
                          <button className="ghost small" onClick={() => setHold(r)}>
                            {r.status === 'held' ? 'start taking it again' : 'hold'}
                          </button>{' '}
                          {r.status === 'open' ? (
                            <button className="ghost small" onClick={() => lookAt(r)}>
                              take it now
                            </button>
                          ) : null}{' '}
                          <button className="ghost small" onClick={() => waive(r)}>waive</button>{' '}
                        </>
                      ) : null}
                      <button className="ghost small" onClick={() => remove(r)}>remove</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* What it would do, before it does it. */}
      {open ? (
        <div className="picker-backdrop" onClick={() => setOpen(null)}>
          <div className="picker card" onClick={(e) => e.stopPropagation()}>
            <div className="picker-head">
              <strong>
                {open.kind_label} — {open.employee_name}
              </strong>
              <span className="muted small">{open.note}</span>
            </div>
            {!preview ? (
              <p className="loading">Working out what this would do…</p>
            ) : !preview.has_row ? (
              <p className="muted small">
                {open.employee_name} has no row in {preview.period.label}, so there is nothing to
                take it from. Open that month first.
              </p>
            ) : (
              <>
                <table className="sheet my-sum">
                  <tbody>
                    <tr>
                      <td>Gross for {preview.period.label}</td>
                      <td className="num">{rupees(preview.gross)}</td>
                    </tr>
                    <tr>
                      <td>Already coming out (PT, PF, ESI, loan, other)</td>
                      <td className="num">{rupees(preview.other_deductions)}</td>
                    </tr>
                    <tr className="my-strong">
                      <td>This penalty</td>
                      <td className="num">−{rupees(preview.amount)}</td>
                    </tr>
                    <tr>
                      <td>Net now</td>
                      <td className="num">{rupees(preview.net_now)}</td>
                    </tr>
                    <tr className="my-strong">
                      <td>Net after</td>
                      <td className="num">{rupees(preview.net_after)}</td>
                    </tr>
                  </tbody>
                </table>

                {preview.warnings?.length ? (
                  <div className="banner bad" style={{ marginTop: '0.5rem' }}>
                    {preview.warnings.map((w) => (
                      <p key={w.rule} className="small" style={{ margin: '0.2rem 0' }}>
                        <strong>{w.rule}:</strong> {w.says}
                      </p>
                    ))}
                    <p className="muted small" style={{ margin: '0.2rem 0' }}>
                      Said, not refused — it is your call, and it is on the trail either way.
                    </p>
                  </div>
                ) : null}

                <div className="row" style={{ marginTop: '0.6rem' }}>
                  <label className="field inline">
                    Take
                    <input
                      inputMode="numeric"
                      value={take}
                      placeholder={String(Math.round(preview.amount))}
                      onChange={(e) => setTake(e.target.value)}
                    />
                  </label>
                  <button
                    className="primary"
                    disabled={busy || preview.period.locked}
                    onClick={recover}
                  >
                    {busy ? 'Taking…' : `Take it from ${preview.period.label}`}
                  </button>
                  <button onClick={() => setOpen(null)}>Leave it</button>
                </div>
                <p className="muted small">
                  It goes on that row as a deduction, with “{open.kind_label}: {open.note}” on the
                  payslip. {open.months > 1 ? `Instalment ${open.recoveries_count + 1} of ${open.months}.` : ''}
                </p>
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
