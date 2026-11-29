// Doctors publish weekly hours; patients see free slots; the server refuses bookings outside hours or on top of another.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store, hashPassword } = require('../store');
const { createApp } = require('../server');

const config = { origin: 'http://localhost:8080', ready: false, fileEncryptionKey: '8b'.repeat(32) };
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
// A date 3 to 9 days ahead that falls on the given weekday.
const nextWeekday = day => { for (let i = 3; i < 10; i++) { const d = new Date(Date.now() + i * 86400000); if (DAYS[d.getUTCDay()] === day) return d.toISOString().slice(0, 10); } };

test('doctor hours drive the free slots patients book, and the server holds bookings to them', async () => {
  const store = new Store();
  const server = createApp(config, store, {}).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, body, cookie, method = body === undefined ? 'GET' : 'PUT') => fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-HFA-Request': '1', Origin: config.origin, ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    const pass = await hashPassword('Synthetic-pass-123');
    const doctor = store.createUser({ name: 'Dr Synthetic Hours', email: 'hours-doc@example.invalid', role: 'doctor', profile: { hospital: 'Synthetic Hospital' } }, pass, 'active');
    const plan = { subscription: { tier: 'standard', status: 'active', amount: 3000, currency: 'XAF', renewalDate: '2099-12-31' } };
    const patient = store.createUser({ name: 'Synthetic Hours Patient', email: 'hours-pat@example.invalid', role: 'patient', profile: plan }, pass, 'active');
    const other = store.createUser({ name: 'Synthetic Other Patient', email: 'hours-other@example.invalid', role: 'patient', profile: plan }, pass, 'active');
    for (const person of [patient, other]) store.updateUser(person.id, { assignedDoctor: doctor.id });
    const login = async email => (await call('/api/auth/login', { email, password: 'Synthetic-pass-123' }, undefined, 'POST')).headers.get('set-cookie').split(';')[0];
    const [doctorCookie, patientCookie, otherCookie] = await Promise.all(['hours-doc@example.invalid', 'hours-pat@example.invalid', 'hours-other@example.invalid'].map(login));
    const put = (cookie, id, data) => call(`/api/v1/clinical/appointments/${id}`, { data, baseVersion: 0 }, cookie);
    const monday = nextWeekday('mon'), tuesday = nextWeekday('tue');
    const visit = { patientId: patient.id, doctorId: doctor.id, nurseId: '', date: monday, time: '09:00', durationMinutes: 30, status: 'scheduled', mode: 'in_person' };

    // Before the doctor publishes hours, booking stays free and there are no slots.
    let slots = (await (await call(`/api/v1/doctors/${doctor.id}/slots`, undefined, patientCookie)).json()).data;
    assert.equal(slots.published, false);
    assert.equal((await put(patientCookie, 'apt-free', { ...visit, time: '20:00' })).status, 201, 'no hours published: free booking still works');

    // Only the doctor sets hours, and overlapping ranges are refused.
    const hours = { slots: { mon: [{ start: '09:00', end: '11:00' }], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] }, slotMinutes: 30 };
    assert.equal((await call('/api/v1/doctor/availability', hours, patientCookie)).status, 403);
    assert.equal((await call('/api/v1/doctor/availability', { ...hours, slots: { ...hours.slots, mon: [{ start: '09:00', end: '11:00' }, { start: '10:30', end: '12:00' }] } }, doctorCookie)).status, 400);
    assert.equal((await call('/api/v1/doctor/availability', { ...hours, slotMinutes: 25 }, doctorCookie)).status, 400);
    assert.equal((await call('/api/v1/doctor/availability', hours, doctorCookie)).status, 200);

    slots = (await (await call(`/api/v1/doctors/${doctor.id}/slots`, undefined, patientCookie)).json()).data;
    assert.equal(slots.published, true);
    assert.deepEqual(slots.days.find(day => day.date === monday).times, ['09:00', '09:30', '10:00', '10:30']);
    assert.ok(!slots.days.some(day => day.date === tuesday), 'no hours on Tuesday');

    // Bookings must fit the hours and not overlap.
    assert.equal((await put(patientCookie, 'apt-tue', { ...visit, date: tuesday })).status, 400, 'not consulting on Tuesday');
    assert.equal((await put(patientCookie, 'apt-late', { ...visit, time: '10:45' })).status, 400, 'runs past the end of the hours');
    assert.equal((await put(patientCookie, 'apt-ok', visit)).status, 201);
    const clash = await put(otherCookie, 'apt-clash', { ...visit, patientId: other.id, time: '09:15' });
    assert.equal(clash.status, 400);
    assert.match((await clash.json()).error, /already booked/);
    slots = (await (await call(`/api/v1/doctors/${doctor.id}/slots`, undefined, otherCookie)).json()).data;
    assert.deepEqual(slots.days.find(day => day.date === monday).times, ['09:30', '10:00', '10:30'], 'the taken slot disappears');

    // Cancelling frees the slot again.
    assert.equal((await call('/api/v1/clinical/appointments/apt-ok', { data: { ...visit, status: 'cancelled' }, baseVersion: 1 }, patientCookie)).status, 200);
    slots = (await (await call(`/api/v1/doctors/${doctor.id}/slots`, undefined, otherCookie)).json()).data;
    assert.deepEqual(slots.days.find(day => day.date === monday).times, ['09:00', '09:30', '10:00', '10:30']);
    assert.equal((await call('/api/v1/doctors/not-a-doctor/slots', undefined, otherCookie)).status, 404);
  } finally { await new Promise(resolve => server.close(resolve)); store.close(); }
});
