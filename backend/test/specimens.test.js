const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Store } = require('../store');
const { createApp } = require('../server');
const { saveHealthRecord } = require('../records');
const { ageBand } = require('../specimens');

const config = { origin: 'http://localhost:8080', ready: false, fileEncryptionKey: '9c'.repeat(32), requireAdminMfa: false };

async function harness() {
  const store = new Store();
  const make = (name, email, role, profile = {}) => store.createUser({ name, email, role, profile }, 'test-password-hash', 'active');
  const doctor = make('Synthetic Specimen Doctor', 'sp-doctor@example.invalid', 'doctor');
  const patient = make('Synthetic Specimen Patient', 'sp-patient@example.invalid', 'patient');
  const lab = make('Synthetic Specimen Lab', 'sp-lab@example.invalid', 'labtech', { laboratory: 'Synthetic Wouri Laboratory' });
  const otherLab = make('Synthetic Other Lab', 'sp-lab2@example.invalid', 'labtech');
  const admin = make('Synthetic Specimen Admin', 'sp-admin@example.invalid', 'admin');
  const renewalDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  store.db.prepare("UPDATE users SET assigned_doctor=?, profile=json_set(profile,'$.subscription',json(?)) WHERE id=?").run(doctor.id, JSON.stringify({ status: 'active', tier: 'standard', renewalDate }), patient.id);
  store.db.prepare("UPDATE users SET profile=json_set(profile,'$.onboardingRequired',json('false')) WHERE id=?").run(doctor.id);
  const server = createApp(config, store, {}).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  saveHealthRecord(config, store, patient.id, { identity: { dateOfBirth: '1990-03-01', gender: 'female' }, location: { region: 'littoral', division: 'Wouri', town: 'Douala' }, medical: {} });
  const base = `http://127.0.0.1:${server.address().port}`;
  const sessions = new Map([doctor, patient, lab, otherLab, admin].map(user => [user.id, store.createSession(user.id)]));
  const call = async (user, method, path, body) => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-HFA-Request': '1', Origin: config.origin, Cookie: `hfa_session=${sessions.get(user.id)}` }, body: body ? JSON.stringify(body) : undefined });
    const text = await response.text();
    let json = {}; try { json = JSON.parse(text); } catch (error) { json = { text }; }
    return { status: response.status, body: json, headers: response.headers };
  };
  const order = (id, testType) => call(doctor, 'PUT', `/api/v1/clinical/labOrders/${id}`, { data: { patientId: patient.id, doctorId: doctor.id, labTechId: lab.id, testType, priority: 'urgent' }, baseVersion: 0 });
  return { store, server, doctor, patient, lab, otherLab, admin, call, order };
}

test('age bands never reveal the birth date', () => {
  assert.equal(ageBand('2024-01-01', new Date('2026-06-01')), '0-4');
  assert.equal(ageBand('1990-03-01', new Date('2026-06-01')), '25-44');
  assert.equal(ageBand(undefined), 'unknown');
});

test('specimens are registered, analysed, held for public health and shared de-identified only with the Cameroonian authority', async () => {
  const h = await harness();
  const { call, order, lab, otherLab, admin, patient, doctor } = h;
  try {
    assert.equal((await order('lo-sp-1', 'Cholera rapid test')).status, 201);
    assert.equal((await order('lo-sp-2', 'Malaria rapid diagnostic test')).status, 201);
    assert.equal((await order('lo-sp-3', 'Malaria rapid diagnostic test')).status, 201);
    const collectedAt = new Date(Date.now() - 2 * 3600000).toISOString();
    const specimen = { orderId: 'lo-sp-1', specimenType: 'stool', collectedAt, condition: 'acceptable', aliquots: 3, storage: 'fridge_2_8', storageLocation: 'Fridge B, shelf 2', priorityPathogen: 'cholera' };

    // Only the laboratory the order went to can register it; rejections need a reason; one specimen per order.
    assert.equal((await call(otherLab, 'POST', '/api/v1/specimens', specimen)).status, 404);
    assert.equal((await call(doctor, 'POST', '/api/v1/specimens', specimen)).status, 403);
    assert.equal((await call(lab, 'POST', '/api/v1/specimens', { ...specimen, orderId: 'lo-sp-2', condition: 'rejected', priorityPathogen: null })).status, 400);
    const created = await call(lab, 'POST', '/api/v1/specimens', specimen);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const cholera = created.body.data.specimen;
    assert.match(cholera.code, /^SP-\d{4}-000001$/);
    assert.equal(cholera.publicHealthHold, true, 'priority diseases are held');
    assert.equal(cholera.laboratory, 'Synthetic Wouri Laboratory');
    assert.equal((await call(lab, 'POST', '/api/v1/specimens', specimen)).status, 409);
    assert.ok(h.store.db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND message LIKE '%priority disease%'").get(admin.id), 'administrators are told');
    const stored = { ...h.store.db.prepare('SELECT region, age_band, sex FROM specimens WHERE id=?').get(cholera.id) };
    assert.deepEqual(stored, { region: 'littoral', age_band: '25-44', sex: 'female' });

    const rejected = await call(lab, 'POST', '/api/v1/specimens', { ...specimen, orderId: 'lo-sp-2', condition: 'rejected', rejectionReason: 'Haemolysed', priorityPathogen: null, aliquots: 0, storage: 'not_stored' });
    assert.equal(rejected.status, 201);
    const malaria = (await call(lab, 'POST', '/api/v1/specimens', { ...specimen, orderId: 'lo-sp-3', specimenType: 'whole_blood', priorityPathogen: null })).body.data.specimen;

    // Chain of custody.
    const event = (user, id, body) => call(user, 'POST', `/api/v1/specimens/${id}/events`, body);
    assert.equal((await event(lab, malaria.id, { kind: 'result', outcome: 'positive' })).status, 200);
    assert.equal((await event(lab, malaria.id, { kind: 'aliquot_used', count: 5, purpose: 'Repeat test' })).status, 409);
    assert.equal((await event(lab, malaria.id, { kind: 'aliquot_used', count: 3, purpose: 'Repeat test' })).body.data.specimen.status, 'used_up');
    assert.equal((await event(lab, cholera.id, { kind: 'destroyed', reason: 'Routine disposal' })).status, 409, 'held specimens cannot be destroyed');
    assert.equal((await event(otherLab, cholera.id, { kind: 'result', outcome: 'positive' })).status, 403);
    assert.equal((await event(lab, cholera.id, { kind: 'result', outcome: 'positive' })).status, 200);
    assert.equal((await event(lab, cholera.id, { kind: 'idsr_notified', reference: 'District Wouri, call 08:30' })).body.data.specimen.idsrNotifiedAt !== null, true);
    const history = (await call(lab, 'GET', `/api/v1/specimens/${cholera.id}/history`)).body.data.events.map(item => item.kind);
    assert.deepEqual(history, ['received', 'result', 'idsr_notified']);

    // Analysis: the laboratory's own, and the administrators' de-identified view and export.
    const labAnalysis = (await call(lab, 'GET', '/api/v1/specimens/analysis')).body.data;
    assert.deepEqual([labAnalysis.totals.specimens, labAnalysis.totals.rejected, labAnalysis.totals.positive, labAnalysis.totals.priority], [3, 1, 2, 1]);
    assert.equal(labAnalysis.byTest.find(item => item.name === 'Malaria rapid diagnostic test').positivity, 100);
    assert.ok(labAnalysis.turnaround.collectionToReceiptHours >= 1.9);
    assert.equal((await call(lab, 'GET', '/api/v1/admin/specimens/analysis')).status, 403);
    const adminAnalysis = await call(admin, 'GET', '/api/v1/admin/specimens/analysis');
    assert.equal(adminAnalysis.body.data.byRegion[0].name, 'littoral');
    assert.equal(JSON.stringify(adminAnalysis.body).includes('Synthetic Specimen Patient'), false, 'no patient names in the analysis');
    const csv = await call(admin, 'GET', '/api/v1/admin/specimens/export.csv');
    assert.match(csv.body.text, /^week,region,test,priority_disease,result,specimens\n/);
    assert.match(csv.body.text, /"<3"/, 'small counts are hidden');

    // Official request from MINSANTE, with the 5-day clock; foreign bodies are not a choice.
    const request = { reference: 'MINSANTE/DLMEP/2026/014', authority: 'minsante', pathogen: 'cholera', description: 'Cholera specimens from Littoral, week 23', receivedAt: new Date().toISOString() };
    assert.equal((await call(admin, 'POST', '/api/v1/admin/specimen-requests', { ...request, authority: 'us_government' })).status, 400);
    assert.equal((await call(lab, 'POST', '/api/v1/admin/specimen-requests', request)).status, 403);
    const recorded = (await call(admin, 'POST', '/api/v1/admin/specimen-requests', request)).body.data.request;
    assert.equal(Math.round((Date.parse(recorded.dueAt) - Date.parse(recorded.receivedAt)) / 86400000), 5);
    assert.equal((await call(admin, 'POST', `/api/v1/admin/specimen-requests/${recorded.id}/handover`, { handedOverTo: 'Centre Pasteur du Cameroun', reference: 'BL-001' })).status, 400, 'choose specimens first');
    await call(admin, 'POST', `/api/v1/admin/specimen-requests/${recorded.id}/specimens`, { specimenIds: [cholera.id] });
    const manifest = await call(admin, 'GET', `/api/v1/admin/specimen-requests/${recorded.id}/manifest`);
    assert.equal(manifest.body.specimens.length, 1);
    const text = JSON.stringify(manifest.body);
    for (const secret of ['Synthetic Specimen Patient', patient.id, '1990-03-01', 'Douala']) assert.equal(text.includes(secret), false, `manifest must not contain ${secret}`);
    assert.deepEqual([manifest.body.specimens[0].ageBand, manifest.body.specimens[0].region], ['25-44', 'littoral']);
    assert.equal((await call(lab, 'POST', `/api/v1/specimens/${cholera.id}/events`, { kind: 'destroyed', reason: 'Routine disposal' })).status, 409);
    const handed = await call(admin, 'POST', `/api/v1/admin/specimen-requests/${recorded.id}/handover`, { handedOverTo: 'Centre Pasteur du Cameroun', reference: 'BL-001' });
    assert.equal(handed.body.data.request.status, 'fulfilled');

    // The patient sees their sample and that it went to the Ministry, in their samples and in the access log.
    const mine = (await call(patient, 'GET', '/api/v1/me/specimens')).body.data.specimens;
    assert.equal(mine.find(item => item.code === cholera.code).sharedWith, 'minsante');
    const log = (await call(patient, 'GET', '/api/v1/me/access-log')).body.data.entries;
    assert.ok(log.some(entry => entry.action === 'SPECIMEN_SHARED_PUBLIC_HEALTH'));

    // Art. 2c: an insufficient request blocks other sharing and starts a 48-hour clock when a new specimen arrives.
    const second = (await call(admin, 'POST', '/api/v1/admin/specimen-requests', { ...request, reference: 'MINSANTE/2026/015', pathogen: 'mpox' })).body.data.request;
    await call(admin, 'POST', `/api/v1/admin/specimen-requests/${second.id}/specimens`, { specimenIds: [] });
    assert.equal((await call(admin, 'POST', `/api/v1/admin/specimen-requests/${second.id}/insufficient`, { jointAssessment: 'short' })).status, 400);
    const insufficient = await call(admin, 'POST', `/api/v1/admin/specimen-requests/${second.id}/insufficient`, { jointAssessment: 'Joint assessment with MINSANTE: lesion swab volume too small, patient discharged.' });
    assert.equal(insufficient.body.data.request.status, 'insufficient');
    assert.equal((await order('lo-sp-4', 'Mpox PCR')).status, 201);
    await call(lab, 'POST', '/api/v1/specimens', { ...specimen, orderId: 'lo-sp-4', specimenType: 'skin_lesion', priorityPathogen: 'mpox' });
    const board = (await call(admin, 'GET', '/api/v1/admin/specimens/public-health')).body.data;
    const followUp = board.requests.find(item => item.id === second.id);
    assert.ok(followUp.followUpDueAt, 'a new mpox specimen starts the 48-hour clock');
    assert.equal(board.specimens.length, 2);
    assert.equal(JSON.stringify(board).includes('Synthetic Specimen Patient'), false);
  } finally { h.server.close(); }
});
