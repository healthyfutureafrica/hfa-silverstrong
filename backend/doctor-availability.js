// Doctors' weekly working hours and bookable consultation slots.
//
// - A doctor publishes a weekly timetable (up to 6 time ranges per day) and a slot length (15–60 minutes).
// - Patients see the free slots of the next days: inside the timetable, not already taken by another scheduled
//   appointment of that doctor, and not in the past (Cameroon time, UTC+1).
// - Once a doctor has published a timetable, the server refuses bookings outside it or on top of another booking.
//   Doctors who have not published one keep the free date-and-time booking (and its usual checks).
const { z } = require('zod');
const { unseal } = require('./records');
const { ensureClinicalTable } = require('./clinical');

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']; // index = Date#getUTCDay()
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const slot = z.object({ start: z.string().regex(TIME), end: z.string().regex(TIME) }).strict().refine(value => value.start < value.end, 'A time range must end after it starts');
const week = z.object(Object.fromEntries(DAYS.map(day => [day, z.array(slot).max(6).default([])]))).strict()
  .refine(value => Object.values(value).every(ranges => [...ranges].sort((a, b) => a.start.localeCompare(b.start)).every((item, index, all) => !index || all[index - 1].end <= item.start)), 'Time ranges on the same day must not overlap');
const SLOT_LENGTHS = [15, 20, 30, 45, 60];
const toMinutes = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
const toTime = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
// Appointment times are Cameroon wall-clock time (UTC+1).
const cameroonNow = () => new Date(Date.now() + 3600000).toISOString();

function ensureTable(store) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS doctor_availability (
    doctor_id TEXT PRIMARY KEY, slots TEXT NOT NULL, slot_minutes INTEGER NOT NULL DEFAULT 30, note TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
  )`);
}

function availabilityOf(store, doctorId) {
  ensureTable(store);
  const row = store.db.prepare('SELECT * FROM doctor_availability WHERE doctor_id=?').get(doctorId);
  return row ? { doctorId, published: true, slots: JSON.parse(row.slots), slotMinutes: row.slot_minutes, note: row.note, updatedAt: row.updated_at }
    : { doctorId, published: false, slots: null, slotMinutes: 30, note: '', updatedAt: null };
}

/** Scheduled appointments of a doctor from a date on: [{ id, date, start, end }] in minutes. */
function bookedTimes(config, store, doctorId, fromDate) {
  ensureClinicalTable(store);
  return store.db.prepare("SELECT * FROM clinical_records WHERE collection='appointments' AND people LIKE ?").all(`%"${doctorId}"%`)
    .map(row => { try { return { id: row.id, data: JSON.parse(unseal(config, `clinical:appointments:${row.id}`, row).toString()) }; } catch { return null; } })
    .filter(item => item && item.data.doctorId === doctorId && item.data.status === 'scheduled' && item.data.date >= fromDate && TIME.test(item.data.time || ''))
    .map(({ id, data }) => ({ id, date: data.date, start: toMinutes(data.time), end: toMinutes(data.time) + (Number(data.durationMinutes) || 30) }));
}

/** Free slots for the next `days` days (starting today, Cameroon time). */
function freeSlots(config, store, doctorId, days = 14) {
  const availability = availabilityOf(store, doctorId);
  if (!availability.published) return { ...availability, days: [] };
  const now = cameroonNow(), today = now.slice(0, 10), nowMinutes = toMinutes(now.slice(11, 16));
  const booked = bookedTimes(config, store, doctorId, today), length = availability.slotMinutes;
  const result = [];
  for (let offset = 0; offset < days; offset++) {
    const date = new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86400000).toISOString().slice(0, 10);
    const ranges = availability.slots[DAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]] || [];
    const times = [];
    for (const range of ranges) {
      for (let start = toMinutes(range.start); start + length <= toMinutes(range.end); start += length) {
        if (date === today && start <= nowMinutes + 30) continue; // at least 30 minutes' notice
        if (booked.some(item => item.date === date && start < item.end && item.start < start + length)) continue;
        times.push(toTime(start));
      }
    }
    if (times.length) result.push({ date, times });
  }
  return { ...availability, days: result };
}

/**
 * Called by the clinical record route when an appointment is booked or moved. Returns an error message or null.
 * Only enforced for doctors who have published a timetable.
 */
function appointmentSlotProblem(config, store, data, existing, recordId) {
  if (data.status !== 'scheduled' || !data.doctorId || !DATE.test(data.date || '') || !TIME.test(data.time || '')) return null;
  const moved = !existing || ['doctorId', 'date', 'time', 'durationMinutes'].some(field => data[field] !== existing[field]) || existing.status !== 'scheduled';
  if (!moved) return null;
  const availability = availabilityOf(store, data.doctorId);
  if (!availability.published) return null;
  const start = toMinutes(data.time), end = start + (Number(data.durationMinutes) || availability.slotMinutes);
  const ranges = availability.slots[DAYS[new Date(`${data.date}T00:00:00Z`).getUTCDay()]] || [];
  if (!ranges.some(range => toMinutes(range.start) <= start && end <= toMinutes(range.end)))
    return `time: the doctor does not consult then. Hours that day: ${ranges.length ? ranges.map(range => `${range.start}–${range.end}`).join(', ') : 'not consulting'}`;
  const clash = bookedTimes(config, store, data.doctorId, data.date).find(item => item.id !== recordId && item.date === data.date && start < item.end && item.start < end);
  if (clash) return 'time: this time is already booked with the doctor; choose another free slot';
  return null;
}

function installDoctorAvailabilityRoutes(app, config, store, authenticated) {
  ensureTable(store);
  const ok = data => ({ success: true, data, message: 'OK', timestamp: new Date().toISOString() });
  const doctorOnly = (request, response, next) => request.user.role === 'doctor' ? next() : response.status(403).json({ error: 'For doctors only' });
  const own = (request, response, next) => request.impersonator ? response.status(403).json({ error: 'Only the doctor can change their hours' }) : next();

  app.get('/api/v1/doctor/availability', authenticated, doctorOnly, (request, response) => response.json(ok(availabilityOf(store, request.user.id))));
  app.put('/api/v1/doctor/availability', authenticated, own, doctorOnly, (request, response) => {
    const input = z.object({ slots: week, slotMinutes: z.number().int().refine(value => SLOT_LENGTHS.includes(value), `Choose ${SLOT_LENGTHS.join(', ')} minutes`), note: z.string().trim().max(300).regex(/^[^<>]*$/).default('') }).strict().parse(request.body);
    const now = new Date().toISOString();
    store.db.prepare(`INSERT INTO doctor_availability (doctor_id,slots,slot_minutes,note,updated_at) VALUES (?,?,?,?,?)
      ON CONFLICT(doctor_id) DO UPDATE SET slots=excluded.slots, slot_minutes=excluded.slot_minutes, note=excluded.note, updated_at=excluded.updated_at`)
      .run(request.user.id, JSON.stringify(input.slots), input.slotMinutes, input.note, now);
    store.audit(request.user.id, 'DOCTOR_HOURS_UPDATED', { targetId: request.user.id, details: { slotMinutes: input.slotMinutes, days: DAYS.filter(day => input.slots[day].length).length }, ip: request.ip });
    response.json(ok(availabilityOf(store, request.user.id)));
  });
  // Free slots of one active doctor (working hours only, nothing about other patients).
  app.get('/api/v1/doctors/:id/slots', authenticated, (request, response) => {
    const doctor = store.user(request.params.id);
    if (!doctor || doctor.role !== 'doctor' || doctor.status !== 'active') return response.status(404).json({ error: 'Doctor not found' });
    const days = z.coerce.number().int().min(1).max(31).default(14).parse(request.query.days);
    const { days: free, published, slotMinutes, note } = freeSlots(config, store, doctor.id, days);
    response.json(ok({ doctorId: doctor.id, published, slotMinutes, note, days: free }));
  });
}

module.exports = { installDoctorAvailabilityRoutes, appointmentSlotProblem, freeSlots, availabilityOf, SLOT_LENGTHS };
