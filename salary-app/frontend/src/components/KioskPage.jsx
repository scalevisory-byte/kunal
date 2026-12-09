import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, where } from './PunchNow.jsx';
import { loadFaceEngine, readFace, readFaceFromBlob } from '../faceEngine.js';
import { BLINK, LIVENESS, blinkFrame, isFront, isOpenAgain, isShut, pickChallenge, sameSpot, turnedAsAsked } from '../../../shared/liveness.js';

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
 * FACE RECOGNITION (v2.68.0), where the office has switched it on for this
 * device: "Punch with my face" reads the face, the SERVER says whose it is -
 * only when it is close and clearly ahead of anybody else - and the person
 * still taps "Yes, that is me". Not recognised means name and PIN, never a
 * guess. A face is only ever saved when the person says yes straight after
 * typing their own PIN. Before a face is named the person must turn their head
 * the way the tablet asks (v2.69.0) - a printed photo cannot. A video played on
 * a phone could, if it turned the right way; the kept photo stands behind that.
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
  const [step, setStep] = useState('pick'); // pick | pin | camera | face | confirm | sending | done
  const [search, setSearch] = useState('');
  const [person, setPerson] = useState(null);
  const [pin, setPin] = useState('');
  const [check, setCheck] = useState(null);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);
  const [notice, setNotice] = useState('');
  const [seen, setSeen] = useState(null); // { match, pass, next, distance, blob, url }
  const [enrolled, setEnrolled] = useState('');
  const point = useRef(null);
  const idle = useRef(null);

  const load = () =>
    call(`/api/kiosk/${encodeURIComponent(token)}`)
      .then((body) => {
        setInfo(body);
        setFatal('');
        // Start fetching the models now, so the first face is not a long wait.
        if (body.device?.face) loadFaceEngine().catch(() => {});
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
    setEnrolled('');
    setSeen((old) => {
      if (old?.url) URL.revokeObjectURL(old.url);
      return null;
    });
  };
  /* Back to the names with a line saying why - "not recognised" must never
     read as "you have been refused". */
  const backToNames = (why) => {
    reset();
    setNotice(why);
  };

  /* Back to the names after half a minute untouched - a half-typed PIN must
     not sit there for the next person. The camera has its own way out. */
  useEffect(() => {
    clearTimeout(idle.current);
    if (step === 'pick' && !search) return undefined;
    if (step === 'sending' || step === 'face') return undefined;
    const wait = step === 'done' ? (done?.enrol && !enrolled ? IDLE_MS : DONE_MS) : IDLE_MS;
    idle.current = setTimeout(() => {
      reset();
      setNotice('');
    }, wait);
    return () => clearTimeout(idle.current);
  }, [step, pin, search, error, done, enrolled]);

  /* The notice under the names goes after a while on its own. */
  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(''), 12_000);
    return () => clearTimeout(t);
  }, [notice]);

  const people = useMemo(() => {
    const list = info?.people || [];
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return words.length
      ? list.filter((p) => words.every((w) => `${p.name} ${p.code}`.toLowerCase().includes(w)))
      : list;
  }, [info, search]);

  const pick = (p) => {
    setNotice('');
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

  const send = async (pass, blob, descriptor = null) => {
    setStep('sending');
    const form = new FormData();
    form.set('pass', pass);
    if (descriptor) form.set('descriptor', JSON.stringify(descriptor));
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
      if (person) {
        setError(err.message);
        setStep('pin');
        setPin('');
      } else {
        backToNames(err.message);
      }
    }
  };

  /* The PIN path. On a face device the photo just taken is also read, so the
     person can be offered "remember my face" - the face saved is the one in
     the photo filed with this punch. Best effort: a face that cannot be read
     still punches. */
  const taken = async (blob) => {
    let descriptor = null;
    if (info.device.face) {
      setStep('sending');
      try {
        descriptor = (await Promise.race([readFaceFromBlob(blob), new Promise((r) => setTimeout(() => r(null), 8000))]))?.descriptor || null;
      } catch {
        descriptor = null;
      }
    }
    send(check.pass, blob, descriptor);
  };

  const recognised = (found) => {
    setSeen({ ...found, url: URL.createObjectURL(found.blob) });
    setStep('confirm');
  };

  const enrol = async () => {
    try {
      const body = await call(`/api/kiosk/${encodeURIComponent(token)}/enrol`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enrol: done.enrol }),
      });
      setEnrolled(`Saved. Next time, tap “Punch with my face”. (${body.face_samples} of 5 looks saved)`);
    } catch (err) {
      setEnrolled(err.message);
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
          {info.device.face ? (
            <button type="button" className="primary kiosk-face-go" onClick={() => { setNotice(''); setStep('face'); }}>
              Punch with my face
            </button>
          ) : null}
          {notice ? <div className="banner">{notice}</div> : null}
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
            {info.device.face
              ? 'Look at the camera, or tap your name and type your PIN. Your photo is kept with every punch so the office can see who punched. Do not tell anybody your PIN.'
              : 'Tap your name, type your PIN, and look at the camera. Your photo is kept with the punch so the office can see who punched. Do not tell anybody your PIN.'}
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

      {step === 'face' ? (
        <section className="kiosk-card">
          <h2>Look at the camera</h2>
          <FaceScan
            token={token}
            blink={info.device.blink !== false}
            onFound={recognised}
            onGiveUp={(why) => backToNames(why)}
          />
        </section>
      ) : null}

      {step === 'confirm' && seen ? (
        <section className="kiosk-card kiosk-confirm">
          <img src={seen.url} alt="" className="kiosk-shot" />
          <div className="kiosk-confirm-text">
            <p className="kiosk-muted">Is this you?</p>
            <p className="kiosk-big">{seen.match.name}</p>
            {seen.match.designation ? <p className="kiosk-muted">{seen.match.designation}</p> : null}
            <div className="kiosk-confirm-buttons">
              <button type="button" className="primary" onClick={() => send(seen.pass, seen.blob)}>
                Yes, punch {seen.next === 'out' ? 'OUT' : 'IN'}
              </button>
              <button type="button" onClick={() => backToNames('Tap your name and type your PIN.')}>
                Not me
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {(step === 'camera' || step === 'sending') && person ? (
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

      {step === 'sending' && !person ? (
        <section className="kiosk-card">
          <p className="kiosk-muted">Saving your punch…</p>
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
          {done.enrol && info.device.face ? (
            <div className="kiosk-enrol">
              {enrolled ? (
                <p>{enrolled}</p>
              ) : (
                <>
                  <p>
                    <strong>Punch with your face next time?</strong> The tablet keeps a set of numbers worked out from
                    your face (not the photo), only to suggest your name here. The office can delete it whenever you ask,
                    and it goes when you leave.
                  </p>
                  <button type="button" className="primary" onClick={enrol}>
                    Yes, remember my face
                  </button>
                </>
              )}
            </div>
          ) : null}
          <button type="button" onClick={() => { reset(); setNotice(''); }}>
            Next person
          </button>
        </section>
      ) : null}
    </main>
  );
}

/**
 * The camera: a face looking straight at it, then (on a device that asks for
 * it) the eyes closed and opened, then a head turned the way it was asked
 * (shared/liveness.js), and only then is the face sent to the server to be
 * named. A printed photo cannot pass the turn - tilting paper
 * squeezes it but never moves the nose against the eyes. It never picks a
 * name itself; anything it cannot confirm sends the person to name and PIN.
 */
function FaceScan({ token, blink: wantBlink, onFound, onGiveUp }) {
  const video = useRef(null);
  const [status, setStatus] = useState('Getting face recognition ready…');
  const [ask, setAsk] = useState(null); // 'left' | 'right' | 'blink' while waiting

  useEffect(() => {
    let gone = false;
    let stream = null;
    const stop = () => stream?.getTracks().forEach((t) => t.stop());
    const quit = (why) => {
      stop();
      if (!gone) onGiveUp(why);
    };
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    const frame = (v) => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(480, v.videoWidth);
      canvas.height = Math.round((canvas.width * v.videoHeight) / v.videoWidth);
      canvas.getContext('2d').drawImage(v, 0, 0, canvas.width, canvas.height);
      return new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.7));
    };
    (async () => {
      if (window.isSecureContext === false) return quit('The camera only opens over https. Tap your name and type your PIN.');
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 } }, audio: false });
        if (gone) return stop();
        video.current.srcObject = stream;
        await video.current.play().catch(() => {});
      } catch {
        return quit('The camera could not be opened. Tap your name and type your PIN.');
      }
      try {
        await loadFaceEngine();
      } catch {
        return quit('Face recognition could not start on this tablet. Tap your name and type your PIN.');
      }
      let misses = 0;
      let turnsFailed = 0;
      let blinksFailed = 0;
      const started = Date.now();
      while (!gone) {
        if (Date.now() - started > 40_000) return quit('No face was confirmed. Tap your name and type your PIN.');
        /* 1. Straight at the camera - this is the face that is named and the
              photo that is kept. */
        setAsk(null);
        setStatus('Look straight at the camera');
        const v = video.current;
        const front = v && v.videoWidth ? await readFace(v, { patches: wantBlink }).catch(() => null) : null;
        if (gone) return;
        if (!front || !isFront(front.yaw) || (wantBlink && !front.patches)) {
          await pause(300);
          continue;
        }
        const blob = await frame(v);
        /* 2. The blink: the eyes shut and open again, measured against the
              open eyes of the picture just taken. */
        let blinked = null;
        if (wantBlink) {
          setAsk('blink');
          setStatus('');
          const blinkUntil = Date.now() + BLINK.seconds * 1000;
          let shut = null;
          while (!gone && Date.now() < blinkUntil) {
            const seen = await readFace(video.current, { descriptor: false, minSize: 70, patches: true }).catch(() => null);
            if (seen && seen.patches && sameSpot(front.box, seen.box)) {
              const f = blinkFrame(front.patches, seen.patches);
              if (!shut && isShut(f)) shut = f;
              else if (shut && isOpenAgain(f)) {
                blinked = { closed: shut, reopened: f };
                break;
              }
            }
            await pause(60);
          }
          if (gone) return;
          setAsk(null);
          if (!blinked) {
            blinksFailed += 1;
            if (blinksFailed >= 2) return quit('The tablet could not see your eyes close and open. Tap your name and type your PIN.');
            setStatus('Not seen - try once more');
            await pause(1200);
            continue;
          }
        }
        /* 3. The turn, a fresh direction each time. */
        const challenge = pickChallenge();
        setAsk(challenge);
        setStatus('');
        const until = Date.now() + LIVENESS.seconds * 1000;
        let turned = null;
        while (!gone && Date.now() < until) {
          const seen = await readFace(video.current, { descriptor: false, minSize: 70 }).catch(() => null);
          if (seen && sameSpot(front.box, seen.box) && turnedAsAsked(challenge, seen.yaw)) {
            turned = seen;
            break;
          }
          await pause(150);
        }
        if (gone) return;
        setAsk(null);
        if (!turned) {
          turnsFailed += 1;
          if (turnsFailed >= 2) return quit('The tablet could not see your head turn. Tap your name and type your PIN.');
          setStatus('Not seen - try once more');
          await pause(1200);
          continue;
        }
        /* 4. Only now is the face sent to be named. */
        setStatus('Checking…');
        try {
          const res = await call(`/api/kiosk/${encodeURIComponent(token)}/identify`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              descriptor: front.descriptor,
              live: { challenge, front_yaw: front.yaw, turn_yaw: turned.yaw, ...(blinked ? { blink: blinked } : {}) },
            }),
          });
          if (gone) return;
          if (res.match && blob) {
            stop();
            onFound({ match: res.match, pass: res.pass, next: res.next, distance: res.distance, blob });
            return;
          }
          misses += 1;
          if (misses >= 2) {
            return quit(
              res.why === 'nobody'
                ? 'Nobody has saved their face on this tablet yet. Tap your name and type your PIN - it will offer to remember you.'
                : 'Not recognised. Tap your name and type your PIN.'
            );
          }
          setStatus('Not recognised - once more');
          await pause(1200);
        } catch (err) {
          return quit(err.message);
        }
      }
    })();
    return () => {
      gone = true;
      stop();
    };
  }, [token, wantBlink]);

  return (
    <div className="punch-camera">
      <video ref={video} playsInline muted />
      {ask === 'blink' ? (
        <p className="kiosk-turn blink">Close your eyes, then open them</p>
      ) : ask ? (
        <p className={`kiosk-turn ${ask}`}>
          {ask === 'left' ? '← ' : ''}Turn your head slowly to your {ask === 'left' ? 'LEFT' : 'RIGHT'}
          {ask === 'right' ? ' →' : ''}
        </p>
      ) : (
        <p className="kiosk-muted">{status}</p>
      )}
      <div className="row">
        <button type="button" onClick={() => onGiveUp('')}>
          Use my name and PIN instead
        </button>
      </div>
    </div>
  );
}
