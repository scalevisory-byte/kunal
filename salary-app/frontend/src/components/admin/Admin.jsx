import { useEffect, useState } from 'react';
import { STANDALONE } from '../../api.js';
import Glyph from '../../icons.jsx';
import Backups from './Backups.jsx';
import Branches from './Branches.jsx';
import ProfessionalTax from './ProfessionalTax.jsx';
import Brand from './Brand.jsx';
import OfficeRules from './OfficeRules.jsx';
import Privacy from './Privacy.jsx';
import Licence from './Licence.jsx';
import CompanyLogos from './CompanyLogos.jsx';
import Logins from './Logins.jsx';
import Settings from './Settings.jsx';
import Users from './Users.jsx';
import StaffLogins from './StaffLogins.jsx';

/* Keys unchanged, so nothing that opens a panel by key has to move. */
const PANELS = [
  ['users', 'Logins', 'person', 'Office logins, roles and the modules each may use'],
  ['staff', 'Staff access', 'employees', 'A login for every employee, for their own pay and attendance'],
  ['branches', 'Branches', 'building', 'Where each company works from'],
  ['pt', 'Professional tax', 'rupee', 'Which state each company and branch is in, and that state’s PT slabs'],
  ['logos', 'Company logos', 'sheet', 'The logo on each company’s payslips and letters'],
  ['brand', 'Brand', 'sheet', 'The name and logo every screen carries'],
  ['rules', 'Office rules', 'person_check', 'Every rule the office runs on, switched on or off in one place'],
  ['privacy', 'Privacy notice', 'person', 'What staff, joiners and applicants are told about the information kept on them'],
  ['licence', 'Licence', 'license', 'Whose licence this install runs on, until when, and a new key'],
  ['settings', 'Settings', 'admin', 'The month’s rules, and where every other setting lives'],
  ['backups', 'Backups', 'box', 'Copies of the database, and taking one now'],
  ['logins', 'Sign-ins', 'clock', 'Every attempt to sign in, and anybody being guessed at'],
];

/**
 * The Admin tab: who can get in, where the branches are, and the backups.
 *
 * Only shown to an Admin, but that is a convenience rather than the control —
 * the server refuses these calls by role whoever asks, so hiding the tab is the
 * second line of defence and not the first.
 */
export default function Admin({ me, companies, period, locked, onPatchPeriod, onError, onReload, onGo, onLicenceChanged, focus, onFocused }) {
  const [panel, setPanel] = useState(focus || 'users');
  // Arriving from the licence banner opens the Licence panel.
  useEffect(() => {
    if (!focus) return;
    setPanel(focus);
    onFocused?.();
  }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps

  if (STANDALONE) {
    return (
      <section className="card">
        <h2>Admin</h2>
        <p className="muted small">
          Logins, roles, branches, backups and <strong>staff logins</strong> need the server
          version. This single file has no server to sign in to and keeps its own copy of
          everything in this browser — so there is nothing for an employee to sign in TO, and
          anybody holding the file holds the whole payroll. Use Reports → Backup to take a copy
          of it.
        </p>
      </section>
    );
  }

  if (!me?.abilities?.includes('admin')) {
    return (
      <section className="card">
        <h2>Admin</h2>
        <p className="muted small">
          Your login is <strong>{me?.role || 'not an admin'}</strong>, so this is not yours to
          change. Ask an Admin.
        </p>
      </section>
    );
  }

  return (
    <section className="stack">
      <div className="ad-head">
        <div>
          <h2>Administration</h2>
          <p className="muted small">{PANELS.find(([key]) => key === panel)?.[3]}</p>
        </div>
      </div>
      <div className="sub-tabs toolbar ad-tabs">
        {PANELS.map(([key, label, icon]) => (
          <button key={key} className={panel === key ? 'active' : undefined} onClick={() => setPanel(key)}>
            <Glyph name={icon} size={14} /> {label}
          </button>
        ))}
      </div>

      {panel === 'users' && <Users me={me} onError={onError} onOpenStaff={() => setPanel('staff')} />}
      {panel === 'staff' && <StaffLogins onError={onError} />}
      {panel === 'branches' && <Branches companies={companies} onError={onError} onReload={onReload} />}
      {panel === 'pt' && (
        <ProfessionalTax companies={companies} period={period} locked={locked} onError={onError} onReload={onReload} />
      )}
      {panel === 'logos' && <CompanyLogos companies={companies} onError={onError} onReload={onReload} />}
      {panel === 'brand' && <Brand onError={onError} />}
      {panel === 'rules' && <OfficeRules onGo={onGo} onError={onError} />}
      {panel === 'privacy' && <Privacy onError={onError} />}
      {panel === 'licence' && <Licence onError={onError} onChanged={onLicenceChanged} />}
      {panel === 'settings' && (
        <Settings period={period} locked={locked} onPatch={onPatchPeriod} onGo={onGo} />
      )}
      {panel === 'backups' && <Backups onError={onError} />}
      {panel === 'logins' && <Logins onError={onError} />}
    </section>
  );
}
