import { useEffect, useRef, useState } from 'react';
import { codeFromScan } from '../../../../shared/scanCode.js';

/**
 * SCANNING A STICKER WITH THE PHONE'S CAMERA (v2.55.0).
 *
 * Dinesh picked "phone QR-scan screen". A USB barcode gun already worked -
 * it types the code and presses Enter - but nobody walks the floor with one.
 *
 * The camera is read by the browser's own BarcodeDetector (Chrome on Android
 * has it; it reads both the QR and the Code 128 sticker). No library, no
 * upload: the picture never leaves the phone, only the code that was read.
 *
 * Where the browser has no detector - most desktop browsers, and the iPhone -
 * or the page is not on https (a browser gives no camera to plain http), it
 * says so in one line and the box beneath still takes a typed code, so the
 * screen never dead-ends.
 *
 * `continuous` keeps scanning after each read (a stock-take walk); otherwise
 * it closes on the first code (finding one asset).
 */
const FORMATS = ['qr_code', 'code_128'];

export default function ScanAsset({ onCode, continuous = false, label = 'Scan with the camera' }) {
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState('');
  const [last, setLast] = useState('');
  const [typed, setTyped] = useState('');
  const video = useRef(null);
  const stream = useRef(null);
  const recent = useRef({ code: '', at: 0 });

  const stop = () => {
    stream.current?.getTracks?.().forEach((t) => t.stop());
    stream.current = null;
  };

  const take = async (raw) => {
    const code = codeFromScan(raw);
    if (!code) return;
    const now = Date.now();
    // The same sticker sits in front of the lens for a second or two.
    if (recent.current.code === code && now - recent.current.at < 3000) return;
    recent.current = { code, at: now };
    setLast(code);
    if (navigator.vibrate) navigator.vibrate(60);
    if (!continuous) {
      stop();
      setOpen(false);
    }
    await onCode(code);
  };

  useEffect(() => {
    if (!open) return undefined;
    let off = false;
    let timer = null;
    setProblem('');
    (async () => {
      if (!window.isSecureContext) {
        setProblem('The camera only works when this page is opened over https. Type the code below instead.');
        return;
      }
      if (!('BarcodeDetector' in window)) {
        setProblem('This browser cannot read a sticker with the camera — Chrome on an Android phone can. Type the code below instead.');
        return;
      }
      let detector;
      try {
        const supported = (await window.BarcodeDetector.getSupportedFormats?.()) || FORMATS;
        detector = new window.BarcodeDetector({ formats: FORMATS.filter((f) => supported.includes(f)) });
      } catch {
        setProblem('This browser cannot read stickers. Type the code below instead.');
        return;
      }
      try {
        stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      } catch {
        setProblem('The camera was not allowed. Allow it in the browser and press Scan again, or type the code below.');
        return;
      }
      if (off) return stop();
      video.current.srcObject = stream.current;
      await video.current.play().catch(() => {});
      const look = async () => {
        if (off) return;
        try {
          const found = await detector.detect(video.current);
          if (found?.length) await take(found[0].rawValue);
        } catch {
          /* a frame that could not be read is not a fault - try the next */
        }
        if (!off) timer = setTimeout(look, 250);
      };
      look();
    })();
    return () => {
      off = true;
      clearTimeout(timer);
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <>
      <button type="button" className="scan-btn" onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && (
        <div className="modal-backdrop scan-backdrop" onClick={() => setOpen(false)}>
          <div className="modal scan-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Scan a sticker">
            <header className="scan-head">
              <strong>Point the camera at the sticker</strong>
              <button type="button" className="ghost" onClick={() => setOpen(false)}>Close</button>
            </header>
            {problem ? <p className="muted small">{problem}</p> : <video ref={video} className="scan-video" playsInline muted />}
            {last && <p className="small scan-last">Read: <strong>{last}</strong></p>}
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                const v = typed;
                setTyped('');
                take(v);
              }}
            >
              <input
                className="grow"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="or type the code — BPL-LAP-014"
                autoCapitalize="characters"
              />
              <button type="submit" className="primary">Go</button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
