import { useEffect, useRef, useState } from 'react';

import { localStamp } from '../../../shared/punchClock.js';

/*
 * THE TIME AS THE PHONE'S OWN CLOCK SHOWED IT.
 *
 * A punch's `at` is an ISO stamp, which is UTC. This used to cut the time
 * straight out of the string, so a punch at 10:27 in India read "Punched in
 * at 04:57" - five and a half hours early, on the one line somebody reads to
 * check the punch went in. The attendance itself was right (the roll-up reads
 * the stamp through getHours()); only this card was wrong. localStamp is the
 * one converter, and it runs here in the browser's own zone.
 */
const clock = (iso) => localStamp(iso).slice(11, 16);

/*
 * WHERE THEY ARE, AND IF NOT, WHY NOT.
 *
 * This used to resolve `null` for every failure alike, so the server's one
 * message came back for all of them: *"Allow location access and try again."*
 * That is right when somebody tapped Block, and it is ADVICE THEY CANNOT
 * FOLLOW when the page is open over plain http - a browser does not offer the
 * location API there at all, so there is nothing to allow and the punch can
 * never work. Somebody would tap it all morning.
 *
 * Only the phone knows which of the four it was, so it says.
 *
 * IT LIVES HERE, ONCE, because two screens can punch now - the personal link
 * and the staff portal - and two screens each working out their own advice is
 * exactly how two sets of advice come to exist. The bug above was fixed in
 * one place; a copy would have kept it in the other.
 */
export const where = () =>
  new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve({ point: null, problem: 'This browser cannot give a location at all.' });
      return;
    }
    if (window.isSecureContext === false) {
      resolve({
        point: null,
        problem:
          'This page is open over plain http, and a browser will only give a location over https. ' +
          'Open the link the office sent you — it starts with https:// — rather than an address with ' +
          'numbers in it.',
      });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          point: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy },
          problem: '',
        }),
      (err) =>
        resolve({
          point: null,
          problem:
            err && err.code === 1
              ? 'Location is blocked for this page. Allow it in the browser and tap again.'
              : err && err.code === 3
                ? 'Finding your location took too long. Step outside or near a window and tap again.'
                : 'Your phone could not find a location just now. Try again in a moment.',
        }),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  });

/*
 * THE CAMERA, for a punch that needs a photograph (v2.58.0).
 *
 * The phone's own FRONT camera, live, in the page - deliberately not a file
 * picker, which on most phones also offers the gallery, and a photo chosen
 * from yesterday is no photo at all. It is shrunk to 480 pixels wide before
 * it leaves the phone: a face is all it is for, and eighty of them a day add
 * up. The camera is switched off the moment the picture is taken or the
 * person cancels - a light left on is the first thing anybody complains about.
 */
export function Camera({ onTaken, onCancel }) {
  const video = useRef(null);
  const stream = useRef(null);
  const [problem, setProblem] = useState('');
  const [ready, setReady] = useState(false);

  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };

  useEffect(() => {
    let gone = false;
    (async () => {
      if (window.isSecureContext === false) {
        setProblem(
          'This page is open over plain http, and a browser will only open the camera over https. ' +
            'Open the link the office sent you — it starts with https://.'
        );
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setProblem('This browser cannot open the camera. Try Chrome on the phone.');
        return;
      }
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 } },
          audio: false,
        });
        if (gone) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        stream.current = s;
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play().catch(() => {});
        }
        setReady(true);
      } catch (err) {
        setProblem(
          err?.name === 'NotAllowedError'
            ? 'The camera is blocked for this page. Allow it in the browser and tap Punch again.'
            : err?.name === 'NotFoundError'
              ? 'This phone has no camera the page can use.'
              : 'The camera could not be opened. Close other apps using it and try again.'
        );
      }
    })();
    return () => {
      gone = true;
      stop();
    };
  }, []);

  const take = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const width = Math.min(480, v.videoWidth);
    const height = Math.round((width * v.videoHeight) / v.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(v, 0, 0, width, height);
    canvas.toBlob(
      (blob) => {
        stop();
        if (blob) onTaken(blob);
        else setProblem('The photo could not be taken. Tap Punch again.');
      },
      'image/jpeg',
      0.7
    );
  };

  return (
    <div className="punch-camera">
      {problem ? <div className="banner bad">{problem}</div> : null}
      {/* Mirrored on screen only, the way every selfie camera shows you. */}
      <video ref={video} playsInline muted className={ready ? '' : 'waiting'} />
      <div className="row">
        <button type="button" className="primary" disabled={!ready} onClick={take}>
          {ready ? 'Take photo and punch' : problem ? 'No camera' : 'Opening the camera…'}
        </button>
        <button
          type="button"
          onClick={() => {
            stop();
            onCancel();
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * ONE PUNCH BUTTON, used by both screens that have one.
 *
 * `post` is handed in because the two doors are different: the personal link
 * posts to `/api/punch/<token>/punch`, where the token says who they are, and
 * the staff portal posts to `/api/me/punch`, where the LOGIN does. What must
 * not differ is everything else - the location helper, which failure says
 * what, and the rule about whose message wins - so all of that is here.
 *
 * It renders nothing of its own about the business: a button, what happened,
 * and the punches of the day it was handed.
 */
export default function PunchNow({ settings, next, punches = [], post, onDone, heading = 'Today', place = null }) {
  const [busy, setBusy] = useState('');
  const [said, setSaid] = useState('');
  const [error, setError] = useState('');
  // Which way the punch is going while the camera is open; null when it is not.
  const [camera, setCamera] = useState(null);

  const enabled = !!settings?.enabled;
  const needsPhoto = !!settings?.photoRequired;

  const punch = (kind) => {
    setError('');
    setSaid('');
    if (needsPhoto) {
      setCamera(kind);
      return;
    }
    send(kind, null);
  };

  /*
   * The body goes as a form only when it carries a photo; without one it is
   * the JSON it always was. Each caller hands the body to its own door.
   */
  const send = async (kind, photo) => {
    setBusy('Finding where you are…');
    setError('');
    setSaid('');
    /* Declared out here so the catch below can still see it: the reason the
       location failed is the half of the message only the phone knows. */
    let problem = '';
    try {
      const found = await where();
      problem = found.problem;
      setBusy('Recording…');
      const fields = { kind, ...(found.point || {}) };
      let payload = fields;
      if (photo) {
        payload = new FormData();
        for (const [key, value] of Object.entries(fields)) payload.set(key, String(value));
        payload.set('photo', photo, 'punch.jpg');
      }
      const body = await post(payload);
      setSaid(`${kind === 'in' ? 'Punched in' : 'Punched out'} at ${clock(body.at)} — ${body.where}`);
      await onDone?.();
    } catch (err) {
      /*
       * The server decides whether to refuse; the phone says WHY there was no
       * location. Where the refusal is about the location and we know the
       * reason, ours is the specific one, so it is the one shown.
       */
      const message = err?.message || 'Could not record that';
      setError(problem && /location/i.test(message) ? problem : message);
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="punch-now">
      {!enabled ? (
        <div className="banner">
          Punching from a phone is switched off. Ask the office to turn it on.
        </div>
      ) : null}

      {said ? <div className="banner good">{said}</div> : null}
      {error ? <div className="banner bad">{error}</div> : null}

      {camera ? (
        <Camera
          onTaken={(blob) => {
            const kind = camera;
            setCamera(null);
            send(kind, blob);
          }}
          onCancel={() => setCamera(null)}
        />
      ) : (
        <button
          className="primary punch-button"
          disabled={!enabled || !!busy}
          onClick={() => punch(next === 'out' ? 'out' : 'in')}
        >
          {busy || (next === 'out' ? 'Punch OUT' : 'Punch IN')}
        </button>
      )}
      <p className="note" style={{ textAlign: 'center' }}>
        {needsPhoto
          ? 'A photo and your location are recorded with each punch.'
          : settings?.requireLocation
            ? 'Your location is recorded with each punch.'
            : 'Location is recorded when you allow it.'}
      </p>
      {/* Where this person is expected - said beside the button, so somebody
          put in the wrong branch is noticed by the one person who would. */}
      {place?.company ? (
        <p className="note punch-place" style={{ textAlign: 'center' }}>
          {place.company}
          {place.branch ? ` · ${place.branch}` : ''}
          {place.offices?.length ? ` — punches count at ${place.offices.join(', ')}` : ''}
        </p>
      ) : null}

      <h3>{heading}</h3>
      {punches.length ? (
        <ul className="jobs">
          {punches
            .slice()
            .reverse()
            .map((p) => (
              <li key={p.id}>
                <strong>{p.kind === 'in' ? 'In' : 'Out'}</strong> at {clock(p.at)}
                <div className="muted small">{p.note}</div>
              </li>
            ))}
        </ul>
      ) : (
        <p className="note">Nothing punched yet today.</p>
      )}
    </div>
  );
}
