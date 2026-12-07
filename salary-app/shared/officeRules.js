/*
 * EVERY RULE THIS OFFICE RUNS ON, IN ONE LIST (v2.60.0).
 *
 * The rules were BOOKNFLY's, built one message at a time, each switched on
 * by an update on his database - and so a second client's install would have
 * started life on BOOKNFLY's contract. Each one already has a switch on its
 * own screen; this is the list of them, so the Admin can see what the office
 * runs on in one place and switch a rule off without hunting for it.
 *
 * ONE STORE. The Office rules panel calls the very routes each screen calls,
 * never a second copy of the setting - two places holding one rule is how
 * they come to disagree.
 *
 * A FRESH INSTALL STARTS WITH EVERY ONE OF THESE OFF (`fresh: false`). His
 * install keeps whatever it is set to today.
 */
export const OFFICE_RULES = [
  {
    key: 'punch_phone', label: 'Staff can punch from their phone',
    what: 'The Punch IN button on every staff page.',
    read: '/attendance/punch-switch', on: (r) => !!r?.on,
    write: { path: '/attendance/punch-switch', body: (on) => ({ on }) },
    open: ['attendance', 'punch-setup'], money: false,
  },
  {
    key: 'punch_photo', label: 'A phone punch needs a photograph',
    what: 'No photo, no punch. The photo is checked by a person, never by a machine.',
    read: '/attendance/punch-photo-rule', on: (r) => !!r?.required,
    write: { path: '/attendance/punch-photo-rule', body: (on) => ({ required: on }) },
    open: ['attendance', 'punch-setup'], money: false,
  },
  {
    key: 'auto_absent', label: 'No punch by the end of the day is an absence',
    what: 'Marks A at night on anybody due in who has nothing on the day.',
    read: '/leave/auto-absent', on: (r) => !!r?.rule?.on,
    write: { path: '/leave/auto-absent', body: (on) => ({ on }) },
    open: ['attendance'], money: true,
  },
  {
    key: 'auto_double', label: 'Leave without approval costs double',
    what: 'An absence nobody approved is marked AD - two days of pay.',
    read: '/leave/auto-double', on: (r) => !!r?.rule?.on,
    write: { path: '/leave/auto-double', body: (on, today) => ({ on, from: today }) },
    open: ['leave'], money: true,
  },
  {
    key: 'missing_out', label: 'No out punch is a half day',
    what: 'A finished day with an arrival and no departure is marked HF.',
    read: '/leave/missing-out', on: (r) => !!r?.rule?.on,
    write: { path: '/leave/missing-out', body: (on) => ({ on }) },
    open: ['attendance'], money: true,
  },
  {
    key: 'leave_notice', label: 'Leave needs notice',
    what: '1 day asked 2 working days ahead, 2 days 3 ahead, 3 or more 7 ahead. Sick leave exempt.',
    read: '/leave/notice', on: (r) => !!r?.rule?.on,
    write: { path: '/leave/notice', body: (on, _today, rule) => ({ ...(rule || {}), on }) },
    open: ['leave'], money: false,
  },
  {
    key: 'leave_unpaid', label: 'Casual and sick leave unpaid, a yearly limit',
    what: 'CL and SL cost a day like an absence, and the year has a limit.',
    read: '/leave/policy', on: (r) => !!r?.policy?.on,
    write: { path: '/leave/policy', body: (on, today) => ({ on, from: today.slice(0, 7) }) },
    open: ['leave'], money: true,
  },
];

/* Fixed in the code, and said so rather than offered as a switch. */
export const FIXED_RULES = [
  'Every month is paid on 26 working days.',
  'Professional tax is held on each month (Gujarat slab by default: nil to 12,000, then 200) - change it on the month in Settings.',
  'The leave bonus, sandwich leave and penalties never act by themselves - each is a button somebody presses.',
];
