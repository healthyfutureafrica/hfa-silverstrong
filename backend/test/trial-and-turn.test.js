// Free trial for new patients, and the Cloudflare call relay (TURN).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store } = require('../store');
const { createApp } = require('../server');
const { trialSubscription, grantTrialsToUnpaid } = require('../trial');
const { callIceServers, resetCloudflareTurn } = require('../calls');

test('a new patient gets the chosen plan free for the trial days, and payment starts after the trial', () => {
  const now = new Date('2026-12-01T10:00:00Z');
  const trial = trialSubscription('premium', 30, now);
  assert.equal(trial.status, 'active');
  assert.equal(trial.trial, true);
  assert.equal(trial.startDate, '2026-12-01');
  assert.equal(trial.renewalDate, '2026-12-31');
  assert.equal(trial.monthlyVisitsAllowed, 1);
  assert.equal(trial.amount, 10000, 'the price shown is what the plan costs after the trial');
});

test('patients who registered earlier and never paid get the trial once; paid patients are left alone', () => {
  const store = new Store();
  try {
    const unpaid = store.createUser({ name: 'Synthetic Unpaid', email: 'unpaid@example.invalid', role: 'patient', profile: { subscription: { tier: 'standard', status: 'pending_payment', paymentStatus: 'due' } } }, 'x', 'active');
    const paid = { tier: 'essential', status: 'active', renewalDate: '2099-01-01', paymentId: 'pay-1' };
    const payer = store.createUser({ name: 'Synthetic Paid', email: 'paid@example.invalid', role: 'patient', profile: { subscription: paid } }, 'x', 'active');
    assert.equal(grantTrialsToUnpaid(store, 0), 0, 'PATIENT_TRIAL_DAYS=0 turns it off');
    assert.equal(grantTrialsToUnpaid(store, 30), 1);
    assert.equal(store.user(unpaid.id).subscription.trial, true);
    assert.equal(store.user(unpaid.id).subscription.tier, 'standard');
    assert.deepEqual(store.user(payer.id).subscription, paid);
    assert.equal(grantTrialsToUnpaid(store, 30), 0, 'only once');
    assert.ok(store.auditLog(10, { userId: unpaid.id }).some(entry => entry.action === 'FREE_TRIAL_STARTED'));
  } finally { store.close(); }
});

test('registration starts the free trial when it is on, so the portal opens without a payment', async () => {
  const config = { origin: 'http://localhost:8080', ready: false, fileEncryptionKey: '8c'.repeat(32), requireMfa: false, patientTrialDays: 30 };
  const store = new Store();
  const server = createApp(config, store, {}).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const response = await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-HFA-Request': '1', Origin: config.origin },
      body: JSON.stringify({ name: 'Synthetic Trial Patient', email: 'trial-patient@example.invalid', password: 'Synthetic-pass-123', role: 'patient', subscriptionTier: 'premium' }) });
    assert.equal(response.status, 201, await response.clone().text());
    const user = store.user(store.credentials('trial-patient@example.invalid').id);
    assert.equal(user.subscription.status, 'active');
    assert.equal(user.subscription.trial, true);
    assert.equal(user.subscription.tier, 'premium');
    assert.ok(store.auditLog(10, { userId: user.id }).some(entry => entry.action === 'ACCOUNT_REGISTERED' && JSON.parse(JSON.stringify(entry.details)).freeTrialDays === 30));
  } finally { await new Promise(resolve => server.close(resolve)); store.close(); }
});

test('calls get Cloudflare relay credentials when configured, without port 53, reused, and fall back to STUN', async () => {
  resetCloudflareTurn();
  const env = { CLOUDFLARE_TURN_KEY_ID: 'key123', CLOUDFLARE_TURN_API_TOKEN: 'token' };
  let calls = 0;
  const fetcher = async (url, options) => {
    calls++;
    assert.match(url, /\/v1\/turn\/keys\/key123\/credentials\/generate-ice-servers$/);
    assert.equal(options.headers.Authorization, 'Bearer token');
    return { ok: true, json: async () => ({ iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.cloudflare.com:53'] },
      { urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turn:turn.cloudflare.com:53?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'], username: 'u', credential: 'c' }] }) };
  };
  const servers = await callIceServers(env, fetcher);
  assert.equal(servers[0].urls[0], 'stun:stun.l.google.com:19302');
  const relay = servers.find(item => item.username === 'u');
  assert.deepEqual(relay.urls, ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp']);
  await callIceServers(env, fetcher);
  assert.equal(calls, 1, 'credentials are reused');

  resetCloudflareTurn();
  const original = console.error; console.error = () => {};
  try {
    const fallback = await callIceServers(env, async () => ({ ok: false, status: 401 }));
    assert.equal(fallback.length, 1, 'STUN only when Cloudflare refuses');
  } finally { console.error = original; resetCloudflareTurn(); }
  assert.equal((await callIceServers({}, () => { throw new Error('not called'); })).length, 1, 'no relay settings, no request');
});
