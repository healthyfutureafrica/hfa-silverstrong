// Patients can cancel their upcoming appointments but cannot mark them completed or reopen them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store, hashPassword } = require('../store');
const { createApp } = require('../server');

const config = { origin: 'http://localhost:8080', ready: false, fileEncryptionKey: '8b'.repeat(32) };
const inDays = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

test('a patient may cancel an upcoming appointment; only the care team completes one', async () => {
  const store = new Store();
  const server = createApp(config, store, {}).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (path, body, cookie, method = body === undefined ? 'GET' : 'PUT') => fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-HFA-Request': '1', Origin: config.origin, ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    const pass = await hashPassword('Synthetic-pass-123');
    const doctor = store.createUser({ name: 'Dr Synthetic Cancel', email: 'cancel-doc@example.invalid', role: 'doctor', profile: { hospital: 'Synthetic Hospital' } }, pass, 'active');
    const patient = store.createUser({ name: 'Synthetic Cancel Patient', email: 'cancel-pat@example.invalid', role: 'patient', profile: { subscription: { tier: 'standard', status: 'active', amount: 3000, currency: 'XAF', renewalDate: '2099-12-31' } } }, pass, 'active');
    store.updateUser(patient.id, { assignedDoctor: doctor.id });
    const login = async email => (await call('/api/auth/login', { email, password: 'Synthetic-pass-123' }, undefined, 'POST')).headers.get('set-cookie').split(';')[0];
    const patientCookie = await login('cancel-pat@example.invalid'), doctorCookie = await login('cancel-doc@example.invalid');
    const put = (cookie, id, data, baseVersion) => call(`/api/v1/clinical/appointments/${id}`, { data, baseVersion }, cookie);
    const visit = { patientId: patient.id, doctorId: doctor.id, nurseId: '', date: inDays(5), time: '10:00', status: 'scheduled', mode: 'in_person' };

    assert.equal((await put(patientCookie, 'apt-a', visit, 0)).status, 201);
    assert.equal((await put(patientCookie, 'apt-a', { ...visit, status: 'completed' }, 1)).status, 403, 'a patient cannot mark a visit completed');
    const cancelled = await put(patientCookie, 'apt-a', { ...visit, status: 'cancelled', cancelReason: 'I feel better' }, 1);
    assert.equal(cancelled.status, 200, 'a patient can cancel');
    assert.equal((await put(patientCookie, 'apt-a', { ...visit, status: 'scheduled' }, 2)).status, 403, 'a cancelled visit is not reopened by the patient');

    assert.equal((await put(patientCookie, 'apt-b', { ...visit, time: '11:00' }, 0)).status, 201);
    assert.equal((await put(doctorCookie, 'apt-b', { ...visit, time: '11:00', status: 'completed' }, 1)).status, 200, 'the doctor completes the visit');
  } finally { await new Promise(resolve => server.close(resolve)); store.close(); }
});
