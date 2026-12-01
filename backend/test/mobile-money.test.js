// The mobile money package: what HFA sends to MTN and Orange, how their answers are read, and a full Orange payment.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store, hashPassword } = require('../store');
const { createApp } = require('../server');
const { MtnMomoClient, OrangeMoneyClient, createProviders, mobileMoneySettings, orderIdOf } = require('../mobile-money');

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
/** A fake operator: `routes` answers by "METHOD path"; every call is recorded. */
function fakeOperator(routes) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const { pathname } = new URL(url);
    const call = { method: options.method || 'GET', path: pathname, headers: options.headers || {}, body: options.body };
    calls.push(call);
    const route = routes[`${call.method} ${pathname}`] || routes[`${call.method} ${pathname.replace(/[^/]+$/, '*')}`];
    if (!route) return json({ message: 'not found' }, 404);
    return route(call, calls);
  };
  return { calls, fetchImpl };
}
const orangeSettings = { baseUrl: 'https://om.example.invalid', tokenUrl: 'https://om.example.invalid/token', apiVersion: '1.0.2', consumerKey: 'ck', consumerSecret: 'cs', authToken: 'x-auth', merchantNumber: '691000000', pin: '2222' };

test('settings: an operator is switched on only when all its credentials are set', () => {
  assert.deepEqual(Object.keys(createProviders(mobileMoneySettings({}))), []);
  const both = mobileMoneySettings({ MTN_COLLECTION_SUBSCRIPTION_KEY: 'k', MTN_API_USER: 'u', MTN_API_KEY: 'p', MTN_TARGET_ENVIRONMENT: 'mtncameroon',
    ORANGE_CONSUMER_KEY: 'a', ORANGE_CONSUMER_SECRET: 'b', ORANGE_AUTH_TOKEN: 'c', ORANGE_MERCHANT_NUMBER: '+237 691 00 00 00', ORANGE_MERCHANT_PIN: '1234' });
  assert.equal(both.mtn_momo.currency, 'XAF');
  assert.equal(both.mtn_momo.baseUrl, 'https://proxy.momoapi.mtn.com');
  assert.equal(both.orange_money.merchantNumber, '691000000');
  assert.deepEqual(Object.keys(createProviders(both)), ['mtn_momo', 'orange_money']);
  assert.equal(mobileMoneySettings({ ORANGE_CONSUMER_KEY: 'a', ORANGE_CONSUMER_SECRET: 'b', ORANGE_AUTH_TOKEN: 'c', ORANGE_MERCHANT_NUMBER: '691000000' }).orange_money.ready, false, 'no PIN');
  assert.equal(mobileMoneySettings({}).mtn_momo.currency, 'EUR', 'the MTN sandbox charges EUR');
  const providers = createProviders(both, { origin: 'https://app.example.invalid' });
  assert.equal(providers.orange_money.msisdn('6 99 12 34 56'), '237699123456');
});

test('Orange Money: token, init, push and status are sent the way Orange expects', async () => {
  let tokens = 0, status = { status: 'PENDING' };
  const orange = fakeOperator({
    'POST /token': () => json({ access_token: `tok-${++tokens}`, token_type: 'Bearer', expires_in: 3600 }),
    'POST /omcoreapis/1.0.2/mp/init': () => json({ message: 'Payment request successfully initiated', data: { payToken: 'MP2412AB' } }),
    'POST /omcoreapis/1.0.2/mp/pay': () => json({ message: 'Merchant payment successfully initiated', data: { status: 'PENDING', payToken: 'MP2412AB', txnid: null } }),
    'GET /omcoreapis/1.0.2/mp/paymentstatus/*': () => json({ data: status })
  });
  const provider = createProviders({ orange_money: { ...orangeSettings, ready: true, currency: 'XAF', callbackSecret: 's'.repeat(32) } },
    { origin: 'https://app.example.invalid', clients: { orange_money: new OrangeMoneyClient({ ...orangeSettings, fetchImpl: orange.fetchImpl }) } }).orange_money;
  const paymentId = '7f3c2a10-1b2c-4d5e-8f90-123456789abc';
  assert.equal(orderIdOf(paymentId), '7f3c2a101b2c4d5e8f90');
  const started = await provider.start({ reference: provider.newReference(), paymentId, amount: 3000, currency: 'XAF', msisdn: '237699123456', description: 'HFA SilverStrong - Monthly plan' });
  assert.deepEqual(started, { reference: 'MP2412AB' });
  const [token, init, pay] = orange.calls;
  assert.equal(token.headers.Authorization, `Basic ${Buffer.from('ck:cs').toString('base64')}`);
  assert.equal(token.body, 'grant_type=client_credentials');
  assert.equal(init.headers.Authorization, 'Bearer tok-1');
  assert.equal(init.headers['X-AUTH-TOKEN'], 'x-auth');
  assert.deepEqual(JSON.parse(pay.body), { notifUrl: `https://app.example.invalid/api/v1/payments/webhooks/orange/${'s'.repeat(32)}`, channelUserMsisdn: '691000000', amount: '3000',
    subscriberMsisdn: '699123456', pin: '2222', orderId: '7f3c2a101b2c4d5e8f90', description: 'HFA SilverStrong - Monthly plan', payToken: 'MP2412AB' });
  assert.equal(tokens, 1, 'the token is reused');

  assert.equal((await provider.check('MP2412AB')).state, 'pending');
  status = { status: 'SUCCESSFULL', amount: 3000, txnid: 'MP241202.1200.A00001', confirmtxnstatus: '200', confirmtxnmessage: 'Successful' };
  assert.deepEqual(await provider.check('MP2412AB'), { state: 'successful', providerStatus: 'SUCCESSFULL', amount: 3000, currency: 'XAF', transactionId: 'MP241202.1200.A00001', reason: null });
  status = { status: 'FAILED', confirmtxnmessage: 'Solde insuffisant' };
  assert.deepEqual([(await provider.check('MP2412AB')).state, (await provider.check('MP2412AB')).reason], ['failed', 'Solde insuffisant']);
  status = { status: 'EXPIRED' };
  assert.equal((await provider.check('MP2412AB')).state, 'failed');
  assert.equal((await provider.check('om-unsent-123')).state, 'not_found', 'a payment never pushed is not looked up');
  assert.deepEqual(provider.callbackLookup({ payToken: 'MP2412AB', status: 'SUCCESSFULL' }), { paymentId: null, reference: 'MP2412AB' });
  assert.deepEqual(provider.callbackLookup({ data: { payToken: 'MP9' } }).reference, 'MP9');
});

test('Orange Money: refusals are certain, lost answers are not, and a refused merchant PIN is never retried', async () => {
  const scenarios = {
    initDown: { 'POST /omcoreapis/1.0.2/mp/init': () => json({}, 503) },
    pinRefused: { 'POST /omcoreapis/1.0.2/mp/pay': () => json({ data: { inittxnstatus: '00036', inittxnmessage: 'PIN invalide' } }, 417) },
    payLost: { 'POST /omcoreapis/1.0.2/mp/pay': () => { throw new Error('socket hang up'); } },
    payRefused: { 'POST /omcoreapis/1.0.2/mp/pay': () => json({ data: { inittxnmessage: 'Numero invalide' } }, 400) }
  };
  const outcome = {};
  const errors = [], originalError = console.error;
  console.error = message => errors.push(message);
  try {
    for (const [name, routes] of Object.entries(scenarios)) {
      const orange = fakeOperator({
        'POST /token': () => json({ access_token: 't', expires_in: 3600 }),
        'POST /omcoreapis/1.0.2/mp/init': () => json({ data: { payToken: `MP-${name}` } }), ...routes
      });
      const client = new OrangeMoneyClient({ ...orangeSettings, fetchImpl: orange.fetchImpl });
      const provider = createProviders({ orange_money: { ...orangeSettings, ready: true } }, { clients: { orange_money: client } }).orange_money;
      try { await provider.start({ paymentId: 'p', amount: 1000, currency: 'XAF', msisdn: '237699123456', description: 'x' }); outcome[name] = 'started'; }
      catch (error) { outcome[name] = { uncertain: error.uncertain, reference: error.reference, reason: error.reason }; }
      if (name === 'pinRefused') assert.equal(orange.calls.filter(call => call.path.endsWith('/mp/pay')).length, 1);
    }
  } finally { console.error = originalError; }
  assert.deepEqual(outcome.initDown, { uncertain: false, reference: null, reason: 'provider_unavailable' }, 'nothing was pushed, so nothing was charged');
  assert.deepEqual(outcome.pinRefused, { uncertain: false, reference: 'MP-pinRefused', reason: 'merchant_pin_refused' });
  assert.match(errors.join(' '), /ORANGE_MERCHANT_PIN/);
  assert.deepEqual(outcome.payLost, { uncertain: true, reference: 'MP-payLost', reason: null }, 'the push may have arrived: check later');
  assert.deepEqual(outcome.payRefused, { uncertain: false, reference: 'MP-payRefused', reason: 'Numero invalide' });
});

test('MTN MoMo: the request, the callback address and the status are read the way MTN sends them', async () => {
  let tokens = 0;
  const mtn = fakeOperator({
    'POST /collection/token/': () => json({ access_token: `mtn-${++tokens}`, expires_in: 3600 }),
    'POST /collection/v1_0/requesttopay': (call, calls) => calls.filter(c => c.path === '/collection/v1_0/requesttopay').length === 1 ? new Response(null, { status: 401 }) : new Response(null, { status: 202 }),
    'GET /collection/v1_0/requesttopay/*': () => json({ status: 'FAILED', reason: 'NOT_ENOUGH_FUNDS', amount: '9000', currency: 'XAF', externalId: 'pay-1' })
  });
  const settings = { baseUrl: 'https://mtn.example.invalid', subscriptionKey: 'sub', apiUser: 'user', apiKey: 'key', targetEnvironment: 'mtncameroon', currency: 'XAF', callbackSecret: 'm'.repeat(32), ready: true };
  const provider = createProviders({ mtn_momo: settings }, { origin: 'https://app.example.invalid', clients: { mtn_momo: new MtnMomoClient({ ...settings, fetchImpl: mtn.fetchImpl }) } }).mtn_momo;
  assert.equal(provider.msisdn('677 12 34 56'), '237677123456');
  const reference = provider.newReference();
  assert.deepEqual(await provider.start({ reference, paymentId: 'pay-1', amount: 9000, currency: 'XAF', msisdn: '237677123456', description: 'HFA SilverStrong - Consultation fee' }), { reference });
  const sent = mtn.calls.filter(call => call.path === '/collection/v1_0/requesttopay').at(-1);
  assert.equal(tokens, 2, 'a token refused early is renewed once');
  assert.equal(sent.headers['X-Reference-Id'], reference);
  assert.equal(sent.headers['X-Target-Environment'], 'mtncameroon');
  assert.equal(sent.headers['X-Callback-Url'], `https://app.example.invalid/api/v1/payments/webhooks/mtn/${'m'.repeat(32)}`);
  assert.deepEqual(JSON.parse(sent.body).payer, { partyIdType: 'MSISDN', partyId: '237677123456' });
  assert.deepEqual(await provider.check(reference), { state: 'failed', providerStatus: 'FAILED', amount: '9000', currency: 'XAF', transactionId: null, reason: 'NOT_ENOUGH_FUNDS' });
  const sandbox = createProviders({ mtn_momo: { ...settings, targetEnvironment: 'sandbox', currency: 'EUR' } }, { clients: { mtn_momo: {} } }).mtn_momo;
  assert.equal(sandbox.msisdn('46733123450'), '46733123450', 'MTN sandbox test numbers');
});

test('a patient pays with Orange Money: the plan activates only when Orange confirms the right amount', async () => {
  const store = new Store();
  const secret = 'o'.repeat(40);
  let payTokens = 0;
  const statuses = new Map();
  const orange = fakeOperator({
    'POST /token': () => json({ access_token: 't', expires_in: 3600 }),
    'POST /omcoreapis/1.0.2/mp/init': () => json({ data: { payToken: `MP-${++payTokens}` } }),
    'POST /omcoreapis/1.0.2/mp/pay': call => { statuses.set(JSON.parse(call.body).payToken, { status: 'PENDING' }); return json({ data: { status: 'PENDING' } }); },
    'GET /omcoreapis/1.0.2/mp/paymentstatus/*': call => json({ data: statuses.get(call.path.split('/').pop()) || {} }, statuses.has(call.path.split('/').pop()) ? 200 : 404)
  });
  const mtnRequests = [];
  const config = {
    origin: 'http://localhost:8080', ready: false, fileEncryptionKey: '4f'.repeat(32),
    mobileMoney: { mtn_momo: { ready: true, currency: 'XAF', targetEnvironment: 'mtncameroon' }, orange_money: { ...orangeSettings, ready: true, currency: 'XAF', callbackSecret: secret } },
    mobileMoneyClients: { mtn_momo: { requestToPay: async params => { mtnRequests.push(params); }, getStatus: async () => ({ status: 'PENDING' }) }, orange_money: new OrangeMoneyClient({ ...orangeSettings, fetchImpl: orange.fetchImpl }) }
  };
  const app = createApp(config, store, {});
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const request = (path, body, cookie, headers = { 'X-HFA-Request': '1', Origin: config.origin }) => fetch(url + path, {
    method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json', ...headers, ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body)
  });
  try {
    const registered = await request('/api/auth/register', { name: 'Synthetic Orange Payer', password: 'Synthetic-password-123', role: 'patient', subscriptionTier: 'standard', phone: '+237699000888' });
    const cookie = registered.headers.get('set-cookie').split(';')[0], patientId = (await registered.json()).user.id;
    const config_ = await (await request('/api/config')).json();
    assert.deepEqual([config_.paymentsAvailable, config_.subscriptionPaymentsAvailable, config_.paymentProviders], [true, true, ['mtn_momo', 'orange_money']]);
    const options = (await (await request('/api/v1/payments/options', undefined, cookie)).json()).data;
    assert.deepEqual(options.providers.map(provider => provider.id), ['mtn_momo', 'orange_money']);

    // The payer's choice wins over the prefix (numbers move between operators).
    const viaMtn = (await (await request('/api/v1/payments', { purpose: 'subscription', tier: 'standard', msisdn: '699000888', provider: 'mtn_momo', idempotencyKey: 'key-om-mtn-1' }, cookie)).json()).data.payment;
    assert.deepEqual([viaMtn.provider, mtnRequests.length, mtnRequests[0].msisdn], ['mtn_momo', 1, '237699000888']);
    // Without a choice, the number's original operator is used.
    const started = await request('/api/v1/payments', { purpose: 'subscription', tier: 'standard', msisdn: '6 99 00 08 88', idempotencyKey: 'key-om-plan-1' }, cookie);
    assert.equal(started.status, 202);
    const payment = (await started.json()).data.payment;
    assert.deepEqual([payment.provider, payment.amount, payment.currency, payment.status], ['orange_money', 3000, 'XAF', 'pending']);
    const pushed = JSON.parse(orange.calls.find(call => call.path.endsWith('/mp/pay')).body);
    assert.deepEqual([pushed.subscriberMsisdn, pushed.amount, pushed.orderId], ['699000888', '3000', orderIdOf(payment.id)]);
    assert.equal(store.db.prepare('SELECT provider_reference FROM payments WHERE id=?').get(payment.id).provider_reference, 'MP-1', 'the payToken is kept for status checks');

    // Orange's notification is not trusted on its own: only Orange's status settles the payment.
    assert.equal((await request('/api/v1/payments/webhooks/orange/wrong', { payToken: 'MP-1', status: 'SUCCESSFULL' }, undefined, {})).status, 404);
    assert.equal((await request(`/api/v1/payments/webhooks/orange/${secret}`, { payToken: 'MP-1', status: 'SUCCESSFULL' }, undefined, {})).status, 200);
    assert.equal(store.user(patientId).subscription.status, 'pending_payment');
    assert.equal((await request(`/api/v1/payments/webhooks/mtn/${secret}`, { externalId: payment.id }, undefined, {})).status, 404, 'MTN has no callback secret here');
    statuses.set('MP-1', { status: 'SUCCESSFULL', amount: 3000, txnid: 'MP241202.0001' });
    await request(`/api/v1/payments/webhooks/orange/${secret}`, { payToken: 'MP-1', status: 'SUCCESSFULL' }, undefined, {});
    const paid = (await (await request(`/api/v1/payments/${payment.id}`, undefined, cookie)).json()).data.payment;
    assert.deepEqual([paid.status, paid.financialTransactionId], ['successful', 'MP241202.0001']);
    assert.deepEqual([store.user(patientId).subscription.status, store.user(patientId).subscription.tier], ['active', 'standard']);

    // A confirmed but different amount fails; a payment Orange never received fails after a few checks.
    store.createUser({ name: 'Dr Synthetic Orange', email: 'om-doc@example.invalid', role: 'doctor', profile: { consultationFee: 10 } }, await hashPassword('Synthetic-doctor-pass'), 'active');
    store.updateUser(patientId, { profile: { onboardingRequired: false } });
    const doctorId = store.credentials('om-doc@example.invalid').id;
    const fee = (await (await request('/api/v1/payments', { purpose: 'consultation_fee', targetId: doctorId, msisdn: '699000888', provider: 'orange_money', idempotencyKey: 'key-om-fee-1' }, cookie)).json()).data.payment;
    assert.deepEqual([fee.amount, fee.status], [6000, 'pending']);
    statuses.set('MP-2', { status: 'SUCCESSFULL', amount: 600, txnid: 'MP-short' });
    assert.equal((await (await request(`/api/v1/payments/${fee.id}`, undefined, cookie)).json()).data.payment.failureReason, 'amount_mismatch');
    const lost = (await (await request('/api/v1/payments', { purpose: 'consultation_fee', targetId: doctorId, msisdn: '699000888', provider: 'orange_money', idempotencyKey: 'key-om-fee-2' }, cookie)).json()).data.payment;
    statuses.delete('MP-3');
    let state;
    for (let i = 0; i < 4; i++) state = (await (await request(`/api/v1/payments/${lost.id}`, undefined, cookie)).json()).data.payment;
    assert.deepEqual([state.status, state.failureReason], ['failed', 'not_received_by_provider']);
    const audit = store.db.prepare("SELECT details FROM audit_log WHERE action='PAYMENT_REQUESTED'").all().map(row => JSON.parse(row.details).provider);
    assert.ok(audit.includes('orange_money') && audit.includes('mtn_momo'), 'the operator is recorded');
  } finally { await new Promise(resolve => server.close(resolve)); store.close(); }
});
