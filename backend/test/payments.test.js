const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store, hashPassword } = require('../store');
const { createApp } = require('../server');
const { cameroonMobile, guessOperator } = require('../mobile-money');

const base = { origin: 'http://localhost:8080', ready: false, fileEncryptionKey: '4f'.repeat(32) };
const secret = 'c'.repeat(40);

async function startServer(store, config) {
  const app = createApp(config, store, {});
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const request = (path, body, cookie, method = body === undefined ? 'GET' : 'POST', headers = { 'X-HFA-Request': '1', Origin: config.origin }) => fetch(url + path, {
    method, headers: { 'Content-Type': 'application/json', ...headers, ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { app, request, close: () => new Promise(resolve => server.close(resolve)) };
}
const cookieOf = response => response.headers.get('set-cookie').split(';')[0];

test('Cameroon mobile numbers are checked before any request is sent; the prefix only suggests the operator', () => {
  assert.equal(cameroonMobile('6 77 12 34 56'), '237677123456');
  assert.equal(cameroonMobile('+237 650 12 34 56'), '237650123456');
  assert.equal(cameroonMobile('00237 699 12 34 56'), '237699123456');
  assert.equal(cameroonMobile('233123456'), null, 'not a mobile number');
  assert.equal(cameroonMobile('46733123450'), null, 'not a Cameroon number');
  assert.deepEqual(['677123456', '652123456', '681123456', '699123456', '657123456', '687123456', '620123456'].map(guessOperator),
    ['mtn_momo', 'mtn_momo', 'mtn_momo', 'orange_money', 'orange_money', 'orange_money', null]);
});

test('without MTN credentials nothing is ever charged or marked paid', async () => {
  const store = new Store();
  const app = await startServer(store, base);
  try {
    const registered = await app.request('/api/auth/register', { name: 'Synthetic Patient Una', password: 'Synthetic-password-123', role: 'patient', subscriptionTier: 'essential', phone: '+237677000555' });
    const patient = cookieOf(registered), patientUser=(await registered.json()).user;
    store.updateUser(patientUser.id,{profile:{onboardingRequired:false}});
    assert.equal((await (await app.request('/api/config')).json()).paymentsAvailable, false);
    assert.equal((await (await app.request('/api/v1/payments/options', undefined, patient)).json()).data.available, false);
    const refused = await app.request('/api/v1/payments', { purpose: 'appointment_reschedule', msisdn: '677000555', idempotencyKey: 'key-00000001' }, patient);
    assert.equal(refused.status, 503);
    assert.equal((await refused.json()).code, 'payments_unavailable');
  } finally { await app.close(); store.close(); }
});

test('patients pay with MTN MoMo for server-priced items; results come only from MTN and paid plans activate only after success', async () => {
  const store = new Store();
  const requests = [], statuses = new Map();
  const mtnClient = {
    requestToPay: async params => { requests.push(params); statuses.set(params.referenceId, { status: 'PENDING' }); },
    getStatus: async reference => statuses.get(reference) || { status: 'NOT_FOUND' }
  };
  const config = { ...base, mobileMoney: { mtn_momo: { ready: true, currency: 'XAF', targetEnvironment: 'mtncameroon', callbackSecret: secret } }, mobileMoneyClients: { mtn_momo: mtnClient } };
  const app = await startServer(store, config);
  try {
    store.createUser({ name: 'Dr Synthetic Fee', email: 'fee-doc@example.invalid', role: 'doctor', profile: { consultationFee: 15 } }, await hashPassword('Synthetic-doctor-pass'), 'active');
    const doctor = store.user(store.credentials('fee-doc@example.invalid').id);
    const patientResponse = await app.request('/api/auth/register', { name: 'Synthetic Patient Payer', password: 'Synthetic-password-123', role: 'patient', subscriptionTier: 'essential', phone: '+237677000666' });
    const patientData=await patientResponse.json(),patient = cookieOf(patientResponse), patientId = patientData.user.id;
    store.updateUser(patientId,{profile:{onboardingRequired:false}});
    const lockedPortal=await app.request('/api/notifications',undefined,patient);
    assert.equal(lockedPortal.status,403,'pending payment cannot access the patient portal');
    assert.equal((await lockedPortal.json()).code,'subscription_required');
    const lockedPayment=await app.request('/api/v1/payments',{purpose:'appointment_reschedule',msisdn:'677000666',idempotencyKey:'locked-fee-0001'},patient);
    assert.equal(lockedPayment.status,403,'an unpaid patient may only pay a subscription');
    const doctorCookie = cookieOf(await app.request('/api/auth/login', { email: 'fee-doc@example.invalid', password: 'Synthetic-doctor-pass' }));
    assert.equal((await (await app.request('/api/config')).json()).paymentsAvailable, true);

    // The server sets the amount from the doctor's profile (USD 15 = XAF 9,000); the browser cannot change it.
    const pay = body => app.request('/api/v1/payments', body, patient);
    const orangeOff = await pay({ purpose: 'subscription', tier: 'essential', msisdn: '699000666', provider: 'orange_money', idempotencyKey: 'key-orange-1' });
    assert.equal(orangeOff.status, 400, 'Orange Money is not configured here');
    assert.match((await orangeOff.json()).error, /Orange Money is not available yet\. Pay with MTN Mobile Money/);
    assert.equal((await pay({ purpose: 'subscription', tier: 'essential', msisdn: '22 33 44 55', idempotencyKey: 'key-badnum-1' })).status, 400, 'not a mobile number');
    assert.deepEqual((await (await app.request('/api/config')).json()).paymentProviders, ['mtn_momo']);
    assert.equal((await app.request('/api/v1/payments', { purpose: 'consultation_fee', targetId: doctor.id, msisdn: '677000666', idempotencyKey: 'key-doctor-1' }, doctorCookie)).status, 403, 'only patients pay');

    // All monthly plans have exact server-set XAF prices; only provider-confirmed payments activate one.
    const essential = (await (await pay({ purpose: 'subscription', tier: 'essential', msisdn: '677000666', idempotencyKey: 'key-essential-1' })).json()).data.payment;
    const standard = (await (await pay({ purpose: 'subscription', tier: 'standard', msisdn: '677000666', idempotencyKey: 'key-standard-1' })).json()).data.payment;
    const plan = (await (await pay({ purpose: 'subscription', tier: 'premium', msisdn: '677000666', idempotencyKey: 'key-premium-1' })).json()).data.payment;
    assert.deepEqual([essential.amount, standard.amount, plan.amount], [1000, 3000, 10000]);
    assert.equal(store.user(patientId).subscription.status, 'pending_payment', 'plan selection alone does not activate the subscription');
    assert.equal((await app.request(`/api/v1/payments/webhooks/mtn/wrong`, { externalId: plan.id }, undefined, 'POST', {})).status, 404);
    await app.request(`/api/v1/payments/webhooks/mtn/${secret}`, { externalId: plan.id, status: 'SUCCESSFUL' }, undefined, 'POST', {});
    assert.equal(store.user(patientId).subscription.status, 'pending_payment', 'a callback alone is not trusted');
    statuses.set(requests[2].referenceId, { status: 'SUCCESSFUL', amount: '10000', currency: 'XAF' });
    await app.request(`/api/v1/payments/webhooks/mtn/${secret}`, { externalId: plan.id, status: 'SUCCESSFUL' }, undefined, 'POST', {});
    assert.deepEqual([store.user(patientId).subscription.tier, store.user(patientId).subscription.status, store.user(patientId).subscription.amount, store.user(patientId).subscription.currency], ['premium', 'active', 10000, 'XAF']);
    assert.equal((await app.request('/api/notifications',undefined,patient)).status,200,'confirmed payment unlocks the portal');
    assert.equal((await pay({ purpose: 'consultation_fee', targetId: doctor.id, msisdn: '699000666', provider: 'orange_money', idempotencyKey: 'key-orange-2' })).status, 400, 'Orange Money is not configured here');
    const started = await pay({ purpose: 'consultation_fee', targetId: doctor.id, msisdn: '6 77 00 06 66', idempotencyKey: 'key-consult-1', amount: 1 });
    assert.equal(started.status, 400, 'an amount sent by the browser is refused');
    const accepted = await pay({ purpose: 'consultation_fee', targetId: doctor.id, msisdn: '6 77 00 06 66', idempotencyKey: 'key-consult-1' });
    assert.equal(accepted.status, 202);
    const payment = (await accepted.json()).data.payment;
    assert.deepEqual([payment.amount, payment.currency, payment.status], [9000, 'XAF', 'pending']);
    assert.equal(requests[3].msisdn, '237677000666');
    assert.equal(requests[3].amount, 9000);
    // Retrying with the same key never charges twice.
    assert.equal((await pay({ purpose: 'consultation_fee', targetId: doctor.id, msisdn: '677000666', idempotencyKey: 'key-consult-1' })).status, 200);
    assert.equal(requests.length, 4);
    // Still pending until MTN says otherwise; then successful.
    assert.equal((await (await app.request(`/api/v1/payments/${payment.id}`, undefined, patient)).json()).data.payment.status, 'pending');
    statuses.set(requests[3].referenceId, { status: 'SUCCESSFUL', amount: '9000', currency: 'XAF', financialTransactionId: 'mtn-tx-1' });
    const done = (await (await app.request(`/api/v1/payments/${payment.id}`, undefined, patient)).json()).data.payment;
    assert.equal(done.status, 'successful');
    assert.equal(done.financialTransactionId, 'mtn-tx-1');
    assert.equal((await app.request(`/api/v1/payments/${payment.id}`, undefined, doctorCookie)).status, 404, 'payments are private');
    // A reported amount that differs from what was asked fails the payment.
    const odd = (await (await pay({ purpose: 'appointment_reschedule', msisdn: '677000666', idempotencyKey: 'key-resched-1' })).json()).data.payment;
    assert.equal(odd.amount, 3000);
    statuses.set(requests[4].referenceId, { status: 'SUCCESSFUL', amount: '300', currency: 'XAF' });
    assert.equal((await (await app.request(`/api/v1/payments/${odd.id}`, undefined, patient)).json()).data.payment.failureReason, 'amount_mismatch');
    const activeSubscription=store.user(patientId).subscription;
    store.updateUser(patientId,{profile:{subscription:{...activeSubscription,renewalDate:'2000-01-01'}}});
    const expiredPortal=await app.request('/api/notifications',undefined,patient);
    assert.equal(expiredPortal.status,403,'access ends when the paid month expires');
    assert.equal((await expiredPortal.json()).code,'subscription_required');
    store.updateUser(patientId,{profile:{subscription:activeSubscription}});
    // The worker settles pending payments in the background.
    const visit = (await (await pay({ purpose: 'nurse_home_visit', targetId: doctor.id, msisdn: '677000666', idempotencyKey: 'key-visit-1' })).json());
    assert.match(visit.error, /active nurse/);
    const list = (await (await app.request('/api/v1/payments', undefined, patient)).json()).data.payments;
    assert.equal(list.length, 5);
    const log = store.db.prepare("SELECT action FROM audit_log WHERE action LIKE 'PAYMENT_%'").all().map(row => row.action);
    assert.ok(log.includes('PAYMENT_REQUESTED') && log.includes('PAYMENT_SUCCEEDED') && log.includes('PAYMENT_FAILED'));
    assert.equal((await app.request('/api/v1/subscription/free', {}, patient)).status, 404, 'there is no free subscription endpoint');
    assert.equal((await pay({ purpose: 'subscription', tier: 'free', msisdn: '677000666', idempotencyKey: 'key-free-plan-1' })).status, 400, 'free is not a valid paid plan');
  } finally { await app.close(); store.close(); }
});

test('a new patient pays the subscription at registration and completes the profile afterwards', async () => {
  const store = new Store();
  const requests = [], statuses = new Map();
  const mtnClient = {
    requestToPay: async params => { requests.push(params); statuses.set(params.referenceId, { status: 'PENDING' }); },
    getStatus: async reference => statuses.get(reference) || { status: 'NOT_FOUND' }
  };
  const app = await startServer(store, { ...base, mobileMoney: { mtn_momo: { ready: true, currency: 'XAF', targetEnvironment: 'mtncameroon', callbackSecret: secret } }, mobileMoneyClients: { mtn_momo: mtnClient } });
  try {
    const registered = await app.request('/api/auth/register', { name: 'Synthetic New Patient', password: 'Synthetic-password-123', role: 'patient', subscriptionTier: 'standard', phone: '+237677000777' });
    const patient = cookieOf(registered), patientId = (await registered.json()).user.id;
    assert.equal(store.user(patientId).onboardingRequired, true, 'the profile is still to be completed');
    assert.equal((await app.request('/api/v1/payments/options', undefined, patient)).status, 200);
    const started = await app.request('/api/v1/payments', { purpose: 'subscription', tier: 'standard', msisdn: '677000777', idempotencyKey: 'key-first-plan-1' }, patient);
    assert.equal(started.status, 202, 'the subscription can be paid before the profile is completed');
    const payment = (await started.json()).data.payment;
    assert.equal((await app.request('/api/v1/payments', { purpose: 'appointment_reschedule', msisdn: '677000777', idempotencyKey: 'key-first-other-1' }, patient)).status, 403, 'only the subscription can be paid at this stage');
    statuses.set(requests[0].referenceId, { status: 'SUCCESSFUL', amount: '3000', currency: 'XAF' });
    assert.equal((await (await app.request(`/api/v1/payments/${payment.id}`, undefined, patient)).json()).data.payment.status, 'successful');
    assert.equal(store.user(patientId).subscription.status, 'active');
    const profileStillDue = await app.request('/api/notifications', undefined, patient);
    assert.equal(profileStillDue.status, 403, 'after paying, the profile must be completed before the portal opens');
    assert.match((await profileStillDue.json()).error, /Complete your profile/);
    assert.equal((await app.request('/api/v1/payments', { purpose: 'appointment_reschedule', msisdn: '677000777', idempotencyKey: 'key-first-other-2' }, patient)).status, 403, 'other payments wait for the completed profile');
    store.updateUser(patientId, { profile: { onboardingRequired: false } });
    assert.equal((await app.request('/api/notifications', undefined, patient)).status, 200, 'paid plan plus completed profile opens the portal');
    // A patient on the free trial can subscribe before completing the profile; other payments still wait.
    const trialReg = await app.request('/api/auth/register', { name: 'Synthetic Trial Patient', password: 'Synthetic-password-123', role: 'patient', subscriptionTier: 'essential', phone: '+237677000778' });
    const trialPatient = cookieOf(trialReg), trialId = (await trialReg.json()).user.id;
    store.updateUser(trialId, { profile: { subscription: { tier: 'essential', status: 'active', trial: true, renewalDate: '2099-12-31', paymentStatus: 'trial' } } });
    assert.equal(store.user(trialId).onboardingRequired, true);
    assert.equal((await app.request('/api/v1/payments', { purpose: 'subscription', tier: 'essential', msisdn: '677000778', idempotencyKey: 'key-trial-plan-1' }, trialPatient)).status, 202, 'the trial plan can be paid for before the profile is completed');
    assert.equal((await app.request('/api/v1/payments', { purpose: 'appointment_reschedule', msisdn: '677000778', idempotencyKey: 'key-trial-other-1' }, trialPatient)).status, 403);
  } finally { await app.close(); store.close(); }
});
