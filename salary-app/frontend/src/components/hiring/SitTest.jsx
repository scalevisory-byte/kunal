import { useEffect, useRef, useState } from 'react';
import { BrandName } from '../../brand.js';
import { api } from '../../api.js';

/**
 * The page a candidate sits a test on.
 *
 * No password: the token in their link is the whole of their identity, and it
 * reaches exactly one attempt. Nothing on this page sends a candidate id, a
 * paper id or a question id that the server did not give it.
 *
 * What is NOT here matters more than what is. The payload carries no right
 * answers and no per-question marks - that is enforced on the server by
 * forCandidate(), not by this page choosing not to render them. A page is not
 * a place to keep a secret.
 */

const mmss = (seconds) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

/*
 * Keep the answers through a refresh.
 *
 * A phone reloads a page for its own reasons, and with one question at a time
 * the candidate had no way back: the answers lived only in memory, so a
 * hiccup put them on question one with nothing recorded while the paper's
 * clock carried on draining. They get one attempt; losing it to a reload is
 * not a judgement about them.
 *
 * sessionStorage, keyed by the token, wrapped in try/catch — a private window
 * throws on merely touching it, and a convenience must never take the test
 * down. If it comes back empty, the test simply starts from where it would
 * have anyway.
 */
const keep = (token, value) => {
  try {
    sessionStorage.setItem(`sit-${token}`, JSON.stringify(value));
  } catch {
    /* no storage — the test still works, it just cannot survive a reload */
  }
};

const recall = (token) => {
  try {
    return JSON.parse(sessionStorage.getItem(`sit-${token}`) || 'null');
  } catch {
    return null;
  }
};

export default function SitTest({ token }) {
  const [paper, setPaper] = useState(null);
  const [error, setError] = useState('');
  const [answers, setAnswers] = useState(() => recall(token)?.answers || {});
  const [left, setLeft] = useState(null);
  const [done, setDone] = useState(null);
  const [sending, setSending] = useState(false);
  /* One at a time: which question is on screen, and its own clock. */
  const [at, setAt] = useState(() => recall(token)?.at || 0);
  const [qLeft, setQLeft] = useState(null);
  /* How many times they left the page, and whether they just came back. */
  const [leftCount, setLeftCount] = useState(0);
  const [justBack, setJustBack] = useState(false);
  const [awaySeconds, setAwaySeconds] = useState(0);
  const [pasteTries, setPasteTries] = useState(0);
  /*
   * Seconds spent on each question.
   *
   * His results screen reads "avg 10s/Q" and flags "11 answers under 2s" -
   * somebody clicking through without reading. It is a FLAG, not a verdict:
   * a fast answer can be a known answer, and the office decides.
   */
  const timesRef = useRef({});
  // The submit has to be reachable from the timer without re-running it every
  // tick, and a double submit must be impossible even if both fire at once.
  const sent = useRef(false);
  const answersRef = useRef({});
  const leftRef = useRef(0);

  useEffect(() => {
    api.public
      .get(`/sit/${token}`)
      .then((got) => {
        if (got.done) setDone(got);
        else {
          setPaper(got);
          /* Not started: there is no clock yet and no questions to count. */
          if (got.started) setLeft(got.seconds_left);
        }
      })
      .catch((err) => setError(err.message || 'This test link does not work.'));
  }, [token]);

  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  useEffect(() => {
    leftRef.current = leftCount;
  }, [leftCount]);

  const awayRef = useRef(0);
  const pasteRef = useRef(0);
  useEffect(() => {
    awayRef.current = awaySeconds;
  }, [awaySeconds]);
  useEffect(() => {
    pasteRef.current = pasteTries;
  }, [pasteTries]);

  /* Written on every change, so a reload picks up where they were. */
  useEffect(() => {
    if (!done) keep(token, { answers, at });
  }, [answers, at, done, token]);

  const submit = async (auto = false) => {
    if (sent.current) return;
    sent.current = true;
    setSending(true);
    try {
      const out = await api.public.post(`/sit/${token}`, {
        answers: answersRef.current,
        auto,
        left_count: leftRef.current,
        away_seconds: awayRef.current,
        paste_tries: pasteRef.current,
        times: timesRef.current,
      });
      setDone({ done: true, ...out, just_finished: true, auto });
      try {
        sessionStorage.removeItem(`sit-${token}`);
      } catch {
        /* nothing to clear */
      }
    } catch (err) {
      sent.current = false;
      setError(err.message || 'That did not send. Try again.');
    } finally {
      setSending(false);
    }
  };

  /*
   * Starting is a press, not a page load.
   *
   * The clock used to begin the moment the link opened, so tapping it on a
   * bus to see what it was spent the whole paper. The questions are not even
   * sent until this call, so they cannot be read ahead of the time.
   */
  const start = async () => {
    setSending(true);
    try {
      const got = await api.public.post(`/sit/${token}/start`, {});
      setPaper(got);
      setLeft(got.seconds_left);
    } catch (err) {
      setError(err.message || 'That did not start. Try again.');
    } finally {
      setSending(false);
    }
  };

  /*
   * Leaving the test is RECORDED, never punished.
   *
   * His ZYNTA test says "time per question, tab switches and copy/paste are
   * recorded" and shows a red line when somebody comes back. That is the
   * right shape and the same one this app already uses for a punch outside
   * the office fence: note it, show it, let the person carry on. Blocking
   * would fail somebody whose phone rang.
   *
   * It counts, it does not accuse - the office sees a number beside the
   * score and decides what it is worth.
   */
  /*
   * Leaving the test, and how long for.
   *
   * His ZYNTA spec counts BOTH a tab switch and the window losing focus, and
   * records the seconds away - "2x left the test (35s away)" reads very
   * differently from "2x left the test" when one was three seconds and the
   * other was five minutes.
   *
   * It is RECORDED, NEVER REFUSED. A phone rings. Blocking fails the honest
   * candidate and barely inconveniences anybody else.
   */
  const awayAt = useRef(null);

  useEffect(() => {
    if (!paper?.started || done) return undefined;

    const left = () => {
      if (awayAt.current !== null) return; // already counted this one
      awayAt.current = Date.now();
      setLeftCount((n) => n + 1);
    };
    const back = () => {
      if (awayAt.current === null) return;
      const secs = Math.round((Date.now() - awayAt.current) / 1000);
      awayAt.current = null;
      setAwaySeconds((n) => n + Math.max(1, secs));
      setJustBack(true);
    };
    const onVisibility = () => (document.visibilityState === 'hidden' ? left() : back());

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', left);
    window.addEventListener('focus', back);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', left);
      window.removeEventListener('focus', back);
    };
  }, [paper?.started, done]);

  /*
   * Copying a question out, counted.
   *
   * Blocked AND counted, per his spec: blocking alone teaches somebody to
   * screenshot instead and tells the office nothing, and counting alone
   * makes it trivial. Neither stops a second phone, which is why the office
   * screen says these are a reason to ring somebody back, not proof.
   */
  useEffect(() => {
    if (!paper?.started || done) return undefined;
    const stop = (e) => {
      e.preventDefault();
      setPasteTries((n) => n + 1);
    };
    const area = document;
    for (const kind of ['copy', 'cut', 'paste', 'contextmenu']) {
      area.addEventListener(kind, stop);
    }
    return () => {
      for (const kind of ['copy', 'cut', 'paste', 'contextmenu']) {
        area.removeEventListener(kind, stop);
      }
    };
  }, [paper?.started, done]);

  /* Closing the tab mid-test warns first — the attempt is theirs and one. */
  useEffect(() => {
    if (!paper?.started || done) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [paper?.started, done]);

  const one = !!paper?.one_at_a_time;
  const perQuestion = Number(paper?.seconds_per_question) || 30;

  /*
   * Move to the next question, or finish.
   *
   * `atRef` carries the position into the timer without re-arming it on every
   * tick, the same reason `answersRef` exists: a setTimeout closes over the
   * value it was created with, and a stale one would park the test on one
   * question for ever.
   */
  const atRef = useRef(0);
  useEffect(() => {
    atRef.current = at;
  }, [at]);

  /* The countdown, where the timer can read it without re-arming. */
  const qLeftRef = useRef(null);
  useEffect(() => {
    qLeftRef.current = qLeft;
  }, [qLeft]);

  const next = () => {
    if (!paper) return;
    /* Bank the time this question took before moving off it. */
    const q = paper.questions[atRef.current];
    if (q && timesRef.current[q.id] === undefined) {
      timesRef.current[q.id] = Math.max(0, perQuestion - (qLeftRef.current ?? 0));
    }
    if (atRef.current + 1 >= paper.questions.length) {
      submit(false);
      return;
    }
    setAt((n) => n + 1);
    setQLeft(perQuestion);
    setJustBack(false);
  };

  /* The first question's clock starts once the paper is on screen. */
  useEffect(() => {
    if (one && qLeft === null) setQLeft(perQuestion);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [one]);

  /*
   * The per-question clock.
   *
   * IT PACES, IT DOES NOT ENFORCE. The whole paper is delivered at once and
   * this counts down in the browser, so a determined person could stop it.
   * What is actually checked is the server's own total, from its own start
   * time — stated in the office panel rather than left implied, because
   * believing in a limit nobody checks is worse than knowing its shape.
   *
   * Running out is a SKIP, never a wrong answer: an unanswered question
   * scores nought and costs nothing, which is the rule marking has always
   * followed.
   */
  useEffect(() => {
    if (!one || qLeft === null || done || sent.current) return undefined;
    if (qLeft <= 0) {
      next();
      return undefined;
    }
    const t = setTimeout(() => setQLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qLeft, one, done]);

  /*
   * The countdown, and what it is for.
   *
   * It runs off the SERVER's seconds_left, counted down locally so the number
   * moves. It does not decide anything: the server marks a late paper and
   * flags it, so a candidate whose machine clock is wrong, or who closed the
   * laptop, is not silently failed by this timer. Reaching zero submits what
   * they have rather than losing it.
   */
  useEffect(() => {
    if (left === null || done) return undefined;
    if (left <= 0) {
      submit(true);
      return undefined;
    }
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left, done]);

  if (error && !paper) {
    return (
      <div className="sit-page">
        <div className="sit-card">
          <h1><BrandName /></h1>
          <p className="banner bad">{error}</p>
          <p className="muted small">
            If you were sent this link by our office, please tell them it is not opening.
          </p>
        </div>
      </div>
    );
  }

  if (done) {
    return (
      <div className="sit-page">
        <div className="sit-card">
          <h1><BrandName /></h1>
          <h2>{done.just_finished ? 'Thank you — your test has been sent.' : 'This test is finished.'}</h2>

          {/*
            * Their score, shown back.
            *
            * His spec says to: a candidate who sat a test and is told
            * nothing assumes the worst, and the office gets a phone call
            * instead. WHICH answers were wrong is never shown — the same
            * paper is drawn for the next person.
            */}
          {done.total ? (
            <p className="sit-score">
              <strong>
                {done.score} / {done.total}
              </strong>
              <span className={done.passed ? 'tag published' : 'tag'}>
                {done.percentage}%{done.passed === null ? '' : done.passed ? ' · Qualified' : ''}
              </span>
            </p>
          ) : null}
          {/*
            * WHEN it was sent, on the page itself.
            *
            * Without it, reopening a spent link looks exactly like a fresh
            * failure. Dinesh reopened one of his several times over an
            * afternoon and read it as the test breaking again each time; a
            * candidate who taps an old WhatsApp link deserves the same
            * answer. A date turns "something went wrong" into "this already
            * happened, on Sunday evening".
            */}
          {done.submitted_at ? (
            <p className="muted small">
              {done.just_finished ? 'Sent' : 'It was sent'} on{' '}
              {new Date(
                /* SQLite stores "YYYY-MM-DD HH:MM:SS" in UTC with no zone. */
                `${String(done.submitted_at).replace(' ', 'T')}${
                  /[Z+]/.test(done.submitted_at) ? '' : 'Z'
                }`
              ).toLocaleString('en-IN', {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
              .
            </p>
          ) : null}
          {done.auto ? (
            <p className="muted small">The time ran out, so your answers were sent automatically.</p>
          ) : null}
          <p className="muted">
            Our office will be in touch. You do not need to do anything else.
          </p>
        </div>
      </div>
    );
  }

  if (!paper) return <div className="sit-page"><div className="sit-card">Loading…</div></div>;

  /*
   * The start screen.
   *
   * It says what they are about to do BEFORE the clock exists: how many
   * questions, how long, and — when it is one at a time — that there is no
   * going back, which is the thing somebody needs to know in advance rather
   * than discover on question two.
   */
  if (!paper.started) {
    return (
      <div className="sit-page">
        <div className="sit-card">
          <header className="sit-head">
            <div>
              <h1><BrandName /></h1>
              <p className="muted small">
                {paper.paper} · {paper.name}
              </p>
            </div>
          </header>

          <h2 style={{ margin: '0.6rem 0 0.3rem' }}>Before you begin</h2>
          <ul className="sit-rules">
            <li>
              <strong>{paper.question_count} questions</strong> in{' '}
              <strong>{paper.duration_minutes} minutes</strong>.
            </li>
            {paper.one_at_a_time ? (
              <>
                <li>
                  One question at a time. Each gets{' '}
                  <strong>{paper.seconds_per_question} seconds</strong> — when they run out the
                  next one comes up by itself.
                </li>
                <li>
                  <strong>You cannot go back</strong> to a question once it has passed.
                </li>
              </>
            ) : (
              <li>You can change an answer until you send the test.</li>
            )}
            <li>Leaving a question blank costs you nothing extra.</li>
            <li>
              <strong>The clock starts when you press the button below</strong>, so do this when
              you have the time free. Do it in one sitting.
            </li>
          </ul>

          {paper.instructions ? <p className="sit-note">{paper.instructions}</p> : null}
          {error ? <p className="banner bad">{error}</p> : null}

          <footer className="sit-foot">
            <span className="muted small">Nothing has started yet.</span>
            <button className="primary" disabled={sending} onClick={start}>
              {sending ? 'Starting…' : 'Start the test'}
            </button>
          </footer>
        </div>
      </div>
    );
  }

  const answered = Object.keys(answers).length;
  const low = left !== null && left <= 60;

  return (
    <div className="sit-page">
      <div className="sit-card">
        <header className="sit-head">
          <div>
            <h1><BrandName /></h1>
            <p className="muted small">
              {paper.paper} · {paper.name}
            </p>
          </div>
          {/*
            * In one-at-a-time the big number is THIS question's seconds —
            * that is the clock the candidate is racing. The whole-paper time
            * stays underneath, smaller, because it is still what decides
            * whether the paper came back in time.
            */}
          <div className={low ? 'sit-clock low' : 'sit-clock'}>
            {left === null ? '' : mmss(left)}
            <span className="muted small">
              {one
                ? 'left in all'
                : `${answered} of ${paper.questions.length} answered`}
            </span>
          </div>
        </header>

        {paper.instructions && !one ? <p className="sit-note">{paper.instructions}</p> : null}

        {one ? (
          /*
            * One question at a time, each with its own clock.
            *
            * Dinesh: *"ek bar me ek question hi dikega / uska time khatm hone
            * k bad turant dusra question aa jeyaga"* — the way his ZYNTA test
            * already works.
            *
            * THERE IS NO GOING BACK, and that is the point rather than an
            * omission: the time for a question is spent once it has run, so
            * an answer changed afterwards would be an answer given in
            * somebody else's thirty seconds.
            */
          <>
            {/*
              * Laid out the way his ZYNTA test is, because that is the one
              * his candidates already recognise: the question's own time as
              * a bar that drains, the topic above the question, a Next
              * button rather than a tap that jumps, and how far through they
              * are along the bottom.
              */}
            <div className="sit-qtime">
              <span className="muted small">Time for this question</span>
              <span className="sit-bar">
                <span
                  className={qLeft !== null && qLeft <= 5 ? 'low' : ''}
                  style={{ width: `${Math.max(0, ((qLeft ?? 0) / perQuestion) * 100)}%` }}
                />
              </span>
              <strong className={qLeft !== null && qLeft <= 5 ? 'low' : ''}>
                {qLeft === null ? '' : `${qLeft}s`}
              </strong>
            </div>

            {justBack ? (
              <p className="banner bad">
                You left the test — this has been recorded. Please carry on.
              </p>
            ) : null}

            {(() => {
              const q = paper.questions[at];
              if (!q) return null;
              const picked = answers[q.id];
              return (
                <div className="sit-q" key={q.id}>
                  <p className="sit-tag">
                    Q{q.n} / {paper.questions.length}
                    {q.category ? ` · ${q.category}` : ''}
                  </p>
                  <p className="sit-qtext">{q.question}</p>
                  <div className="sit-options">
                    {q.options.map((o) => (
                      <button
                        key={o.key}
                        className={picked === o.key ? 'sit-option picked' : 'sit-option'}
                        onClick={() => setAnswers((a) => ({ ...a, [q.id]: o.key }))}
                      >
                        <span className="sit-dot">{picked === o.key ? '●' : '○'}</span>
                        {o.text}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })()}

            {error ? <p className="banner bad">{error}</p> : null}

            <footer className="sit-foot">
              <span className="sit-bar wide">
                <span style={{ width: `${(answered / paper.questions.length) * 100}%` }} />
              </span>
              <span className="muted small">
                {answered} / {paper.questions.length}
              </span>
              <button className="primary" disabled={sending} onClick={next}>
                {at + 1 >= paper.questions.length
                  ? sending
                    ? 'Sending…'
                    : 'Finish'
                  : 'Next →'}
              </button>
            </footer>
          </>
        ) : (
          <>
            <p className="muted small">
              Choose one answer for each question. You can change an answer until you send the
              test. Leaving a question blank costs you nothing extra.
            </p>

            {paper.questions.map((q) => (
              <div className="sit-q" key={q.id}>
                <p className="sit-qtext">
                  <strong>{q.n}.</strong> {q.question}
                </p>
                <div className="sit-options">
                  {q.options.map((o) => (
                    <button
                      key={o.key}
                      className={answers[q.id] === o.key ? 'sit-option picked' : 'sit-option'}
                      onClick={() =>
                        setAnswers((a) =>
                          // Tapping the chosen answer again clears it — a candidate
                          // who mis-tapped must be able to go back to "not answered"
                          // rather than being forced into a guess.
                          a[q.id] === o.key
                            ? Object.fromEntries(
                                Object.entries(a).filter(([k]) => k !== String(q.id))
                              )
                            : { ...a, [q.id]: o.key }
                        )
                      }
                    >
                      {o.text}
                    </button>
                  ))}
                </div>
              </div>
            ))}

            {error ? <p className="banner bad">{error}</p> : null}

            <footer className="sit-foot">
              <span className="muted small">
                {answered < paper.questions.length
                  ? `${paper.questions.length - answered} still unanswered`
                  : 'All questions answered'}
              </span>
              <button className="primary" disabled={sending} onClick={() => submit(false)}>
                {sending ? 'Sending…' : 'Send my test'}
              </button>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
