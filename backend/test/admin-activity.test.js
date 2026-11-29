// New registrations and everything each account does are saved and visible to administrators.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { Store, hashPassword } = require('../store');
const { createApp } = require('../server');

const config = { origin: 'http://localhost:8080', ready: false, fileEncryptionKey: '9a'.repeat(32) };

function client(base) {
  let cookie = '';
  return async (path, body, method = body === undefined ? 'GET' : 'POST') => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-HFA-Request': '1', Origin: config.origin, ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = response.headers.get('set-cookie');
    if (set && /hfa_session=([^;]*)/.test(set)) cookie = `hfa_session=${set.match(/hfa_session=([^;]*)/)[1]}`;
    return response;
  };
}

test('administrators see every new registration with its sign-up stage and full activity history', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'hfa-activity-')), file = join(folder, 'hfa.sqlite');
  let store = new Store(file);
  store.createUser({ name: 'Synthetic Admin', email: 'admin-activity@example.invalid', role: 'admin' }, await hashPassword('Synthetic-admin-pass'), 'active');
  const server = createApp(config, store, {}).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    // A new patient registers, reports an action from the app, and signs out.
    const patient = client(base);
    const registered = await patient('/api/auth/register', { name: 'Synthetic New Patient', email: 'new-patient@example.invalid', password: 'Synthetic-password-123', role: 'patient', subscriptionTier: 'standard' });
    assert.equal(registered.status, 201);
    const patientId = (await registered.json()).user.id;
    assert.equal((await patient('/api/v1/activity-log', { action: 'UPDATE_HEALTH_PROFILE', resource: 'Medical Records' })).status, 204, 'app actions are saved even before payment and profile completion');
    assert.equal((await patient('/api/v1/activity-log', { action: 'not valid!' })).status, 400);
    assert.equal((await patient('/api/v1/activity-log', { action: 'XY', details: { nested: { no: 1 } } })).status, 400);
    assert.equal((await patient('/api/auth/logout', {})).status, 204);

    // A wrong password and a correct sign-in are recorded too.
    const again = client(base);
    assert.equal((await again('/api/auth/login', { email: 'new-patient@example.invalid', password: 'Wrong-password-000' })).status, 401);
    assert.equal((await again('/api/auth/login', { email: 'new-patient@example.invalid', password: 'Synthetic-password-123' })).status, 200);
    assert.equal((await again('/api/auth/login', { email: 'nobody@example.invalid', password: 'Wrong-password-000' })).status, 401);

    // A new doctor registers as well.
    const doctor = client(base);
    assert.equal((await doctor('/api/auth/register', { name: 'Dr Synthetic New', email: 'new-doctor@example.invalid', password: 'Synthetic-password-123', role: 'doctor' })).status, 201);

    // Patients cannot read the register or anyone's history.
    assert.equal((await again('/api/v1/admin/accounts')).status, 403);
    assert.equal((await again(`/api/v1/admin/audit?userId=${patientId}`)).status, 403);

    const admin = client(base);
    assert.equal((await admin('/api/auth/login', { email: 'admin-activity@example.invalid', password: 'Synthetic-admin-pass' })).status, 200);
    const accounts = (await (await admin('/api/v1/admin/accounts')).json()).data.accounts;
    assert.deepEqual(accounts.slice(0, 2).map(account => account.name), ['Dr Synthetic New', 'Synthetic New Patient'], 'newest registrations first');
    const listed = accounts.find(account => account.id === patientId);
    assert.equal(listed.role, 'patient');
    assert.equal(listed.onboardingRequired, true);
    assert.deepEqual([listed.subscription.tier, listed.subscription.status], ['standard', 'pending_payment']);
    assert.ok(listed.lastSignInAt && listed.lastActivityAt && listed.activityCount >= 5);
    assert.equal(accounts.find(account => account.name === 'Dr Synthetic New').status, 'pending_approval');

    const history = (await (await admin(`/api/v1/admin/audit?userId=${patientId}`)).json()).data.entries;
    const actions = history.map(entry => entry.action).reverse();
    assert.deepEqual(actions, ['ACCOUNT_REGISTERED', 'UPDATE_HEALTH_PROFILE', 'SIGNED_OUT', 'SIGN_IN_FAILED', 'SIGNED_IN']);
    assert.equal(history.find(entry => entry.action === 'ACCOUNT_REGISTERED').details.plan, 'standard');
    assert.deepEqual(history.find(entry => entry.action === 'UPDATE_HEALTH_PROFILE').details, { resource: 'Medical Records', source: 'app' });
    assert.equal(history.find(entry => entry.action === 'SIGN_IN_FAILED').details.reason, 'wrong_password');
    assert.ok(history.every(entry => entry.actorId === patientId || entry.targetId === patientId));
    assert.equal((await (await admin('/api/v1/admin/audit?action=SIGN_IN_FAILED')).json()).data.entries.length, 1, 'unknown sign-in names are not stored');
    assert.equal((await admin('/api/v1/admin/audit?userId=missing-user')).status, 404);
    assert.equal((await admin('/api/v1/admin/audit?limit=5000')).status, 400);

    // Everything is saved in the database file: after a full restart the accounts and history are still there.
    await new Promise(resolve => server.close(resolve));
    store.close();
    store = new Store(file);
    const restarted = createApp(config, store, {}).listen(0, '127.0.0.1');
    await new Promise(resolve => restarted.once('listening', resolve));
    try {
      const later = client(`http://127.0.0.1:${restarted.address().port}`);
      assert.equal((await later('/api/auth/login', { email: 'admin-activity@example.invalid', password: 'Synthetic-admin-pass' })).status, 200);
      const kept = (await (await later('/api/v1/admin/accounts')).json()).data.accounts;
      assert.ok(kept.some(account => account.id === patientId));
      const keptHistory = (await (await later(`/api/v1/admin/audit?userId=${patientId}`)).json()).data.entries;
      assert.ok(keptHistory.some(entry => entry.action === 'UPDATE_HEALTH_PROFILE'));
    } finally { await new Promise(resolve => restarted.close(resolve)); }
  } finally { server.close(); store.close(); rmSync(folder, { recursive: true, force: true }); }
});
