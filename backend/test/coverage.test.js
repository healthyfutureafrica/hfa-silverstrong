// Health coverage: CSU enrolment requests and partner insurers, with premiums paid by Mobile Money through HFA.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store } = require('../store');
const { createApp } = require('../server');

const config = { origin: 'http://localhost:8080', ready: false, fileEncryptionKey: '8d'.repeat(32), requireMfa: false };

async function setup() {
  const store = new Store();
  const app = createApp(config, store, {});
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const plan = { tier: 'standard', status: 'active', renewalDate: '2099-12-31' };
  const mother = store.createUser({ name: 'Synthetic Mother', email: 'mother@example.invalid', role: 'patient', profile: { onboardingRequired: false, subscription: plan, dateOfBirth: '1995-03-01' } }, 'x', 'active');
  const unpaid = store.createUser({ name: 'Synthetic Unpaid', email: 'unpaid-cov@example.invalid', role: 'patient', profile: { onboardingRequired: false, subscription: { tier: 'standard', status: 'pending_payment' }, dateOfBirth: '2023-01-01' } }, 'x', 'active');
  const adminUser = store.createUser({ name: 'Synthetic Admin', email: 'admin-cov@example.invalid', role: 'admin', profile: { adminRole: 'Super Admin' } }, 'x', 'active');
  const as = user => { const token = store.createSession(user.id); return (path, body, method) => fetch(base + path, { method: method || (body === undefined ? 'GET' : 'POST'), headers: { 'Content-Type': 'application/json', 'X-HFA-Request': '1', Origin: config.origin, Cookie: `hfa_session=${token}` }, body: body === undefined ? undefined : JSON.stringify(body) }); };
  return { store, app, server, mother, unpaid, adminUser, as };
}

test('CSU: target groups and documents follow phase I, an officer records the receipt, and HFA plans are not needed', async () => {
  const { store, server, mother, unpaid, adminUser, as } = await setup();
  try {
    const patient = as(mother), admin = as(adminUser), child = as(unpaid);
    const overview = await (await patient('/api/v1/coverage')).json();
    const csu = overview.data.schemes.find(item => item.id === 'csu-cameroon');
    assert.equal(csu.kind, 'government');
    assert.deepEqual(csu.plans.find(item => item.id === 'csu-maternity').priceXaf, 6000);
    assert.equal(csu.collectByHfa, false, 'HFA collects nothing for the CSU until an agreement');

    const enrol = details => patient('/api/v1/coverage/applications', { schemeId: 'csu-cameroon', planId: 'csu-maternity', kind: 'enrol', consent: true, details });
    assert.equal((await enrol({ targetGroup: 'pregnant', idType: 'national_id', region: 'Littoral' })).status, 400, 'document number needed');
    assert.equal((await enrol({ targetGroup: 'hiv', idType: 'national_id', idNumber: '123', region: 'Littoral' })).status, 400, 'maternity plan is for pregnant women');
    assert.equal((await enrol({ targetGroup: 'pregnant', idType: 'guarantor', guarantorName: 'G', region: 'Littoral' })).status, 400, 'guarantor details needed');
    assert.equal((await patient('/api/v1/coverage/applications', { schemeId: 'csu-cameroon', planId: 'csu-maternity', kind: 'enrol', details: { targetGroup: 'pregnant' } })).status, 400, 'consent needed');
    const sent = await enrol({ targetGroup: 'pregnant', idType: 'national_id', idNumber: 'CNI-998877', region: 'Littoral', town: 'Douala', dueDate: '2027-03-01' });
    assert.equal(sent.status, 201);
    const application = (await sent.json()).data.membership;
    assert.equal(application.status, 'requested');
    assert.equal(application.details, undefined, 'ID numbers are not sent back to the browser');
    assert.equal((await enrol({ targetGroup: 'pregnant', idType: 'national_id', idNumber: 'X', region: 'Littoral' })).status, 409, 'one application per scheme');
    const stored = store.db.prepare('SELECT encrypted FROM coverage_members WHERE id=?').get(application.id);
    assert.ok(!Buffer.from(stored.encrypted).toString().includes('CNI-998877'), 'ID number encrypted at rest');

    // A child under 5 whose family has not paid HFA can still be enrolled in the CSU.
    const kid = await child('/api/v1/coverage/applications', { schemeId: 'csu-cameroon', planId: 'csu-phase1', kind: 'existing', reference: 'CSU-REC-445566', consent: true, details: { targetGroup: 'child_under_5' } });
    assert.equal(kid.status, 201);
    assert.equal((await child('/api/notifications')).status, 403, 'the rest of the portal still needs a plan');

    // The officer sees the details, must record the CSU receipt number, and the patient is told.
    const list = (await (await admin('/api/v1/admin/coverage')).json()).data.applications;
    assert.equal(list.find(item => item.id === application.id).details.idNumber, 'CNI-998877');
    assert.equal((await patient('/api/v1/admin/coverage')).status, 403);
    assert.equal((await admin(`/api/v1/admin/coverage/applications/${application.id}/decision`, { decision: 'accept' })).status, 400, 'receipt number required');
    const accepted = await admin(`/api/v1/admin/coverage/applications/${application.id}/decision`, { decision: 'accept', reference: 'CSU-REC-112233' });
    assert.equal(accepted.status, 200);
    assert.equal((await accepted.json()).data.membership.status, 'active', 'free through HFA: the chèque santé is paid where the programme says');
    assert.ok(store.notifications(mother.id).some(item => item.message.includes('your cover is active')));
    // The CSU plans follow the programme.
    const csuEdit = { name: csu.name, licence: csu.licence, description: csu.description, plans: [{ name: 'Made up', priceXaf: 1, period: 'once', covers: '' }] };
    assert.equal((await admin('/api/v1/admin/coverage/schemes/csu-cameroon', csuEdit, 'PUT')).status, 400);
    const actions = store.auditLog(50).map(entry => entry.action);
    for (const action of ['COVERAGE_APPLIED', 'COVERAGE_DECIDED']) assert.ok(actions.includes(action), action);
  } finally { await new Promise(resolve => server.close(resolve)); store.close(); }
});

test('insurers: an administrator adds a partner, patients apply with consent, pay the premium through HFA, and the insurer gets an export', async () => {
  const { store, app, server, mother, adminUser, as } = await setup();
  try {
    const patient = as(mother), admin = as(adminUser);
    const partner = { name: 'Synthetic Assurances SA', licence: 'CIMA-TEST-01', contactEmail: 'partners@insurer.invalid', description: 'Family health cover', collectByHfa: true,
      plans: [{ name: 'Famille Essentiel', priceXaf: 7500, period: 'month', covers: 'Consultations 80%, hospital 70%', consultationCoverPercent: 80 }] };
    assert.equal((await admin('/api/v1/admin/coverage/schemes', { ...partner, licence: '' })).status, 400, 'CIMA licence needed');
    const added = await admin('/api/v1/admin/coverage/schemes', partner);
    assert.equal(added.status, 201);
    const insurer = (await added.json()).data.scheme;
    assert.equal(insurer.plans[0].id, 'famille-essentiel');

    const application = (await (await patient('/api/v1/coverage/applications', { schemeId: insurer.id, planId: 'famille-essentiel', kind: 'enrol', consent: true, details: { region: 'Centre' } })).json()).data.membership;
    const decided = (await (await admin(`/api/v1/admin/coverage/applications/${application.id}/decision`, { decision: 'accept' })).json()).data.membership;
    assert.equal(decided.status, 'approved', 'waits for the first premium');
    assert.equal(decided.payable, true);

    // Paying: the server sets the amount from the plan, and a successful payment starts the cover for a month.
    const payments = app.locals.payments;
    assert.equal(payments.coverage.priceXaf(mother, application.id), 7500);
    assert.throws(() => payments.coverage.priceXaf({ id: 'someone-else' }, application.id), /Choose one of your coverage/);
    const now = new Date().toISOString();
    store.db.prepare(`INSERT INTO payments (id,payer_id,purpose,target_id,details,amount,currency,usd,provider,provider_reference,idempotency_key,status,created_at,expires_at)
      VALUES ('pay-cov-1',?,'coverage_contribution',?,'{}',7500,'XAF',12.5,'mtn_momo','ref-cov','key-cov-1','pending',?,?)`).run(mother.id, application.id, now, Date.now() + 60000);
    payments.finalise('pay-cov-1', 'successful', { financialTransactionId: 'MTN-COV-1' });
    const mine = (await (await patient('/api/v1/coverage')).json()).data.memberships.find(item => item.id === application.id);
    assert.equal(mine.status, 'active');
    assert.ok(mine.paidUntil > now.slice(0, 10));
    assert.equal(mine.payable, false, 'not due again until a week before the month ends');

    const exported = (await (await admin(`/api/v1/admin/coverage/schemes/${insurer.id}/export`)).json()).data;
    assert.equal(exported.rows.length, 1);
    assert.equal(exported.rows[0].name, 'Synthetic Mother');
    assert.ok(exported.rows[0].consentAt);
    assert.ok(store.auditLog(50).some(entry => entry.action === 'COVERAGE_EXPORTED'));
    assert.ok(store.auditLog(50).some(entry => entry.action === 'COVERAGE_PAID'));

    // A paused partner takes no new applications; a pending one can be withdrawn by the patient.
    await admin(`/api/v1/admin/coverage/schemes/${insurer.id}`, { ...partner, status: 'paused' }, 'PUT');
    assert.equal((await (await patient('/api/v1/coverage')).json()).data.schemes.some(item => item.id === insurer.id), false);
    const csu = (await (await patient('/api/v1/coverage/applications', { schemeId: 'csu-cameroon', planId: 'csu-phase1', kind: 'existing', reference: 'R-1', consent: true, details: { targetGroup: 'hiv' } })).json()).data.membership;
    assert.equal((await (await patient(`/api/v1/coverage/applications/${csu.id}/withdraw`, {})).json()).data.membership.status, 'withdrawn');
  } finally { await new Promise(resolve => server.close(resolve)); store.close(); }
});

test('a patient still completing their profile can open their plan and their health coverage, but not the rest of the portal', async () => {
  const { store, server, as } = await setup();
  try {
    const trial = { tier: 'essential', status: 'active', trial: true, renewalDate: '2099-12-31', paymentStatus: 'trial' };
    const fresh = as(store.createUser({ name: 'Synthetic New', email: 'new-cov@example.invalid', role: 'patient', profile: { onboardingRequired: true, subscription: trial } }, 'x', 'active'));
    assert.equal((await fresh('/api/v1/coverage')).status, 200);
    assert.equal((await fresh('/api/v1/payments/options')).status, 200);
    assert.equal((await fresh('/api/notifications')).status, 403);
  } finally { await new Promise(resolve => server.close(resolve)); store.close(); }
});

test('with two-step sign-in required, a patient who has not set it up can still open Health coverage, and nothing else', async () => {
  const store = new Store();
  const server = createApp({ ...config, requireMfa: true }, store, {}).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const user = store.createUser({ name: 'Synthetic No MFA', email: 'nomfa-cov@example.invalid', role: 'patient', profile: { onboardingRequired: true, subscription: { tier: 'essential', status: 'pending_payment' } } }, 'x', 'active');
    const token = store.createSession(user.id);
    const get = path => fetch(base + path, { headers: { Cookie: `hfa_session=${token}` } });
    assert.equal((await get('/api/v1/coverage')).status, 200);
    assert.equal((await get('/api/notifications')).status, 403);
  } finally { await new Promise(resolve => server.close(resolve)); store.close(); }
});
