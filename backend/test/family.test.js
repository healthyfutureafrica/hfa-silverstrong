// Family accounts: a patient adds family members, manages their care in a separate session, and returns.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store, hashPassword } = require('../store');
const { createApp } = require('../server');

const config = { origin: 'http://localhost:8080', ready: false, fileEncryptionKey: '8b'.repeat(32), requireMfa: true };


test('a guardian adds family members, manages their care under their plan, and returns to their own account', async () => {
  const store = new Store();
  const server = createApp(config, store, {}).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const pass = await hashPassword('Synthetic-pass-123');
    const doctor = store.createUser({ name: 'Dr Synthetic Family', email: 'family-doc@example.invalid', role: 'doctor', profile: { hospital: 'Synthetic Hospital' } }, pass, 'active');
    const plan = { tier: 'premium', status: 'active', amount: 10000, currency: 'XAF', renewalDate: '2099-12-31' };
    const guardian = store.createUser({ name: 'Synthetic Guardian', email: 'guardian@example.invalid', role: 'patient', profile: { onboardingRequired: false, subscription: plan } }, pass, 'active');
    store.updateUser(guardian.id, { assignedDoctor: doctor.id });
    // The guardian has two-step sign-in, so the test marks it enrolled (the family session must not ask again).
    store.db.prepare('UPDATE users SET mfa_enabled_at=? WHERE id=?').run(new Date().toISOString(), guardian.id);
    const otherParent = store.createUser({ name: 'Synthetic Other', email: 'other-parent@example.invalid', role: 'patient', profile: { onboardingRequired: false, subscription: plan } }, pass, 'active');
    store.db.prepare('UPDATE users SET mfa_enabled_at=? WHERE id=?').run(new Date().toISOString(), otherParent.id);

    // Sign in by creating the session directly (the test skips the authenticator code).
    const token = store.createSession(guardian.id);
    const withSession = async (path, body, method) => { const r = await fetch(base + path, { method: method || (body === undefined ? 'GET' : 'POST'), headers: { 'Content-Type': 'application/json', 'X-HFA-Request': '1', Origin: config.origin, Cookie: `hfa_session=${token}` }, body: body === undefined ? undefined : JSON.stringify(body) }); return r; };

    assert.equal((await withSession('/api/v1/family', { name: '<b>x</b>', relationship: 'child', dateOfBirth: '2018-04-02' })).status, 400);
    assert.equal((await withSession('/api/v1/family', { name: 'Amina Guardian', relationship: 'child', dateOfBirth: '2099-01-01' })).status, 400, 'no birth date in the future');
    const added = await withSession('/api/v1/family', { name: 'Amina Guardian', relationship: 'child', dateOfBirth: '2018-04-02', gender: 'female' });
    assert.equal(added.status, 201);
    const amina = (await added.json()).data.member;
    assert.match(amina.hfaId, /^HFA-/);
    for (const name of ['Bih Guardian', 'Ako Guardian', 'Mama Guardian']) assert.equal((await withSession('/api/v1/family', { name, relationship: 'parent', dateOfBirth: '1950-06-01' })).status, 201);
    assert.equal((await withSession('/api/v1/family', { name: 'Fifth Member', relationship: 'other', dateOfBirth: '1990-01-01' })).status, 409, 'up to 4 members');
    assert.equal((await (await withSession('/api/v1/family')).json()).data.members.length, 4);

    const memberRecord = store.user(amina.id);
    assert.equal(memberRecord.email, '', 'no email of their own');
    assert.equal(memberRecord.subscription.tier, 'premium', 'covered by the guardian’s plan');
    assert.equal(memberRecord.assignedDoctor, doctor.id, 'same doctor as the guardian to start with');

    // Manage Amina's care: the browser switches session and keeps the guardian's waiting.
    const guardianToken = store.createSession(guardian.id);
    assert.equal((await fetch(base + '/api/session', { headers: { Cookie: `hfa_session=${guardianToken}` } })).status, 200);
    const switchResponse = await fetch(base + `/api/v1/family/${amina.id}/switch`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HFA-Request': '1', Origin: config.origin, Cookie: `hfa_session=${guardianToken}` }, body: '{}' });
    assert.equal(switchResponse.status, 200);
    const switched = await switchResponse.json();
    assert.equal(switched.user.id, amina.id);
    assert.equal(switched.actingGuardian.id, guardian.id);
    const cookies = Object.fromEntries((switchResponse.headers.getSetCookie?.() || []).map(line => line.split(';')[0].split('=')));
    assert.equal(cookies.hfa_family_return, guardianToken, 'the guardian session waits in its own cookie');
    const memberCookie = `hfa_session=${cookies.hfa_session}; hfa_family_return=${cookies.hfa_family_return}`;
    const asMember = (path, body, method) => fetch(base + path, { method: method || (body === undefined ? 'GET' : 'POST'), headers: { 'Content-Type': 'application/json', 'X-HFA-Request': '1', Origin: config.origin, Cookie: memberCookie }, body: body === undefined ? undefined : JSON.stringify(body) });

    const session = await (await asMember('/api/session')).json();
    assert.equal(session.user.id, amina.id, 'no two-step setup asked for a family member');
    assert.equal(session.actingGuardian.name, 'Synthetic Guardian');
    assert.equal((await asMember('/api/v1/family')).status, 403, 'family is managed from the guardian’s own account');
    // The member's profile is still to be completed, so the portal is closed except the profile and leaving.
    assert.equal((await asMember('/api/notifications')).status, 403);
    store.updateUser(amina.id, { profile: { onboardingRequired: false } });
    assert.equal((await asMember('/api/notifications')).status, 200, 'covered by the guardian’s paid plan');
    const visit = { patientId: amina.id, doctorId: doctor.id, nurseId: '', date: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), time: '10:00', status: 'scheduled', mode: 'in_person' };
    assert.equal((await asMember('/api/v1/clinical/appointments/apt-amina', { data: visit, baseVersion: 0 }, 'PUT')).status, 201, 'the guardian books for the child');
    assert.equal((await asMember('/api/v1/me/offline-key')).status, 403, 'no offline copy of a family member on the guardian’s phone');
    store.db.prepare('INSERT INTO notifications VALUES (?,?,?,?,?)').run('n-amina', amina.id, 'Your lab result is ready.', 'Lab Results', new Date().toISOString());
    assert.ok(store.notifications(guardian.id).some(item => item.message === 'Amina Guardian: Your lab result is ready.'), 'the guardian sees family members’ notifications');

    // Return to the guardian's own account.
    const back = await asMember('/api/v1/family/return', {});
    assert.equal(back.status, 200);
    assert.equal((await back.json()).user.id, guardian.id);
    assert.equal((await asMember('/api/session')).status, 401, 'the family member session is closed');

    // Other patients cannot manage someone else's family member.
    const otherToken = store.createSession(store.credentials('other-parent@example.invalid').id);
    const other = (path, method = 'POST') => fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-HFA-Request': '1', Origin: config.origin, Cookie: `hfa_session=${otherToken}` }, body: '{}' });
    assert.equal((await other(`/api/v1/family/${amina.id}/switch`)).status, 404);
    assert.equal((await other(`/api/v1/family/${amina.id}`, 'DELETE')).status, 404);
    // A family member cannot sign in by themselves.
    assert.equal((await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HFA-Request': '1', Origin: config.origin }, body: JSON.stringify({ email: store.db.prepare('SELECT email FROM users WHERE id=?').get(amina.id).email, password: 'anything-123456' }) })).status, 401);

    // Removing a member ends any session of theirs; the guardian's actions are in the audit log.
    assert.equal((await withSession(`/api/v1/family/${amina.id}`, undefined, 'DELETE')).status, 204);
    assert.equal((await withSession('/api/v1/family')).status, 200);
    const actions = store.auditLog(100, { userId: amina.id }).map(entry => entry.action);
    for (const action of ['FAMILY_MEMBER_ADDED', 'FAMILY_CARE_START', 'FAMILY_CARE_STOP', 'FAMILY_MEMBER_REMOVED']) assert.ok(actions.includes(action), action);
  } finally { await new Promise(resolve => server.close(resolve)); store.close(); }
});
