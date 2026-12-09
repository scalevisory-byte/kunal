import { useEffect, useState } from 'react';
import { offDaySentence } from '../../../shared/sundayDuty.js';
import { STANDALONE, api } from '../api.js';
import { LUNCH_RULES } from '../../../shared/lunchGap.js';

/**
 * Our own punch collector: the readers, and the punches we have kept.
 *
 * Why it exists: the punches used to reach this app through the Bizcompass
 * Sync Tool, which is somebody else's product with somebody else's licence.
 * When that licence lapsed the whole feed was one setting away from stopping.
 * This talks to the readers directly, over the office network, and keeps a
 * copy of every punch in this app's own database.
 *
 * The screen is in two halves on purpose, because the two halves are not
 * equally safe:
 *
 *   COLLECT only copies punches into our store. It changes no attendance, no
 *   pay, and never erases a reader, so it can be done as often as liked and
 *   can run on a timer.
 *
 *   PUT ON THE GRID is the step that reaches a payslip, so it has the usual
 *   look-first button and goes through exactly the same rules as every other
 *   punch import.
 */
export default function PunchDevices({ period, onReload, onGo }) {
  const [data, setData] = useState(null);
  // null = closed, 'new' = adding, a number = editing that reader.
  const [editing, setEditing] = useState(null);
  const BLANK = { name: '', host: '', port: 4370, comm_key: '', mode: 'pull', serial: '' };
  const [form, setForm] = useState(BLANK);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [said, setSaid] = useState('');
  const [preview, setPreview] = useState(null);

  const load = () => api.get('/devices').then(setData).catch(() => setData(null));
  useEffect(() => { if (!STANDALONE) load(); }, []);

  const act = async (what, run) => {
    setBusy(what);
    setError('');
    setSaid('');
    try {
      const out = await run();
      await load();
      return out;
    } catch (err) {
      setError(err.message);
      return null;
    } finally {
      setBusy('');
    }
  };

  /* `fresh` starts a new one: { mode: 'push', serial } from a knock, or a mode. */
  const openForm = (device, fresh = {}) => {
    setError('');
    setSaid('');
    setForm(device
      ? {
          name: device.name || '',
          host: device.host || '',
          port: device.port || 4370,
          comm_key: device.comm_key || '',
          mode: device.mode === 'push' ? 'push' : 'pull',
          serial: device.serial || '',
        }
      : { ...BLANK, ...fresh });
    setEditing(device ? device.id : 'new');
  };

  const save = async () => {
    const body = {
      ...form,
      port: Number(form.port) || 4370,
      comm_key: Number(form.comm_key) || 0,
    };
    const making = editing === 'new';
    const out = await act('Saving…', () => (making
      ? api.post('/devices', body)
      : api.patch(`/devices/${editing}`, body)));
    if (out) {
      setEditing(null);
      setSaid(out.mode === 'push'
        ? `${out.name} added. Its punches start arriving the next time the machine gets in touch (usually within a minute).`
        : making
          ? `${out.name} added. Try "Test" to see whether it answers.`
          : `${out.name} saved. Try "Test" again.`);
    }
  };

  const test = (device) => act(`Asking ${device.name}…`, async () => {
    const out = await api.post(`/devices/${device.id}/test`);
    setSaid(out.push
      ? (out.ok
          ? `${device.name} last got in touch at ${out.last_seen_at}${out.ip ? ` from ${out.ip}` : ''}.`
          : `${device.name} — ${out.error}`)
      : out.ok
        ? `${device.name} answered in ${out.ms} ms.`
        : `${device.name} did not answer — ${out.error}`);
    return out;
  });

  const pull = (device) => act(`Reading ${device.name}…`, async () => {
    const out = await api.post(`/devices/${device.id}/pull`);
    setSaid(out.ok
      ? `${device.name}: ${out.read} punches on the reader, ${out.added} of them new.`
      : `${device.name} — ${out.error}`);
    return out;
  });

  const pullAll = () => act('Reading every reader…', async () => {
    const out = await api.post('/devices/pull');
    setSaid(`${out.read} punches read, ${out.added} new.`
      + (out.failed.length ? ` ${out.failed.map((f) => f.name).join(', ')} did not answer.` : ''));
    return out;
  });

  const grid = (dryRun) => act(dryRun ? 'Looking…' : 'Writing the marks…', async () => {
    const body = new FormData();
    body.append('dry_run', String(dryRun));
    const out = await api.upload(`/periods/${period.id}/device-punches`, body);
    setPreview(out);
    if (!dryRun) {
      setSaid(`${out.written} marks written.`);
      onReload();
    }
    return out;
  });

  const remove = (device) => {
    if (!window.confirm(
      `Remove ${device.name}?\n\nIts ${device.punches} collected punches are KEPT — they are `
      + 'attendance already gathered, and some may already have been paid. Only the reader goes.',
    )) return;
    act('Removing…', () => api.del(`/devices/${device.id}`));
  };

  if (STANDALONE) {
    return (
      <section className="card">
        <h2>Our own punch readers</h2>
        <p className="muted small">
          This talks to the attendance readers over the office network, so it needs the server
          version. A single file on a laptop has no way to reach them.
        </p>
      </section>
    );
  }

  const devices = data?.devices || [];
  const store = data?.store || {};
  const knocks = data?.knocks || [];
  const push = data?.push || {};
  const anyPull = devices.some((d) => d.mode !== 'push');

  return (
    <section className="card">
      <h2>Our own punch readers</h2>
      <p className="muted small">
        This app reads the attendance readers itself, over the office network, and keeps its own
        copy of every punch. No other software has to be running and no licence of anybody
        else&rsquo;s has to be valid. A machine at a <strong>branch</strong> works the other way
        round: it sends its punches here over the internet by itself, so nothing on the
        branch&rsquo;s router has to be opened.
      </p>

      {/*
        * The one thing that will actually bite him, said where he is standing.
        * eTimeTrackLite has "Auto Clear After Download" ticked on his devices,
        * which means whichever tool downloads first wipes the reader. Two
        * collectors with that tick on will each get half the punches.
        */}
      <p className="note small">
        <strong>Before you rely on this:</strong> in eTimeTrackLite, turn <strong>off</strong>{' '}
        &ldquo;Auto Clear After Download&rdquo; on each device. With it on, whichever software
        downloads first empties the reader and the other one gets nothing. Nothing here ever
        erases a reader.
      </p>

      {error && !editing ? <p className="error">{error}</p> : null}
      {said ? <p className="ok small">{said}</p> : null}

      {/* ---------------- the readers ---------------- */}

      {devices.length ? (
        <div className="table-wrap">
        <table className="sheet">
          <thead>
            <tr>
              <th>Reader</th>
              <th>Address</th>
              <th className="num">Punches kept</th>
              <th>Last read</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {devices.map((d) => (
              <tr key={d.id}>
                <td>
                  {d.name}
                  {d.comm_key ? <span className="muted small"> · key set</span> : null}
                </td>
                <td className="mono small">
                  {d.mode === 'push'
                    ? <>sends to us · SN {d.serial}</>
                    : <>{d.host}:{d.port}</>}
                </td>
                <td className="num">{d.punches.toLocaleString('en-IN')}</td>
                <td className="small">
                  {d.mode === 'push' ? (
                    d.last_seen_at
                      ? <>
                          in touch {d.last_seen_at}
                          <br />
                          {d.last_seen_ip ? <span className="muted">from {d.last_seen_ip}</span> : null}
                          {d.last_added != null
                            ? <span className="muted"> · last batch {d.last_added} new of {d.last_read}</span>
                            : null}
                        </>
                      : <span className="warn-text">not in touch yet - check the machine&rsquo;s Cloud Server setting</span>
                  ) : d.last_error
                    ? <span className="warn-text">{d.last_error}</span>
                    : d.last_ok_at
                      ? <>
                          {d.last_ok_at}
                          {d.last_added != null
                            ? <span className="muted"> · {d.last_added} new of {d.last_read}</span>
                            : null}
                        </>
                      : <span className="muted">not read yet</span>}
                </td>
                <td className="right nowrap">
                  <button type="button" className="ghost" onClick={() => test(d)} disabled={!!busy}>
                    Test
                  </button>{' '}
                  {d.mode === 'push' ? null : (
                    <>
                      <button type="button" onClick={() => pull(d)} disabled={!!busy}>
                        Collect
                      </button>{' '}
                    </>
                  )}
                  <button type="button" className="ghost" onClick={() => openForm(d)} disabled={!!busy}>
                    Edit
                  </button>{' '}
                  <button type="button" className="ghost danger" onClick={() => remove(d)} disabled={!!busy}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : (
        <p className="muted small">
          No readers yet. Add one with its address on the office network — the same IP
          eTimeTrackLite uses for it.
        </p>
      )}

      {/*
        * A machine that is pointed at us but not set up is refused - so it
        * KEEPS its punches - and shows here, with its serial already read off
        * it. Adding it is one press; nobody has to find the sticker.
        */}
      {knocks.length ? (
        <div className="note small">
          <p>
            <strong>{knocks.length === 1 ? 'A machine is' : `${knocks.length} machines are`} trying to
            send punches but {knocks.length === 1 ? 'is' : 'are'} not set up here.</strong>{' '}
            Its punches are being refused, so they stay safely on the machine until you add it.
          </p>
          <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr><th>Serial</th><th>From</th><th>Last tried</th><th className="num">Punches waiting</th><th /></tr>
            </thead>
            <tbody>
              {knocks.map((k) => (
                <tr key={k.serial}>
                  <td className="mono">{k.serial}</td>
                  <td className="mono small">{k.ip || '—'}</td>
                  <td className="small">{k.last_at}</td>
                  <td className="num">{k.waiting || '—'}</td>
                  <td className="right">
                    <button
                      type="button"
                      onClick={() => openForm(null, { mode: 'push', serial: k.serial })}
                      disabled={!!busy || !!editing}
                    >
                      Add it
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      ) : null}

      <div className="row gap wrap">
        {editing ? null : (
          <>
            <button type="button" onClick={() => openForm(null)} disabled={!!busy}>
              Add a reader on this network
            </button>
            <button type="button" onClick={() => openForm(null, { mode: 'push' })} disabled={!!busy}>
              Add a branch machine
            </button>
          </>
        )}
        {anyPull ? (
          <button type="button" onClick={pullAll} disabled={!!busy}>
            Collect from every reader
          </button>
        ) : null}
      </div>

      {editing ? (
        <div className="card narrow inset">
          <h3>
            {editing === 'new'
              ? (form.mode === 'push' ? 'Add a branch machine' : 'Add a reader on this network')
              : 'Edit this reader'}
          </h3>

          {/*
            * The error belongs HERE, beside the boxes, not at the top of the
            * card. "the reader needs a name" appeared six inches above the
            * empty box it was about, with a wall of text in between.
            */}
          {error ? <p className="error">{error}</p> : null}

          <div className="form-grid">
          <label>
            <span>What it is called <span className="muted">(required)</span></span>
            <input
              value={form.name}
              /* "e.g." because grey example text reads as a filled-in value.
                 Somebody pressed Save on an untouched form and was told the
                 reader needed a name, with "IN gate" apparently already in it. */
              placeholder={form.mode === 'push' ? 'e.g. Surat branch' : 'e.g. IN gate'}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          {form.mode === 'push' ? (
            <label>
              <span>Serial number <span className="muted">(required)</span></span>
              <input
                value={form.serial}
                placeholder="e.g. CQZ7232460321"
                onChange={(e) => setForm({ ...form, serial: e.target.value })}
              />
            </label>
          ) : null}
          </div>
          {form.mode === 'push' ? (
            <>
              <p className="muted small">
                On the machine under Menu &rarr; System Info &rarr; Device Info, or on the sticker
                at the back. Easier still: set the machine up as below first, and it appears in the
                list above with its serial already filled in.
              </p>
              <PushSetup push={push} />
            </>
          ) : (
          <>
          <label>
            Its address on the office network <span className="muted">(required)</span>
            <input
              value={form.host}
              placeholder="e.g. 192.168.1.7"
              onChange={(e) => setForm({ ...form, host: e.target.value })}
            />
          </label>
          <div className="row gap">
            <label>
              Port
              <input
                type="number"
                value={form.port}
                onChange={(e) => setForm({ ...form, port: e.target.value })}
              />
            </label>
            <label>
              Communication key
              <input
                type="number"
                value={form.comm_key}
                placeholder="0"
                onChange={(e) => setForm({ ...form, comm_key: e.target.value })}
              />
            </label>
          </div>
          <p className="muted small">
            Port 4370 and key 0 are how these readers leave the factory. If Test says the
            device <strong>wants its communication key</strong>, the number is in
            eTimeTrackLite under the device&rsquo;s own settings (&ldquo;Comm Key&rdquo;), or on
            the machine itself under Menu &rarr; Comm &rarr; Security.
          </p>
          </>
          )}
          <div className="row gap">
            <button type="button" onClick={save} disabled={!!busy}>Save</button>
            <button type="button" className="ghost" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </div>
      ) : null}

      {/* ---------------- what we hold ---------------- */}

      {store.punches ? (
        <>
          <h3 className="spaced">Punches collected</h3>
          <p className="small">
            <strong>{store.punches.toLocaleString('en-IN')}</strong> punches from{' '}
            <strong>{store.ids}</strong> punch IDs, {store.first_at?.slice(0, 10)} to{' '}
            {store.last_at?.slice(0, 10)}.{' '}
            {data.pullMinutes
              ? `Collected automatically every ${data.pullMinutes} minute${data.pullMinutes === 1 ? '' : 's'}.`
              : 'Collected only when somebody presses Collect.'}
          </p>
          {!data.pullMinutes ? (
            <p className="muted small">
              To collect by itself, put <code>DEVICE_PULL_MINUTES=10</code> in the server&rsquo;s
              settings file and restart it. It will never open a month, never write into a locked
              one and never overrule a mark somebody set.
            </p>
          ) : null}
          {devices.some((d) => d.mode === 'push') ? (
            <p className="muted small">
              Branch machines:{' '}
              {push.applySeconds
                ? `their punches go onto the open month by themselves, ${push.applySeconds} seconds after the last one arrives - never into a month that is not open or is locked, and never over a mark somebody set.`
                : 'their punches are kept, and reach the grid when somebody presses Write the marks below.'}
              {push.lastApply
                ? ` Last time: ${push.lastApply.at?.slice(0, 16).replace('T', ' ')}, ${push.lastApply.error || push.lastApply.note || `${push.lastApply.written} marks written`}.`
                : ''}
            </p>
          ) : null}
          {data.lastRun ? (
            <p className="muted small">
              Last automatic run {data.lastRun.at?.slice(0, 16).replace('T', ' ')} —{' '}
              {data.lastRun.error
                ? <span className="warn">{data.lastRun.error}</span>
                : `${data.lastRun.added ?? 0} new punches${data.lastRun.note ? `, ${data.lastRun.note}` : ''}${
                    data.lastRun.written != null ? `, ${data.lastRun.written} marks written` : ''}`}
            </p>
          ) : null}

          {data.unknownIds?.length ? (
            <div className="note small">
              <p>
                <strong>{data.unknownIds.length} punch ID
                {data.unknownIds.length === 1 ? '' : 's'} nobody on the staff list carries.</strong>{' '}
                These punches cannot reach anybody&rsquo;s attendance until the number is put on a
                record. The readers hold no names at all, so this cannot be guessed at.
              </p>
              <p className="mono small">
                {data.unknownIds.slice(0, 20).map((r) => `${r.device_code} (${r.punches})`).join(', ')}
                {data.unknownIds.length > 20 ? ` … and ${data.unknownIds.length - 20} more` : ''}
              </p>
              {onGo ? (
                <button type="button" className="ghost" onClick={() => onGo('employees')}>
                  Match them in Employees →
                </button>
              ) : null}
            </div>
          ) : null}

          <h3 className="spaced">Put them on {period?.label || 'the month'}&rsquo;s grid</h3>
          <p className="muted small">
            This is the step that reaches a payslip, so look first. Leave, holidays, a weekly off
            worked and a day at home are never overruled by a punch — the clock times land, the
            mark stays.
          </p>
          <div className="row gap wrap">
            <button type="button" onClick={() => grid(true)} disabled={!!busy || !period}>
              Look first
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => grid(false)}
              disabled={!!busy || !preview || !period}
            >
              Write the marks
            </button>
          </div>

          {preview ? (
            <div className="note small">
              <p>
                {preview.collected?.toLocaleString('en-IN')} punches for this month,{' '}
                {preview.matchedPeople} people matched, {preview.days?.length || 0} days.
                {preview.keptMarks ? ` ${preview.keptMarks} marks somebody set were kept.` : ''}
                {offDaySentence(preview.offDays, preview.sundayHours)
                  ? ` Days off somebody clocked in on: ${offDaySentence(preview.offDays, preview.sundayHours)}`
                  : ''}
                {/* The same sentence the spool panel says, because the two
                    ends in one `applyPunches` and must not read as two rules. */}
                {preview.summary?.lunchFound ? (
                  <>
                    {' '}
                    <strong>{preview.summary.lunchFound} lunch break
                    {preview.summary.lunchFound === 1 ? '' : 's'} found</strong> (a gap of{' '}
                    {LUNCH_RULES.minMinutes}&ndash;{LUNCH_RULES.maxMinutes} minutes in the middle
                    of the day){' '}
                    {period?.lunch_paid === 1
                      ? '— recorded, and nothing deducted, because this month has the break inside the paid day.'
                      : '— and this month takes the break off the hours, so it is in the figures above.'}
                    {preview.lunchKept ? ` ${preview.lunchKept} typed lunches were left alone.` : ''}
                  </>
                ) : null}
              </p>
              {preview.unknownIds?.length ? (
                <p className="warn">
                  {preview.unknownIds.length} punch ID
                  {preview.unknownIds.length === 1 ? ' belongs' : 's belong'} to nobody in this month.
                </p>
              ) : null}
              {preview.dryRun ? <p className="muted">Nothing has been written yet.</p> : null}
            </div>
          ) : null}
        </>
      ) : devices.length ? (
        <p className="muted small">
          Nothing collected yet. Press <strong>Collect</strong> on a reader above.
        </p>
      ) : null}

      {busy ? <p className="muted small">{busy}</p> : null}
    </section>
  );
}

/**
 * What to type into the machine. Said in its own menu's words, because the
 * person doing it is standing at the machine with a phone in one hand.
 */
function PushSetup({ push }) {
  if (!push?.host) {
    return (
      <p className="warn-text small">
        The server does not know its own internet address yet ({push?.note || 'PUBLIC_URL is not set'}).
        Set <code>PUBLIC_URL=https://</code> followed by the address the HRMS is reached on, in the server&rsquo;s settings and
        restart it, then come back here.
      </p>
    );
  }
  /*
   * PUBLIC_URL can name an address that does not exist yet - hrms.booknfly.travel
   * did exactly that. A machine told to dial it never arrives and nothing on
   * this screen would say why, so the server looks the name up first. When it
   * does not exist, the address the office is on right now is the one to type.
   */
  const missing = push.resolves === false;
  const address = missing && push.here ? push.here : push.host;
  return (
    <div className="note small">
      {missing ? (
        <p className="warn-text">
          <strong>{push.host}</strong> does not exist on the internet yet, so a machine set to it
          never arrives.{' '}
          {push.here
            ? <>Type <strong>{push.here}</strong> instead - the address you are on now. Change it on the machine later, once {push.host} is set up in Cloudflare.</>
            : <>Open this screen from the address the office uses over the internet, and it will name that one here.</>}
        </p>
      ) : null}
      <p><strong>On the machine:</strong> Menu &rarr; Comm. &rarr; <strong>Cloud Server Setting</strong> (on some models <em>ADMS</em>):</p>
      <table className="kv">
        <tbody>
          <tr><th>Server mode</th><td>ADMS</td></tr>
          <tr><th>Enable domain name</th><td>ON</td></tr>
          <tr><th>Server address</th><td className="mono">{address}</td></tr>
          <tr><th>Server port</th><td className="mono">{push.https ? '443' : push.port}</td></tr>
          <tr><th>HTTPS</th><td>{push.https ? 'ON' : 'OFF'}</td></tr>
          <tr><th>Proxy server</th><td>OFF</td></tr>
        </tbody>
      </table>
      <p className="muted">
        Save, then restart the machine. Check its date and time first - a punch is filed at the
        machine&rsquo;s own clock. If the menu has no HTTPS option, use port <strong>80</strong>,
        and in Cloudflare turn off &ldquo;Always Use HTTPS&rdquo; for this address, or the machine
        is redirected and never arrives.
      </p>
      <p className="muted">
        Each person still needs their <strong>Punch ID</strong> (the number they are enrolled
        under on this machine) on their record in Employees. A number nobody carries is listed
        below and reaches nobody&rsquo;s attendance.
      </p>
    </div>
  );
}
