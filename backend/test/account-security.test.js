const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store, hashPassword } = require('../store');
const { createApp } = require('../server');
const { totp, passwordProblem, STEP_SECONDS } = require('../account-security');

const baseConfig = { origin: 'http://localhost:8080', ready: false, fileEncryptionKey: '7b'.repeat(32) };

function client(base) {
  const jar = new Map();
  return {
    async call(path, body, method = body === undefined ? 'GET' : 'POST') {
      const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-HFA-Request': '1', Origin: baseConfig.origin, Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }, body: body === undefined ? undefined : JSON.stringify(body) });
      for (const line of response.headers.getSetCookie?.() || []) {
        const [pair, ...attributes] = line.split(';'); const [name, ...rest] = pair.split('='); const value = rest.join('=');
        if (!value || attributes.some(a => /expires=thu, 01 jan 1970/i.test(a.trim()))) jar.delete(name.trim()); else jar.set(name.trim(), value);
      }
      return response;
    }
  };
}
async function start(config) {
  const store = new Store();
  const server = createApp({ ...baseConfig, ...config }, store, {}).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  return { store, base: `http://127.0.0.1:${server.address().port}`, close: async () => { await new Promise(resolve => server.close(resolve)); store.close(); } };
}
const codeFor = (secret, offsetSteps = 0) => totp(secret.replace(/\s/g, ''), Math.floor(Date.now() / 1000 / STEP_SECONDS) + offsetSteps);

test('password rules refuse weak and personal passwords', () => {
  const user = { email: 'chinjiesylvestern@gmail.com', name: 'Chinjie Sylvester Nkeh' };
  for (const weak of ['short1!', 'superadmin@123', 'Password1234!', 'aaaaaaaaaaaa1', 'chinjiesylvestern99!', 'Sylvester#2026x']) assert.ok(passwordProblem(weak, user), weak);
  assert.equal(passwordProblem('mango river lantern 47', user), null);
});

test('changing a password needs the current one, enforces strength and signs out other devices', async () => {
  const app = await start({});
  try {
    const user = app.store.createUser({ name: 'Synthetic Nurse', email: 'nurse-pw@example.invalid', role: 'nurse' }, await hashPassword('Old-synthetic-pass-1'), 'active');
    const laptop = client(app.base), phone = client(app.base);
    for (const device of [laptop, phone]) assert.equal((await device.call('/api/auth/login', { email: 'nurse-pw@example.invalid', password: 'Old-synthetic-pass-1' })).status, 200);
    assert.equal((await laptop.call('/api/v1/account/password', { currentPassword: 'wrong-password', newPassword: 'mango river lantern 47' })).status, 401);
    assert.equal((await laptop.call('/api/v1/account/password', { currentPassword: 'Old-synthetic-pass-1', newPassword: 'password12345' })).status, 400);
    const changed = await laptop.call('/api/v1/account/password', { currentPassword: 'Old-synthetic-pass-1', newPassword: 'mango river lantern 47' });
    assert.equal(changed.status, 200);
    assert.equal((await laptop.call('/api/session')).status, 200, 'this device stays signed in');
    assert.equal((await phone.call('/api/session')).status, 401, 'other devices are signed out');
    assert.equal((await client(app.base).call('/api/auth/login', { email: 'nurse-pw@example.invalid', password: 'Old-synthetic-pass-1' })).status, 401);
    assert.equal((await client(app.base).call('/api/auth/login', { email: 'nurse-pw@example.invalid', password: 'mango river lantern 47' })).status, 200);
    assert.equal(app.store.auditLog().find(entry => entry.action === 'PASSWORD_CHANGED').targetName, user.name);
  } finally { await app.close(); }
});

test('two-step sign-in: every account must enroll; TOTP, recovery codes, replay protection, and admin tools are enforced', async () => {
  const app = await start({ requireMfa: true, requireAdminMfa: true });
  try {
    app.store.createUser({ name: 'Chief Admin', email: 'chief-mfa@example.invalid', role: 'admin' }, await hashPassword('Synthetic-admin-pass-9'), 'active');
    const doctor = app.store.createUser({ name: 'Dr Synthetic', email: 'doc-mfa@example.invalid', role: 'doctor' }, 'x', 'active');
    const browser = client(app.base);
    assert.equal((await (await browser.call('/api/config')).json()).requireMfa, true);
    const firstPassword = await browser.call('/api/auth/login', { email: 'chief-mfa@example.invalid', password: 'Synthetic-admin-pass-9' });
    assert.equal(firstPassword.status, 200);
    assert.equal((await firstPassword.json()).mfaSetupRequired, true, 'unenrolled accounts receive only a setup session');
    assert.equal((await browser.call('/api/v1/account/password', { currentPassword: 'Synthetic-admin-pass-9', newPassword: 'mango river lantern 47' })).status, 403);
    // Admin tools are locked until two-step sign-in is on.
    const locked = await browser.call('/api/v1/admin/audit');
    assert.equal(locked.status, 403);
    assert.equal((await locked.json()).code, 'mfa_required');
    assert.equal((await browser.call(`/api/v1/admin/impersonate/${doctor.id}`, {})).status, 403);

    const setup = await (await browser.call('/api/v1/account/mfa/setup', {})).json();
    assert.match(setup.qrSvg, /^<svg/);
    assert.equal(setup.secret.replace(/\s/g, '').length, 32);
    assert.equal((await browser.call('/api/v1/account/mfa/enable', { code: '000000' })).status, 400);
    const enabled = await browser.call('/api/v1/account/mfa/enable', { code: codeFor(setup.secret) });
    assert.equal(enabled.status, 200);
    const { recoveryCodes, user } = await enabled.json();
    assert.equal(recoveryCodes.length, 8);
    assert.equal(user.mfaEnabled, true);
    const stored = app.store.db.prepare('SELECT mfa_secret,mfa_recovery FROM users WHERE email=?').get('chief-mfa@example.invalid');
    assert.equal(stored.mfa_secret.includes(setup.secret.replace(/\s/g, '')), false, 'secret stored encrypted');
    assert.equal(stored.mfa_recovery.includes(recoveryCodes[0]), false, 'recovery codes stored hashed');
    assert.equal((await browser.call('/api/v1/admin/audit')).status, 200, 'admin tools unlocked');
    assert.equal((await browser.call('/api/v1/account/mfa/disable', { password: 'Synthetic-admin-pass-9', code: codeFor(setup.secret) })).status, 403, 'admins keep it on');

    // Signing in now needs the code.
    const fresh = client(app.base);
    const first = await (await fresh.call('/api/auth/login', { email: 'chief-mfa@example.invalid', password: 'Synthetic-admin-pass-9' })).json();
    assert.equal(first.mfaRequired, true);
    assert.equal(first.user, undefined, 'no account data before the code');
    assert.equal((await fresh.call('/api/session')).status, 401, 'no session before the code');
    assert.equal((await fresh.call('/api/auth/mfa', { challenge: first.challenge, code: '123456' })).status, 401);
    const nextCode = codeFor(setup.secret, 1); // the code used to enable was the current step; use the next one
    const signedIn = await fresh.call('/api/auth/mfa', { challenge: first.challenge, code: nextCode });
    assert.equal(signedIn.status, 200);
    assert.equal((await signedIn.json()).user.email, 'chief-mfa@example.invalid');
    // The same code cannot be used twice.
    const again = await (await client(app.base).call('/api/auth/login', { email: 'chief-mfa@example.invalid', password: 'Synthetic-admin-pass-9' })).json();
    assert.equal((await client(app.base).call('/api/auth/mfa', { challenge: again.challenge, code: nextCode })).status, 401);
    // A recovery code works once.
    const viaRecovery = client(app.base);
    const third = await (await viaRecovery.call('/api/auth/login', { email: 'chief-mfa@example.invalid', password: 'Synthetic-admin-pass-9' })).json();
    assert.equal((await viaRecovery.call('/api/auth/mfa', { challenge: third.challenge, code: recoveryCodes[0].toLowerCase() })).status, 200);
    const fourth = await (await client(app.base).call('/api/auth/login', { email: 'chief-mfa@example.invalid', password: 'Synthetic-admin-pass-9' })).json();
    assert.equal((await client(app.base).call('/api/auth/mfa', { challenge: fourth.challenge, code: recoveryCodes[0] })).status, 401);
    // Too many wrong codes ends the challenge.
    const guesser = client(app.base);
    const fifth = await (await guesser.call('/api/auth/login', { email: 'chief-mfa@example.invalid', password: 'Synthetic-admin-pass-9' })).json();
    for (let attempt = 0; attempt < 5; attempt++) await guesser.call('/api/auth/mfa', { challenge: fifth.challenge, code: String(100000 + attempt) });
    assert.equal((await guesser.call('/api/auth/mfa', { challenge: fifth.challenge, code: codeFor(setup.secret, 1) })).status, 429);
    assert.deepEqual(app.store.auditLog().map(entry => entry.action).filter(action => action.startsWith('MFA')).sort(), ['MFA_ENABLED', 'MFA_RECOVERY_CODE_USED']);
  } finally { await app.close(); }
});

test('non-admin accounts enroll MFA before portal access and must verify it at every later sign-in', async () => {
  const app = await start({ requireMfa: true });
  try {
    app.store.createUser({ name: 'Synthetic Pending Nurse', email: 'pending-mfa@example.invalid', role: 'nurse' }, await hashPassword('Synthetic-nurse-pass-9'), 'pending_approval');
    const browser = client(app.base);
    const initial = await (await browser.call('/api/auth/login', { email: 'pending-mfa@example.invalid', password: 'Synthetic-nurse-pass-9' })).json();
    assert.equal(initial.mfaSetupRequired, true);
    assert.equal(initial.user.role, 'nurse');
    assert.equal(initial.user.licenseNo, undefined, 'MFA enrollment response exposes only minimal account information');
    const pendingAccess = await browser.call('/api/v1/nurse/availability');
    assert.equal(pendingAccess.status, 403);
    assert.match((await pendingAccess.json()).error, /Complete your profile and required reviews/);
    app.store.createUser({ name: 'Synthetic Active Doctor', email: 'active-mfa@example.invalid', role: 'doctor' }, await hashPassword('Synthetic-active-pass-9'), 'active');
    const activeBrowser = client(app.base);
    await activeBrowser.call('/api/auth/login', { email: 'active-mfa@example.invalid', password: 'Synthetic-active-pass-9' });
    const activeAccess = await activeBrowser.call('/api/notifications');
    assert.equal(activeAccess.status, 403);
    assert.equal((await activeAccess.json()).code, 'mfa_required');
    const setup = await (await browser.call('/api/v1/account/mfa/setup', {})).json();
    const enabled = await browser.call('/api/v1/account/mfa/enable', { code: codeFor(setup.secret) });
    assert.equal(enabled.status, 200);
    assert.equal((await enabled.json()).user.mfaEnabled, true);
    assert.equal((await browser.call('/api/v1/nurse/availability')).status, 403, 'MFA does not bypass professional review');
    const later = await (await client(app.base).call('/api/auth/login', { email: 'pending-mfa@example.invalid', password: 'Synthetic-nurse-pass-9' })).json();
    assert.equal(later.mfaRequired, true);
    assert.equal((await client(app.base).call('/api/auth/mfa', { challenge: later.challenge, code: codeFor(setup.secret, 1) })).status, 200);
  } finally { await app.close(); }
});

test('Super Admin backup: a sign-in code by email when the phone is unavailable', async () => {
  const sent = [];
  let failing = false;
  const app = await start({ requireAdminMfa: true, mailTransport: { sendMail: async message => { if (failing) throw new Error('smtp down'); sent.push(message); } } });
  try {
    app.store.createUser({ name: 'Synthetic Owner', email: 'owner@example.com', role: 'admin' }, await hashPassword('Synthetic-admin-pass-9'), 'active');
    app.store.createUser({ name: 'Synthetic Nurse', email: 'nurse-mail@example.com', role: 'nurse' }, await hashPassword('Synthetic-nurse-pass-9'), 'active');
    const turnOn = async (email, password) => {
      const browser = client(app.base);
      await browser.call('/api/auth/login', { email, password });
      const setup = await (await browser.call('/api/v1/account/mfa/setup', {})).json();
      await browser.call('/api/v1/account/mfa/enable', { code: codeFor(setup.secret) });
      return browser;
    };
    const owner = await turnOn('owner@example.com', 'Synthetic-admin-pass-9');
    await turnOn('nurse-mail@example.com', 'Synthetic-nurse-pass-9');
    assert.deepEqual(await (await owner.call('/api/v1/account/mfa/email-backup')).json(), { eligible: true, sentTo: 'ow•••@example.com', configured: true });

    const login = async (browser, email, password) => (await browser.call('/api/auth/login', { email, password })).json();
    const phoneDown = client(app.base);
    const first = await login(phoneDown, 'owner@example.com', 'Synthetic-admin-pass-9');
    assert.equal(first.emailCode, 'ow•••@example.com', 'the sign-in screen offers the email option');
    const delivered = await phoneDown.call('/api/auth/mfa/email', { challenge: first.challenge });
    assert.equal(delivered.status, 200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'owner@example.com');
    const code = sent[0].subject.slice(0, 6);
    assert.match(code, /^\d{6}$/);
    assert.equal((await phoneDown.call('/api/auth/mfa/email', { challenge: first.challenge })).status, 429, 'a minute between emails');
    assert.equal((await phoneDown.call('/api/session')).status, 401, 'the email alone signs nobody in');
    const signedIn = await phoneDown.call('/api/auth/mfa', { challenge: first.challenge, code });
    assert.equal(signedIn.status, 200);
    assert.equal((await signedIn.json()).user.email, 'owner@example.com');
    // The code worked once, for that sign-in only.
    const second = await login(client(app.base), 'owner@example.com', 'Synthetic-admin-pass-9');
    assert.equal((await client(app.base).call('/api/auth/mfa', { challenge: second.challenge, code })).status, 401);
    // A wrong challenge gets nothing; every account with an email address (not only the Super Admin) can ask for one.
    assert.equal((await client(app.base).call('/api/auth/mfa/email', { challenge: 'x'.repeat(64) })).status, 401);
    const nurse = await login(client(app.base), 'nurse-mail@example.com', 'Synthetic-nurse-pass-9');
    assert.equal(nurse.method, 'authenticator_app');
    assert.equal(nurse.emailCode, 'nu••••••••@example.com');
    assert.equal(sent.length, 1, 'app users get an email only when they ask for one');
    // A mail failure says so and points to the other options.
    failing = true;
    const third = await login(client(app.base), 'owner@example.com', 'Synthetic-admin-pass-9');
    assert.equal((await client(app.base).call('/api/auth/mfa/email', { challenge: third.challenge })).status, 502);
    const actions = app.store.auditLog().map(entry => entry.action);
    for (const action of ['MFA_EMAIL_CODE_SENT', 'MFA_EMAIL_CODE_USED', 'MFA_EMAIL_CODE_FAILED']) assert.ok(actions.includes(action), action);
  } finally { await app.close(); }
});

test('without an email service the backup is not offered', async () => {
  const app = await start({ requireAdminMfa: true });
  try {
    app.store.createUser({ name: 'Synthetic Owner', email: 'owner2@example.com', role: 'admin' }, await hashPassword('Synthetic-admin-pass-9'), 'active');
    const browser = client(app.base);
    await browser.call('/api/auth/login', { email: 'owner2@example.com', password: 'Synthetic-admin-pass-9' });
    assert.deepEqual(await (await browser.call('/api/v1/account/mfa/email-backup')).json(), { eligible: true, sentTo: null, configured: false });
  } finally { await app.close(); }
});

test('codes by email: turning it on with a confirmation code, then a code emailed at every sign-in', async () => {
  const sent = [];
  const app = await start({ requireMfa: true, mailTransport: { sendMail: async message => { sent.push(message); } } });
  try {
    const patient = app.store.createUser({ name: 'Synthetic Patient', email: 'patient-mail@example.com', role: 'patient', profile: { subscription: { tier: 'standard', status: 'active', renewalDate: '2099-12-31' } } }, await hashPassword('Synthetic-patient-pass-9'), 'active');
    app.store.createUser({ name: 'Synthetic No Email', email: 'no-email@example.invalid', role: 'patient' }, await hashPassword('Synthetic-patient-pass-9'), 'active');
    const browser = client(app.base);
    assert.equal((await (await browser.call('/api/auth/login', { email: 'patient-mail@example.com', password: 'Synthetic-patient-pass-9' })).json()).mfaSetupRequired, true);
    assert.deepEqual(await (await browser.call('/api/v1/account/mfa/options')).json(), { email: 'pa••••••••••@example.com', emailAvailable: true, method: null });
    assert.equal(sent.length, 0, 'nothing is emailed until two-step sign-in is turned on');

    // Turning it on: a confirmation code to the account's own address.
    const started = await browser.call('/api/v1/account/mfa/email/start', {});
    assert.equal(started.status, 200);
    assert.equal(sent[0].to, 'patient-mail@example.com');
    assert.match(sent[0].subject, /^\d{6} is your HFA SilverStrong confirmation code$/);
    const setupCode = sent[0].subject.slice(0, 6);
    assert.equal((await browser.call('/api/v1/account/mfa/email/start', {})).status, 429, 'a minute between emails');
    assert.equal((await browser.call('/api/v1/account/mfa/email/confirm', { code: setupCode === '000000' ? '111111' : '000000' })).status, 400);
    const enabled = await browser.call('/api/v1/account/mfa/email/confirm', { code: setupCode });
    assert.equal(enabled.status, 200);
    const body = await enabled.json();
    assert.equal(body.user.mfaEnabled, true);
    assert.equal(body.recoveryCodes.length, 8);
    assert.equal((await browser.call('/api/notifications')).status, 200, 'the portal opens once it is on');
    assert.equal((await (await browser.call('/api/v1/account/mfa/options')).json()).method, 'email');

    // Every later sign-in: the code is emailed right after the password, and works once.
    const later = client(app.base);
    const login = await (await later.call('/api/auth/login', { email: 'patient-mail@example.com', password: 'Synthetic-patient-pass-9' })).json();
    assert.equal(login.mfaRequired, true);
    assert.equal(login.method, 'email');
    assert.equal(login.codeSentTo, 'pa••••••••••@example.com');
    assert.equal(sent.length, 2);
    assert.match(sent[1].subject, /^\d{6} is your HFA SilverStrong sign-in code$/);
    assert.equal((await later.call('/api/session')).status, 401, 'no session before the code');
    const code = sent[1].subject.slice(0, 6);
    assert.equal((await later.call('/api/auth/mfa/email', { challenge: login.challenge })).status, 429, 'resend waits a minute');
    assert.equal((await later.call('/api/auth/mfa', { challenge: login.challenge, code })).status, 200);
    assert.equal((await later.call('/api/notifications')).status, 200);
    // A recovery code also works when the email cannot be opened.
    const lost = client(app.base);
    const again = await (await lost.call('/api/auth/login', { email: 'patient-mail@example.com', password: 'Synthetic-patient-pass-9' })).json();
    assert.equal((await lost.call('/api/auth/mfa', { challenge: again.challenge, code })).status, 401, 'an old code does not work for a new sign-in');
    assert.equal((await lost.call('/api/auth/mfa', { challenge: again.challenge, code: body.recoveryCodes[0] })).status, 200);
    const actions = app.store.auditLog(100).filter(entry => entry.targetId === patient.id).map(entry => entry.action);
    for (const action of ['MFA_ENABLED', 'MFA_EMAIL_CODE_SENT', 'MFA_EMAIL_CODE_USED', 'MFA_RECOVERY_CODE_USED']) assert.ok(actions.includes(action), action);

    // An account without a real address is pointed to the authenticator app.
    const noEmail = client(app.base);
    await noEmail.call('/api/auth/login', { email: 'no-email@example.invalid', password: 'Synthetic-patient-pass-9' });
    assert.equal((await (await noEmail.call('/api/v1/account/mfa/options')).json()).email, null);
    assert.equal((await noEmail.call('/api/v1/account/mfa/email/start', {})).status, 400);
  } finally { await app.close(); }
});

test('codes by email need an email service; without one the app is offered instead', async () => {
  const app = await start({ requireMfa: true });
  try {
    app.store.createUser({ name: 'Synthetic Patient', email: 'patient-nomail@example.com', role: 'patient' }, await hashPassword('Synthetic-patient-pass-9'), 'active');
    const browser = client(app.base);
    await browser.call('/api/auth/login', { email: 'patient-nomail@example.com', password: 'Synthetic-patient-pass-9' });
    assert.deepEqual(await (await browser.call('/api/v1/account/mfa/options')).json(), { email: 'pa••••••••••••@example.com', emailAvailable: false, method: null });
    assert.equal((await browser.call('/api/v1/account/mfa/email/start', {})).status, 503);
    assert.equal((await browser.call('/api/v1/account/mfa/setup', {})).status, 200, 'the authenticator app still works');
  } finally { await app.close(); }
});
