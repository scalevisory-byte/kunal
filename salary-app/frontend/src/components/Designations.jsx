import { useEffect, useMemo, useState } from 'react';
import { STANDALONE, api } from '../api.js';
import { designationList, designationProposals, tidyDesignation } from '../../../shared/designations.js';

/**
 * Employees -> Designations (v2.57.52). Dinesh, on the joining form's list:
 * "uske sab ke letter sahi chahiye / ye dropdown se hi select hone chahiye".
 *
 * Three parts, in the order they are needed:
 *   1. What on the records is misspelt or in another format, with the right
 *      spelling beside it - ticked, and nothing moves until "Correct" is
 *      pressed. Each change goes into that person's history.
 *   2. The list the dropdowns offer: add one, rename one (everybody carrying
 *      it moves with it), remove one nobody carries.
 *   3. Anything on a record that is not on the list, named - so it can be
 *      added or changed, never silently blanked.
 */
export default function Designations({ employees = [], onBulkPatch, onChanged, onClose, onError }) {
  const [data, setData] = useState(null);
  const [skip, setSkip] = useState(new Set());
  const [add, setAdd] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (STANDALONE) {
      const inUse = new Map();
      for (const e of employees) {
        const v = String(e.designation || '').trim();
        if (v && e.active) inUse.set(v, (inUse.get(v) || 0) + 1);
      }
      const list = designationList(null, employees);
      setData({
        list,
        stored: false,
        in_use: [...inUse].map(([name, count]) => ({ name, count, on_list: list.includes(name) })),
        proposals: designationProposals(employees),
      });
      return;
    }
    try {
      setData(await api.get('/employees/designations'));
    } catch (err) {
      onError?.(err);
    }
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employees]);

  const counts = useMemo(() => new Map((data?.in_use || []).map((u) => [u.name, u.count])), [data]);
  const ticked = (data?.proposals || []).filter((p) => !skip.has(p.from));

  /* One way to move people from one designation to another, used by all three parts. */
  const move = async (changes) => {
    if (!changes.length) return;
    setBusy(true);
    try {
      if (STANDALONE) {
        for (const c of changes) {
          const ids = employees.filter((e) => String(e.designation || '').trim() === c.from).map((e) => e.id);
          if (ids.length) await onBulkPatch(ids, { designation: tidyDesignation(c.to) });
        }
      } else {
        setData(await api.post('/employees/designations/apply', { changes }));
      }
      onChanged?.();
    } catch (err) {
      onError?.(err);
    } finally {
      setBusy(false);
    }
  };

  const saveList = async (list) => {
    setBusy(true);
    try {
      setData(await api.put('/employees/designations', { list }));
      onChanged?.();
    } catch (err) {
      onError?.(err);
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <div className="card"><p className="muted small">Loading the designations…</p></div>;
  /* A spelling already offered for correction above is not repeated here -
     offering to ADD "GURD" to the list beside the line that mends it is the
     wrong suggestion. This part is only for what no rule would touch. */
  const proposed = new Set(data.proposals.map((p) => p.from));
  const offList = data.in_use.filter((u) => !u.on_list && !proposed.has(u.name));

  return (
    <div className="card designations">
      <div className="late-head">
        <h3>Designations</h3>
        <button className="ghost" onClick={onClose}>Close</button>
      </div>
      <p className="muted small">
        The joining form, the staff table and the record all pick a designation from this list — nobody types one.
        Every name is in capitals, so ACCOUNT EXECUTIVE and Account executive are never two posts.
      </p>

      <h4>Spelling and format to correct</h4>
      {!data.proposals.length ? (
        <p className="muted small">Nothing to correct — every designation on the records is spelt and written right.</p>
      ) : (
        <>
          <div className="table-wrap" style={{ maxHeight: '20rem' }}>
            <table className="sheet">
              <thead>
                <tr>
                  <th />
                  <th>On the records now</th>
                  <th>Will read</th>
                  <th className="num">People</th>
                </tr>
              </thead>
              <tbody>
                {data.proposals.map((p) => (
                  <tr key={p.from}>
                    <td>
                      <input
                        type="checkbox"
                        checked={!skip.has(p.from)}
                        onChange={(e) => {
                          const next = new Set(skip);
                          if (e.target.checked) next.delete(p.from);
                          else next.add(p.from);
                          setSkip(next);
                        }}
                        aria-label={`Correct ${p.from}`}
                      />
                    </td>
                    <td className="muted">{p.from}</td>
                    <td>
                      <strong>{p.to}</strong>
                      {p.spelling ? <span className="pill warn" style={{ marginLeft: '0.4rem' }}>spelling</span> : null}
                    </td>
                    <td className="num">{p.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            Untick any you do not agree with. A word is mended only when it is one or two letters from a real word;
            anything else is left as typed.
          </p>
          <div className="button-row">
            <button className="primary" disabled={busy || !ticked.length} onClick={() => move(ticked.map(({ from, to }) => ({ from, to })))}>
              Correct {ticked.length} {ticked.length === 1 ? 'designation' : 'designations'} ({ticked.reduce((t, p) => t + p.count, 0)} people)
            </button>
          </div>
        </>
      )}

      {offList.length > 0 && (
        <>
          <h4>On a record but not on the list</h4>
          <ul className="plain">
            {offList.map((u) => (
              <li key={u.name}>
                <strong>{u.name}</strong> <span className="muted small">{u.count} {u.count === 1 ? 'person' : 'people'}</span>{' '}
                {!STANDALONE && (
                  <button className="link" disabled={busy} onClick={() => saveList([...data.list, u.name])}>add it to the list</button>
                )}{' '}
                <select
                  value=""
                  disabled={busy}
                  onChange={(e) => e.target.value && move([{ from: u.name, to: e.target.value }])}
                  aria-label={`Change ${u.name} to`}
                >
                  <option value="">change them to…</option>
                  {data.list.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </li>
            ))}
          </ul>
        </>
      )}

      <h4>The list ({data.list.length})</h4>
      {!data.stored && !STANDALONE && (
        <p className="muted small">
          Not saved yet — this is what is on the records, spelt right. Add, rename or remove one and the list is kept from then on.
        </p>
      )}
      <div className="table-wrap" style={{ maxHeight: '22rem' }}>
        <table className="sheet">
          <thead>
            <tr>
              <th>Designation</th>
              <th className="num">People now</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.list.map((d) => {
              const n = counts.get(d) || 0;
              return (
                <tr key={d}>
                  <td>{d}</td>
                  <td className="num">{n || '-'}</td>
                  <td>
                    <button
                      className="link"
                      disabled={busy}
                      onClick={() => {
                        const to = window.prompt(
                          `Rename ${d} to (type another name on the list to merge into it)${n ? ` — ${n} ${n === 1 ? 'person moves' : 'people move'} with it` : ''}:`,
                          d
                        );
                        if (to && tidyDesignation(to) !== d) {
                          if (n) move([{ from: d, to }]);
                          else if (!STANDALONE) saveList([...data.list.filter((x) => x !== d), to]);
                        }
                      }}
                    >
                      rename
                    </button>{' '}
                    {!STANDALONE && (
                      <button
                        className="link danger"
                        disabled={busy || n > 0}
                        title={n ? 'Somebody carries it — rename it, or change them first' : 'Take it off the list'}
                        onClick={() => window.confirm(`Take ${d} off the list?`) && saveList(data.list.filter((x) => x !== d))}
                      >
                        remove
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!STANDALONE && (
        <form
          className="button-row"
          onSubmit={(e) => {
            e.preventDefault();
            const v = tidyDesignation(add);
            if (!v) return;
            saveList([...data.list, v]);
            setAdd('');
          }}
        >
          <input value={add} onChange={(e) => setAdd(e.target.value)} placeholder="e.g. SR HOTEL CONSULTANT" aria-label="New designation" />
          <button type="submit" disabled={busy || !add.trim()}>Add to the list</button>
        </form>
      )}
    </div>
  );
}
