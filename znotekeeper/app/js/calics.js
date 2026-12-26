// Lettura di un calendario iCal (.ics): appuntamenti singoli e ricorrenti, eccezioni, fusi orari.
// Il formato lo legge ical.js (Mozilla, licenza MPL 2.0, app/vendor/ical.min.js).
import ICAL from '../vendor/ical.min.js';

const MAX_STEPS = 30000; // giri al massimo per una ricorrenza molto vecchia

/** @returns {{ name: string, uids: Set<string>, items: object[] }} calendario pronto per occurrences() */
export function parseIcs(text) {
  const root = new ICAL.Component(ICAL.parse(text));
  const cal = root.name === 'vcalendar' ? root : root.getFirstSubcomponent('vcalendar');
  if (!cal) throw new Error('Il file non contiene un calendario.');
  const by = new Map(); // uid → { master, exc: [] }
  let n = 0;
  for (const c of cal.getAllSubcomponents('vevent')) {
    try {
      if (!c.getFirstPropertyValue('dtstart')) continue;
      const uid = String(c.getFirstPropertyValue('uid') || 'senza-uid-' + (++n));
      if (!by.has(uid)) by.set(uid, { uid, master: null, exc: [] });
      const g = by.get(uid);
      const ev = new ICAL.Event(c, { exceptions: [] });
      if (c.getFirstProperty('recurrence-id')) g.exc.push(ev); else g.master = ev;
    } catch (e) { /* un appuntamento scritto male non ferma gli altri */ }
  }
  return { name: String(cal.getFirstPropertyValue('x-wr-calname') || ''), uids: new Set(by.keys()), items: [...by.values()] };
}

const toDate = t => t.isDate ? new Date(t.year, t.month - 1, t.day) : t.toJSDate();
const cancelled = ev => String(ev.component.getFirstPropertyValue('status') || '').toUpperCase() === 'CANCELLED';

function occ(uid, ev, start, end, rid) {
  const all = start.isDate;
  const s = toDate(start);
  let e = end ? toDate(end) : s;
  if (all && e <= s) e = new Date(s.getFullYear(), s.getMonth(), s.getDate() + 1);
  if (e < s) e = s;
  return { uid, rid, start: s, end: e, all, title: String(ev.summary || '').trim() || 'Senza titolo', place: String(ev.location || '').trim(), desc: String(ev.description || '').trim(), rec: !!rid };
}

/** Appuntamenti che toccano l'intervallo [from, to), in ordine di inizio. */
export function occurrences(cal, from, to) {
  const out = [];
  const add = o => { if (o.start < to && (o.end > from || (+o.end === +o.start && o.start >= from))) out.push(o); };
  for (const g of cal.items) {
    try {
      for (const x of g.exc) if (!cancelled(x)) add(occ(g.uid, x, x.startDate, x.endDate, x.recurrenceId.toString()));
      const m = g.master;
      if (!m || cancelled(m)) continue;
      if (!m.isRecurring()) { add(occ(g.uid, m, m.startDate, m.endDate, '')); continue; }
      // Le date spostate o cambiate sono già state aggiunte sopra: qui si saltano.
      const skip = new Set(g.exc.map(x => +toDate(x.recurrenceId)));
      const dur = m.duration;
      const it = m.iterator();
      for (let k = 0, t; k < MAX_STEPS && (t = it.next()); k++) {
        const s = toDate(t);
        if (s >= to) break;
        if (skip.has(+s)) continue;
        const end = t.clone(); end.addDuration(dur);
        add(occ(g.uid, m, t, end, t.toString()));
      }
    } catch (e) { /* ricorrenza illeggibile: si salta solo quella */ }
  }
  return out.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title, 'it'));
}

/** L'appuntamento singolo con quel codice, o null se non c'è (o è annullato). */
export function single(cal, uid) {
  const g = cal.items.find(x => x.uid === uid), m = g && g.master;
  if (!m || cancelled(m) || m.isRecurring()) return null;
  try { return occ(uid, m, m.startDate, m.endDate, ''); } catch (e) { return null; }
}
