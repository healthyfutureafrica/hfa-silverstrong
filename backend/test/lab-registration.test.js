// The Lab portal registers lab technicians (not patients); an administrator approves them before they work.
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

test('a lab technician registers from the Lab portal and works once an administrator approves the account', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'hfa-lab-')), store = new Store(join(folder, 'hfa.sqlite'));
  store.createUser({ name: 'Synthetic Admin', email: 'admin-lab@example.invalid', role: 'admin' }, await hashPassword('Synthetic-admin-pass'), 'active');
  const server = createApp(config, store, {}).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const account = { name: 'Synthetic Lab Tech', email: 'new-lab@example.invalid', password: 'Synthetic-password-123', role: 'labtech' };
    // The laboratory, its region and town are required.
    assert.equal((await client(base)('/api/auth/register', account)).status, 400);
    const lab = client(base);
    const created = await lab('/api/auth/register', { ...account, laboratory: 'Synthetic Diagnostics', labRegion: 'littoral', labTown: 'Douala' });
    assert.equal(created.status, 201);
    const user = (await created.json()).user;
    assert.equal(user.role, 'labtech');
    assert.equal(user.status, 'pending_approval');
    assert.equal(user.laboratory, 'Synthetic Diagnostics');
    assert.ok(!user.onboardingRequired, 'nothing more to fill in: the account waits for approval');
    assert.ok(!user.subscription, 'lab technicians have no patient plan');
    assert.match(user.hfaId, /^HFA-/);
    assert.equal((await lab('/api/notifications')).status, 403, 'no portal access before approval');

    const admin = client(base);
    assert.equal((await admin('/api/auth/login', { email: 'admin-lab@example.invalid', password: 'Synthetic-admin-pass' })).status, 200);
    assert.equal((await admin(`/api/admin/users/${user.id}`, { status: 'active' }, 'PATCH')).status, 200);
    const signedIn = client(base);
    const login = await signedIn('/api/auth/login', { email: 'new-lab@example.invalid', password: 'Synthetic-password-123' });
    assert.equal(login.status, 200);
    assert.equal((await login.json()).user.status, 'active');
  } finally {
    await new Promise(resolve => server.close(resolve));
    store.close();
    rmSync(folder, { recursive: true, force: true });
  }
});
