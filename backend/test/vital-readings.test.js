// Patients record home readings; the care team sees them; dangerous values alert the doctor and nurse.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store, hashPassword } = require('../store');
const { createApp } = require('../server');

const config = { origin: 'http://localhost:8080', ready: false, fileEncryptionKey: '8b'.repeat(32) };

test('home readings are checked, shared with the care team, and dangerous ones raise an alert', async () => {
  const store = new Store();
  const server = createApp(config, store, {}).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, body, cookie, method = body === undefined ? 'GET' : 'PUT') => fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-HFA-Request': '1', Origin: config.origin, ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    const pass = await hashPassword('Synthetic-pass-123');
    const plan = { subscription: { tier: 'essential', status: 'active', amount: 1000, currency: 'XAF', renewalDate: '2099-12-31' } };
    const doctor = store.createUser({ name: 'Dr Synthetic Vitals', email: 'vitals-doc@example.invalid', role: 'doctor', profile: { hospital: 'Synthetic Hospital' } }, pass, 'active');
    const nurse = store.createUser({ name: 'Nurse Synthetic Vitals', email: 'vitals-nurse@example.invalid', role: 'nurse', profile: { hospital: 'Synthetic Hospital' } }, pass, 'active');
    const outsider = store.createUser({ name: 'Dr Synthetic Outsider', email: 'vitals-out@example.invalid', role: 'doctor', profile: { hospital: 'Other Hospital' } }, pass, 'active');
    const patient = store.createUser({ name: 'Synthetic Vitals Patient', email: 'vitals-pat@example.invalid', role: 'patient', profile: plan }, pass, 'active');
    store.updateUser(patient.id, { assignedDoctor: doctor.id, assignedNurse: nurse.id });
    const login = async email => (await call('/api/auth/login', { email, password: 'Synthetic-pass-123' }, undefined, 'POST')).headers.get('set-cookie').split(';')[0];
    const [patientCookie, doctorCookie, outsiderCookie] = await Promise.all(['vitals-pat@example.invalid', 'vitals-doc@example.invalid', 'vitals-out@example.invalid'].map(login));
    const put = (cookie, id, data) => call(`/api/v1/clinical/vitalReadings/${id}`, { data, baseVersion: 0 }, cookie);
    const now = new Date().toISOString();
    const reading = { patientId: patient.id, takenAt: now };

    assert.equal((await put(patientCookie, 'vr-empty', reading)).status, 400, 'at least one value');
    assert.match((await (await put(patientCookie, 'vr-bp', { ...reading, systolic: 80, diastolic: 120 })).json()).error, /first blood pressure number/);
    assert.equal((await put(patientCookie, 'vr-half', { ...reading, systolic: 120 })).status, 400, 'both blood pressure numbers');
    assert.equal((await put(patientCookie, 'vr-range', { ...reading, glucoseMmol: 90 })).status, 400);
    assert.equal((await put(patientCookie, 'vr-future', { ...reading, pulse: 70, takenAt: new Date(Date.now() + 86400000).toISOString() })).status, 400);
    assert.equal((await put(doctorCookie, 'vr-doc', { ...reading, pulse: 70 })).status, 403, 'only the patient records their own readings');

    const normal = await put(patientCookie, 'vr-1', { ...reading, systolic: 128, diastolic: 82, pulse: 74, weightKg: 71.5, dangers: ['faked'] });
    assert.equal(normal.status, 201);
    assert.deepEqual((await normal.json()).data.data.dangers, [], 'the server decides the danger signs');
    assert.equal(store.notifications(doctor.id).length, 0);

    const danger = await put(patientCookie, 'vr-2', { ...reading, systolic: 190, diastolic: 125, glucoseMmol: '2.4' });
    const saved = (await danger.json()).data.data;
    assert.equal(saved.glucoseMmol, 2.4, 'numbers are stored as numbers');
    assert.equal(saved.dangers.length, 2);
    for (const clinician of [doctor, nurse]) assert.match(store.notifications(clinician.id)[0].message, /danger range/);
    assert.ok(!store.notifications(doctor.id)[0].message.includes('190'), 'the alert carries no values');

    assert.equal((await call('/api/v1/clinical/vitalReadings/vr-1', { data: { ...reading, pulse: 60 }, baseVersion: 1 }, patientCookie)).status, 403, 'a reading is not edited afterwards');
    const seen = async cookie => (await (await call('/api/v1/clinical', undefined, cookie)).json()).data.records.filter(item => item.collection === 'vitalReadings').map(item => item.id).sort();
    assert.deepEqual(await seen(doctorCookie), ['vr-1', 'vr-2'], 'the doctor in charge sees them');
    assert.deepEqual(await seen(outsiderCookie), [], 'other clinicians do not');
  } finally { await new Promise(resolve => server.close(resolve)); store.close(); }
});
