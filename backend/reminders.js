// Reminders before every scheduled appointment, like leading telehealth services send:
// - 24 hours before and 1 hour before (Cameroon time, UTC+1), to the patient, the doctor and any nurse taking part;
// - always as an in-app notification (free), and by email too when SMTP is configured and the person has an email.
// Each reminder is sent once (appointment_reminders). No WhatsApp: unprompted WhatsApp messages need paid templates.
// Messages name the time and the type of consultation only, never clinical content.
const { randomUUID } = require('node:crypto');
const { unseal } = require('./records');
const { ensureClinicalTable } = require('./clinical');

const HOUR = 3600000;
const KINDS = [
  { kind: '24h', from: HOUR, to: 24 * HOUR },  // sent once the visit is less than 24 h (and more than 1 h) away
  { kind: '1h', from: 0, to: HOUR }            // sent once the visit is less than 1 h away
];
const MODE = {
  en: { video: 'video consultation', voice: 'voice consultation', text: 'chat consultation', in_person: 'in-person appointment' },
  fr: { video: 'consultation vidéo', voice: 'consultation vocale', text: 'consultation par messagerie', in_person: 'rendez-vous en personne' }
};

function ensureTable(store) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS appointment_reminders (
    appointment_id TEXT NOT NULL, kind TEXT NOT NULL, sent_at TEXT NOT NULL, PRIMARY KEY(appointment_id, kind)
  )`);
}

const startOf = data => Date.parse(`${data.date}T${data.time}:00+01:00`);

function message(lang, kind, data, other) {
  const mode = (MODE[lang] || MODE.en)[data.mode] || (MODE[lang] || MODE.en).video;
  const when = `${data.date} ${data.time}`;
  if (lang === 'fr') return kind === '24h'
    ? `HFA SilverStrong : rappel — ${mode} avec ${other} demain, ${when} (heure du Cameroun). Ouvrez l’application pour la rejoindre ou l’annuler.`
    : `HFA SilverStrong : votre ${mode} avec ${other} commence dans moins d’une heure (${data.time}). Ouvrez l’application pour la rejoindre.`;
  return kind === '24h'
    ? `HFA SilverStrong reminder: ${mode} with ${other} tomorrow, ${when} (Cameroon time). Open the app to join or cancel.`
    : `HFA SilverStrong: your ${mode} with ${other} starts within the hour (${data.time}). Open the app to join.`;
}

/** Sends every reminder that is due now. Returns the number of reminders sent. */
async function sendDueReminders(config, store, mailer, now = Date.now()) {
  ensureTable(store);
  ensureClinicalTable(store);
  const sent = store.db.prepare('SELECT 1 FROM appointment_reminders WHERE appointment_id=? AND kind=?');
  const mark = store.db.prepare('INSERT OR IGNORE INTO appointment_reminders VALUES (?,?,?)');
  const notify = store.db.prepare('INSERT INTO notifications VALUES (?,?,?,?,?)');
  // The date is inside the encrypted record, so each appointment is opened to see whether it is due.
  let count = 0;
  for (const row of store.db.prepare("SELECT * FROM clinical_records WHERE collection='appointments'").all()) {
    let data;
    try { data = JSON.parse(unseal(config, `clinical:appointments:${row.id}`, row).toString()); } catch { continue; }
    if (data.status !== 'scheduled' || !data.date || !data.time) continue;
    const left = startOf(data) - now;
    if (!Number.isFinite(left) || left <= 0 || left > 24 * HOUR) continue;
    const due = KINDS.find(item => left > item.from && left <= item.to);
    if (!due || sent.get(row.id, due.kind)) continue;
    // A 1-hour reminder makes a late 24-hour one pointless.
    if (due.kind === '1h') mark.run(row.id, '24h', new Date(now).toISOString());
    mark.run(row.id, due.kind, new Date(now).toISOString());
    const doctor = store.user(data.doctorId), patient = store.user(data.patientId), nurse = data.nurseId ? store.user(data.nurseId) : null;
    for (const person of [patient, doctor, nurse]) {
      if (!person || person.status !== 'active') continue;
      const other = person.id === data.patientId ? (doctor?.name || 'your doctor') : (patient?.name || 'your patient');
      const lang = person.preferredLanguage === 'fr' ? 'fr' : 'en';
      const text = message(lang, due.kind, data, other);
      notify.run(randomUUID(), person.id, text, 'Appointments', new Date(now).toISOString());
      count++;
      // A family member has no email of their own: their guardian gets the email, naming them (the in-app
      // reminder already shows in the guardian's notifications, see Store#notifications).
      const guardian = person.guardianId ? store.user(person.guardianId) : null;
      const reach = guardian?.status === 'active' ? guardian : person;
      const reachText = reach === person ? text : `${person.name}: ${text}`;
      if (mailer && reach.email) {
        mailer.send({ to: reach.email, subject: lang === 'fr' ? 'Rappel de rendez-vous HFA SilverStrong' : 'HFA SilverStrong appointment reminder', text: reachText })
          .catch(() => console.error('Appointment reminder email failed'));
      }
    }
  }
  return count;
}

module.exports = { sendDueReminders, ensureReminderTable: ensureTable };
