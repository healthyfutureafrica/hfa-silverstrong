// Patients and doctors are reminded 24 hours and 1 hour before each scheduled appointment, once each.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store, hashPassword } = require('../store');
const { createApp } = require('../server');
const { sendDueReminders } = require('../reminders');

const config = { origin: 'http://localhost:8080', ready: false, fileEncryptionKey: '8b'.repeat(32) };

test('appointment reminders go out 24 h and 1 h before, in the person’s language, once each', async () => {
  const store = new Store();
  const server = createApp(config, store, {}).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, body, cookie, method = body === undefined ? 'GET' : 'PUT') => fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-HFA-Request': '1', Origin: config.origin, ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    const pass = await hashPassword('Synthetic-pass-123');
    const doctor = store.createUser({ name: 'Dr Synthetic Remind', email: 'remind-doc@example.invalid', role: 'doctor', profile: { hospital: 'Synthetic Hospital' } }, pass, 'active');
    const patient = store.createUser({ name: 'Synthetic Remind Patient', email: 'remind-pat@example.invalid', role: 'patient', profile: { preferredLanguage: 'fr', subscription: { tier: 'standard', status: 'active', amount: 3000, currency: 'XAF', renewalDate: '2099-12-31' } } }, pass, 'active');
    store.updateUser(patient.id, { assignedDoctor: doctor.id });
    const cookie = (await call('/api/auth/login', { email: 'remind-pat@example.invalid', password: 'Synthetic-pass-123' }, undefined, 'POST')).headers.get('set-cookie').split(';')[0];
    const date = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
    const visit = { patientId: patient.id, doctorId: doctor.id, nurseId: '', date, time: '10:00', status: 'scheduled', mode: 'in_person' };
    assert.equal((await call('/api/v1/clinical/appointments/apt-r', { data: visit, baseVersion: 0 }, cookie)).status, 201);
    assert.equal((await call('/api/v1/clinical/appointments/apt-x', { data: { ...visit, time: '11:00' }, baseVersion: 0 }, cookie)).status, 201);
    assert.equal((await call('/api/v1/clinical/appointments/apt-x', { data: { ...visit, time: '11:00', status: 'cancelled' }, baseVersion: 1 }, cookie)).status, 200);

    const start = Date.parse(`${date}T10:00:00+01:00`);
    const mails = [], mailer = { send: async message => { mails.push(message); } };
    const notes = id => store.notifications(id).map(item => item.message);

    assert.equal(await sendDueReminders(config, store, mailer, start - 30 * 3600000), 0, 'nothing more than 24 h before');
    assert.equal(await sendDueReminders(config, store, mailer, start - 20 * 3600000), 2, 'patient and doctor, not the cancelled visit');
    assert.equal(await sendDueReminders(config, store, mailer, start - 19 * 3600000), 0, 'sent once');
    assert.match(notes(patient.id).join('\n'), /rappel — rendez-vous en personne avec Dr Synthetic Remind demain/);
    assert.match(notes(doctor.id).join('\n'), /reminder: in-person appointment with Synthetic Remind Patient tomorrow/);
    assert.equal(mails.length, 2);
    assert.equal(mails.find(mail => mail.to === 'remind-pat@example.invalid').subject, 'Rappel de rendez-vous HFA SilverStrong');

    assert.equal(await sendDueReminders(config, store, mailer, start - 40 * 60000), 2, 'the 1-hour reminder');
    assert.equal(await sendDueReminders(config, store, mailer, start - 10 * 60000), 0);
    assert.equal(await sendDueReminders(config, store, null, start + 60000), 0, 'nothing once it has started');
    assert.ok(!JSON.stringify(store.notifications(patient.id)).includes('Cough'), 'no clinical content');
  } finally { await new Promise(resolve => server.close(resolve)); store.close(); }
});
