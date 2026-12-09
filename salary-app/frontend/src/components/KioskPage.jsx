import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, where } from './PunchNow.jsx';

/*
 * THE OFFICE'S SHARED PUNCH DEVICE (v2.67.0).
 *
 * One tablet at the gate. Somebody taps their name, types their four-digit
 * PIN, the front camera takes their photo, and the punch is filed - IN or OUT
 * worked out from what they already punched today. No face recognition: the
 * photo is kept beside the punch for a person to look at, and that is all.
 *
 * The honest limit, said on the screen as well: a PIN can be told to a friend.
 * The photo is what makes that visible afterwards; nothing here pretends to
 * stop it.
 *
 * It never shows anybody's punches but the person who just typed their PIN,
 * and only today's. After every punch, and after half a minute of nobody
 * touching it, it goes back to the list of names.
 */
const IDLE_MS = 30_000;
const DONE_MS = 4_000;

const hhmm = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
};
const todayWords = (d) => d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

async function call(url, options = {}) {
  const res = await fetch(url, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || 'Something went wrong. Try again.'), { status: res.status });
  return body;
}

export default function KioskPage({ token }) {
  const [info, setInfo] = useState(null);
  const [fatal, setFatal] = useState('');
  const [now, setNow] = useState(() => new Date());
  const [step, setStep] = useState('pick'); // pick | pin | camera | sending | done
  const [search, setSearch] = useState('');
  const [person, setPerson] = useState(null);
  const [pin, setPin] = useState('');
  const [check, setCheck] = useState(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);
  const point = useRef(null);
  const idle = useRef(null);

  const load = () =>
    call(`/api/kiosk/${encodeURIComponent(token)}`)
      .then((body) => {
        setInfo(body);
        setFatal('');
      })
      .catch((err) => setFatal(err.message));

  useEffect(() => {
    load();
    const reload = setInterval(load, 10 * 60_000); // a new joiner appears without anybody touching the tablet
    const tick = setInterval(() => setNow(new Date()), 1000);
    /* Where the tablet stands, if it will say. Kept beside each punch for the
       office to see; never required, because the device is the office's own. */
    const locate = () => where().then((r) => (point.current = r.point || point.current));
    locate();
    const relocate = setInterval(locate, 30 * 60_000);
    return () => {
      clearInterval(reload);
      clearInterval(tick);
      clearInterval(relocate);
    };
  }, [token]);

  const reset = () => {
    setStep('pick');
    setPerson(null);
    setPin('');
    setCheck(null);
    setError('');
    setDone(null);
    setSearch('');
  };

  /* Back to the names after half a minute untouched - a half-typed PIN must
     not sit there for the next person. The camera has its own way out. */
  useEffect(() => {
    clearTimeout(idle.current);
    if (step === 'pick' && !search) return undefined;
    if (step === 'sending') return undefined;
    idle.current = setTimeout(reset, step === 'done' ? DONE_MS : IDLE_MS);
    return () => clearTimeout(idle.current);
  }, [step, pin, search, error]);

  const people = useMemo(() => {
    const list = info?.people || [];
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return words.length
      ? list.filter((p) => words.every((w) => `${p.name} ${p.code}`.toLowerCase().includes(w)))
      : list;
  }, [info, search]);

  const pick = (p) => {
    setPerson(p);
    setPin('');
    setError(p.has_pin ? '' : 'You have no punch PIN yet. Ask the office for one.');
    setStep('pin');
  };

  const sendPin = async (value) => {
    setError('');
    try {
      const body = await call(`/api/kiosk/${encodeURIComponent(token)}/check`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ employee_id: person.id, pin: value }),
      });
      setCheck(body);
      setStep('camera');
    } catch (err) {
      setPin('');
      setError(err.message);
    }
  };

  const press = (digit) => {
    if (!person?.has_pin) return;
    const next = (pin + digit).slice(0, 4);
    setPin(next);
    if (next.length === 4) sendPin(next);
  };

  const taken = async (blob) => {
    setStep('sending');
    const form = new FormData();
    form.set('pass', check.pass);
    if (point.current) {
      form.set('lat', String(point.current.lat));
      form.set('lng', String(point.current.lng));
    }
    form.set('photo', blob, 'punch.jpg');
    try {
      const body = await call(`/api/kiosk/${encodeURIComponent(token)}/punch`, { method: 'POST', body: form });
      setDone(body);
      setStep('done');
    } catch (err) {
      setError(err.message);
      setStep('pin');
      setPin('');
    }
  };

  if (fatal) {
    return (
      <main className="kiosk">
        <div className="kiosk-card kiosk-fatal">
          <h1>Punch device</h1>
          <p>{fatal}</p>
          <button type="button" onClick={load}>Try again</button>
        </div>
      </main>
    );
  }
  if (!info) return <main className="kiosk"><p className="kiosk-muted">Opening…</p></main>;

  return (
    <main className="kiosk">
      <header className="kiosk-head">
        <div>
          <div className="kiosk-brand">{info.brand?.company || info.brand?.name || 'Attendance'}</div>
          <div className="kiosk-device">{info.device.name}</div>
        </div>
        <div className="kiosk-clock">
          <b>{now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })}</b>
          <span>{todayWords(now)}</span>
        </div>
      </header>

      {step === 'pick' ? (
        <section className="kiosk-card">
          <input
            className="kiosk-search"
            type="search"
            placeholder="Type your name to find it"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            autoComplete="off"
          />
          {people.length ? (
            <div className="kiosk-names">
              {people.map((p) => (
                <button key={p.id} type="button" className="kiosk-name" onClick={() => pick(p)}>
                  <b>{p.name}</b>
                  <span>{[p.code, p.designation].filter(Boolean).join(' · ') || ' '}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="kiosk-muted">
              {info.people.length ? 'Nobody by that name on this device.' : 'Nobody is set up on this device yet. Ask the office.'}
            </p>
          )}
          <p className="kiosk-foot">
            Tap your name, type your PIN, and look at the camera. Your photo is kept with the punch so the office can see
            who punched. Do not tell anybody your PIN.
          </p>
        </section>
      ) : null}

      {step === 'pin' ? (
        <section className="kiosk-card kiosk-pin">
          <h2>{person.name}</h2>
          <p className="kiosk-muted">Type your 4-digit PIN</p>
          <div className="kiosk-dots" aria-label={`${pin.length} of 4 digits typed`}>
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={i < pin.length ? 'on' : ''} />
            ))}
          </div>
          {error ? <div className="banner bad">{error}</div> : null}
          <div className="kiosk-pad">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <button key={d} type="button" onClick={() => press(d)} disabled={!person.has_pin}>
                {d}
              </button>
            ))}
            <button type="button" className="kiosk-pad-soft" onClick={reset}>
              Back
            </button>
            <button type="button" onClick={() => press('0')} disabled={!person.has_pin}>
              0
            </button>
            <button type="button" className="kiosk-pad-soft" onClick={() => setPin(pin.slice(0, -1))} disabled={!pin}>
              ⌫
            </button>
          </div>
        </section>
      ) : null}

      {step === 'camera' || step === 'sending' ? (
        <section className="kiosk-card">
          <h2>
            {person.name} — punch <span className={`kiosk-kind ${check.next}`}>{check.next === 'out' ? 'OUT' : 'IN'}</span>
          </h2>
          {step === 'sending' ? (
            <p className="kiosk-muted">Saving your punch…</p>
          ) : (
            <Camera onTaken={taken} onCancel={reset} />
          )}
        </section>
      ) : null}

      {step === 'done' && done ? (
        <section className={`kiosk-card kiosk-done ${done.kind}`}>
          <div className="kiosk-tick">✓</div>
          <h2>
            Punched {done.kind === 'out' ? 'OUT' : 'IN'} at {hhmm(done.at)}
          </h2>
          <p className="kiosk-big">{done.name}</p>
          {done.punches?.length ? (
            <p className="kiosk-muted">Today: {[...done.punches].sort((a, b) => String(a.at).localeCompare(String(b.at))).map((p) => `${p.kind === 'out' ? 'out' : 'in'} ${hhmm(p.at)}`).join(' · ')}</p>
          ) : null}
          <button type="button" onClick={reset}>
            Next person
          </button>
        </section>
      ) : null}
    </main>
  );
}
