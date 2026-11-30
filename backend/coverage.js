// Health coverage through HFA: Cameroon's Universal Health Coverage (Couverture Santé Universelle, CSU) and partner
// health insurers.
//
// CSU (MINSANTE, phase I since April 2023; facts from csu.minsante.cm and the Ministry's public briefings):
// - Phase I covers pregnant women, children aged 0 to 5, people living with HIV, people with tuberculosis and
//   patients who need dialysis. Enrolment is free. Pregnant women pay a one-off 6,000 FCFA "chèque santé"
//   (antenatal care, delivery including caesarean, the newborn up to 42 days); dialysis costs 15,000 FCFA a year.
// - Accepted documents: national ID card, birth certificate, residence permit, passport, driving licence, or the
//   document of a guarantor; indigence, refugee and disability cards also count.
// - Official enrolment is on the CameroonHealthCoverage app, at csu.minsante.cm, or with an enrolment agent at a
//   health facility, town hall, chiefdom, health district or partner structure; the person receives an SMS and a
//   receipt (récépissé). There is no public API, so HFA records the request and an HFA enrolment officer completes
//   it on the official platform (only once MINSANTE accepts HFA as a partner structure) and records the receipt
//   number. Patients already enrolled record their receipt number here.
// - HFA collects a CSU payment only when an administrator turns on "HFA collects payments" for the CSU after an
//   agreement with the Ministry; until then the patient pays where the programme says.
//
// Partner insurers (licensed under CIMA): an administrator adds each insurer and its plans. Patients apply through
// HFA after consenting to their details being shared with that insurer (Law No. 2024/017), or record a policy they
// already hold. HFA can collect the premiums by MTN Mobile Money for an insurer when that is agreed.
//
// Personal details (ID numbers, guarantor) are encrypted (AES-256-GCM) like the clinical records.
const { randomUUID } = require('node:crypto');
const { z } = require('zod');
const { seal, unseal } = require('./records');

const CSU_ID = 'csu-cameroon';
const CSU_TARGETS = ['pregnant', 'child_under_5', 'hiv', 'tuberculosis', 'dialysis'];
const ID_TYPES = ['national_id', 'birth_certificate', 'residence_permit', 'passport', 'driving_licence', 'indigence_card', 'refugee_card', 'disability_card', 'guarantor'];
const PERIODS = ['month', 'year', 'once'];
const OPEN = ['requested', 'approved', 'active'];
const REGIONS = ['Adamaoua', 'Centre', 'Est', 'Extrême-Nord', 'Littoral', 'Nord', 'Nord-Ouest', 'Ouest', 'Sud', 'Sud-Ouest'];
const CSU_PLANS = [
  { id: 'csu-phase1', name: 'CSU phase I (children 0–5, HIV, tuberculosis)', priceXaf: 0, period: 'once', targets: ['child_under_5', 'hiv', 'tuberculosis'],
    covers: 'Care set by the CSU for the target group: for children 0–5 consultations, malaria treatment, vaccination and nutrition; HIV and tuberculosis care.' },
  { id: 'csu-maternity', name: 'CSU maternity (chèque santé)', priceXaf: 6000, period: 'once', targets: ['pregnant'],
    covers: 'Antenatal visits, delivery including complications or caesarean, and the newborn up to 42 days.' },
  { id: 'csu-dialysis', name: 'CSU dialysis', priceXaf: 15000, period: 'year', targets: ['dialysis'], covers: 'Dialysis sessions for the year.' }
];

const text = (max, min = 0) => z.string().trim().min(min).max(max).regex(/^[^<>"`]*$/, 'remove < > " and ` characters');
const planInput = z.object({
  id: z.string().regex(/^[a-z0-9-]{2,40}$/).optional(), name: text(100, 2), priceXaf: z.number().int().min(0).max(5000000),
  period: z.enum(PERIODS), covers: text(400), consultationCoverPercent: z.number().int().min(0).max(100).optional()
}).strict();
const schemeInput = z.object({
  name: text(120, 2), licence: text(80), contactEmail: z.union([z.literal(''), z.string().trim().email().max(120)]).optional(), contactPhone: text(30).optional(),
  description: text(600), plans: z.array(planInput).min(1).max(12), collectByHfa: z.boolean().optional(), status: z.enum(['active', 'paused']).optional()
}).strict();
const applicationInput = z.object({
  schemeId: z.string().max(60), planId: z.string().max(60), kind: z.enum(['enrol', 'existing']),
  reference: text(60).optional(), consent: z.literal(true, { message: 'Your consent is needed to share your details' }),
  details: z.object({
    targetGroup: z.enum(CSU_TARGETS).optional(), idType: z.enum(ID_TYPES).optional(), idNumber: text(40).optional(),
    guarantorName: text(120).optional(), guarantorPhone: text(30).optional(), guarantorIdNumber: text(40).optional(),
    region: z.enum(REGIONS).optional(), town: text(80).optional(), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
  }).strict().default({})
}).strict();

function ensureTables(store) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS coverage_schemes (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, licence TEXT NOT NULL DEFAULT '', contact_email TEXT NOT NULL DEFAULT '',
    contact_phone TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '', plans TEXT NOT NULL, collect_by_hfa INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS coverage_members (
    id TEXT PRIMARY KEY, patient_id TEXT NOT NULL, scheme_id TEXT NOT NULL, plan_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL,
    reference TEXT NOT NULL DEFAULT '', paid_until TEXT, nonce BLOB, encrypted BLOB, tag BLOB, consent_at TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '', decided_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS coverage_members_patient ON coverage_members(patient_id);`);
  const now = new Date().toISOString();
  store.db.prepare(`INSERT OR IGNORE INTO coverage_schemes (id,kind,name,licence,contact_email,contact_phone,description,plans,collect_by_hfa,status,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,0,'active',?,?)`).run(CSU_ID, 'government', 'Couverture Santé Universelle (CSU)', 'MINSANTE', '', '',
    'Cameroon’s Universal Health Coverage, run by the Ministry of Public Health. Phase I covers pregnant women, children aged 0 to 5, people living with HIV, people with tuberculosis and dialysis patients. Enrolment is free.',
    JSON.stringify(CSU_PLANS), now, now);
}

const scheme = row => row && ({ id: row.id, kind: row.kind, name: row.name, licence: row.licence, contactEmail: row.contact_email, contactPhone: row.contact_phone,
  description: row.description, plans: JSON.parse(row.plans), collectByHfa: !!row.collect_by_hfa, status: row.status, updatedAt: row.updated_at });
const today = () => new Date().toISOString().slice(0, 10);
const ageYears = (dob, at = new Date()) => { const d = new Date(`${dob}T00:00:00Z`); let age = at.getUTCFullYear() - d.getUTCFullYear(); if (at < new Date(Date.UTC(at.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))) age--; return age; };
function addPeriod(from, period) {
  const d = new Date(`${from}T00:00:00Z`);
  if (period === 'year') d.setUTCFullYear(d.getUTCFullYear() + 1); else d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().slice(0, 10);
}

class Coverage {
  constructor(config, store) { this.config = config; this.store = store; ensureTables(store); }
  schemeRow(id) { return this.store.db.prepare('SELECT * FROM coverage_schemes WHERE id=?').get(id); }
  schemes({ all = false } = {}) { return this.store.db.prepare(`SELECT * FROM coverage_schemes ${all ? '' : "WHERE status='active'"} ORDER BY kind='government' DESC, name`).all().map(scheme); }
  memberRow(id) { return this.store.db.prepare('SELECT * FROM coverage_members WHERE id=?').get(id); }
  details(row) { try { return row.encrypted ? JSON.parse(unseal(this.config, `coverage:${row.id}`, row).toString()) : {}; } catch { return {}; } }
  plan(row) { const s = scheme(this.schemeRow(row.scheme_id)); return { scheme: s, plan: s?.plans.find(item => item.id === row.plan_id) }; }

  /** What the patient sees: status, plan, what is due. Never the encrypted ID numbers. */
  member(row, { withDetails = false } = {}) {
    const { scheme: s, plan } = this.plan(row);
    const payable = this.payable(row, s, plan);
    const base = { id: row.id, schemeId: row.scheme_id, schemeName: s?.name || row.scheme_id, schemeKind: s?.kind, planId: row.plan_id, planName: plan?.name || row.plan_id,
      priceXaf: plan?.priceXaf || 0, period: plan?.period || 'once', kind: row.kind, status: row.status, reference: row.reference, paidUntil: row.paid_until,
      note: row.note, payable, createdAt: row.created_at, updatedAt: row.updated_at, targetGroup: this.details(row).targetGroup || null };
    return withDetails ? { ...base, details: this.details(row), consentAt: row.consent_at } : base;
  }
  /** Due now through HFA: the scheme lets HFA collect, the plan costs something and is approved (or a renewal is due). */
  payable(row, s, plan) {
    if (!s || !plan || !s.collectByHfa || !(plan.priceXaf > 0) || row.kind !== 'enrol') return false;
    if (row.status === 'approved') return true;
    // A monthly or yearly cover can be renewed from 7 days before it ends.
    return row.status === 'active' && plan.period !== 'once' && (!row.paid_until || row.paid_until <= new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10));
  }
  mine(patientId) { return this.store.db.prepare('SELECT * FROM coverage_members WHERE patient_id=? ORDER BY created_at DESC').all(patientId).map(row => this.member(row)); }

  apply(patient, raw) {
    const input = applicationInput.parse(raw);
    const s = scheme(this.schemeRow(input.schemeId));
    if (!s || s.status !== 'active') throw Object.assign(new Error('This coverage is not open for applications'), { status: 404 });
    const plan = s.plans.find(item => item.id === input.planId);
    if (!plan) throw Object.assign(new Error('Choose one of the plans'), { status: 400 });
    const d = input.details;
    if (input.kind === 'existing' && !input.reference) throw Object.assign(new Error(s.kind === 'government' ? 'Enter the number on your CSU receipt' : 'Enter your policy number'), { status: 400 });
    if (s.kind === 'government') {
      if (!d.targetGroup) throw Object.assign(new Error('Choose who the CSU phase I covers that applies to you'), { status: 400 });
      if (plan.targets && !plan.targets.includes(d.targetGroup)) throw Object.assign(new Error('This CSU plan is for another group: choose the plan for your group'), { status: 400 });
      if (d.targetGroup === 'child_under_5' && patient.dateOfBirth && ageYears(patient.dateOfBirth) >= 5) throw Object.assign(new Error('The CSU child cover is for children under 5 (check the date of birth in the profile)'), { status: 400 });
      if (input.kind === 'enrol') {
        if (!d.idType) throw Object.assign(new Error('Choose the identity document for the enrolment'), { status: 400 });
        if (d.idType === 'guarantor' ? !(d.guarantorName && d.guarantorPhone && d.guarantorIdNumber) : !d.idNumber) throw Object.assign(new Error(d.idType === 'guarantor' ? 'Enter the guarantor’s name, phone and ID number' : 'Enter the document number'), { status: 400 });
        if (!d.region) throw Object.assign(new Error('Choose your region'), { status: 400 });
      }
    }
    const open = this.store.db.prepare(`SELECT 1 FROM coverage_members WHERE patient_id=? AND scheme_id=? AND status IN ('requested','approved','active')`).get(patient.id, s.id);
    if (open) throw Object.assign(new Error('You already have an application or cover with this scheme'), { status: 409 });
    const id = randomUUID(), now = new Date().toISOString();
    const sealed = seal(this.config, `coverage:${id}`, Buffer.from(JSON.stringify(d)));
    this.store.db.prepare(`INSERT INTO coverage_members (id,patient_id,scheme_id,plan_id,kind,status,reference,paid_until,nonce,encrypted,tag,consent_at,note,decided_by,created_at,updated_at)
      VALUES (?,?,?,?,?,'requested',?,NULL,?,?,?,?,'',NULL,?,?)`).run(id, patient.id, s.id, plan.id, input.kind, input.reference || '', sealed.nonce, sealed.encrypted, sealed.tag, now, now, now);
    this.store.audit(patient.id, 'COVERAGE_APPLIED', { targetId: patient.id, details: { coverageId: id, scheme: s.id, plan: plan.id, kind: input.kind } });
    return this.member(this.memberRow(id));
  }

  withdraw(patient, id) {
    const row = this.memberRow(id);
    if (!row || row.patient_id !== patient.id) throw Object.assign(new Error('Not found'), { status: 404 });
    if (!['requested', 'approved'].includes(row.status)) throw Object.assign(new Error('Only an application not yet active can be withdrawn; contact the insurer to end a policy'), { status: 409 });
    this.store.db.prepare("UPDATE coverage_members SET status='withdrawn', updated_at=? WHERE id=?").run(new Date().toISOString(), id);
    this.store.audit(patient.id, 'COVERAGE_WITHDRAWN', { targetId: patient.id, details: { coverageId: id } });
    return this.member(this.memberRow(id));
  }

  /** Administrator: accept (active, or approved awaiting payment through HFA) or decline. */
  decide(adminUser, id, raw) {
    const input = z.object({ decision: z.enum(['accept', 'decline', 'end']), reference: text(60).optional(), note: text(300).optional() }).strict().parse(raw);
    const row = this.memberRow(id);
    if (!row) throw Object.assign(new Error('Not found'), { status: 404 });
    const { scheme: s, plan } = this.plan(row);
    const allowed = { accept: ['requested'], decline: ['requested', 'approved'], end: ['active', 'approved'] }[input.decision];
    if (!allowed.includes(row.status)) throw Object.assign(new Error(`This application is ${row.status}`), { status: 409 });
    const needsPayment = input.decision === 'accept' && row.kind === 'enrol' && s?.collectByHfa && plan?.priceXaf > 0;
    const status = input.decision === 'accept' ? (needsPayment ? 'approved' : 'active') : input.decision === 'decline' ? 'declined' : 'ended';
    if (input.decision === 'accept' && s?.kind === 'government' && row.kind === 'enrol' && !input.reference) throw Object.assign(new Error('Enter the receipt number the CSU platform gave for this enrolment'), { status: 400 });
    const now = new Date().toISOString();
    this.store.db.prepare('UPDATE coverage_members SET status=?, reference=COALESCE(NULLIF(?,\'\'), reference), note=?, decided_by=?, updated_at=? WHERE id=?')
      .run(status, input.reference || '', input.note || '', adminUser.id, now, id);
    this.store.audit(adminUser.id, 'COVERAGE_DECIDED', { targetId: row.patient_id, details: { coverageId: id, scheme: row.scheme_id, decision: input.decision, status } });
    const lang = this.store.user(row.patient_id)?.preferredLanguage === 'fr' ? 'fr' : 'en';
    const name = s?.name || row.scheme_id;
    const message = {
      active: { en: `${name}: your cover is active.`, fr: `${name} : votre couverture est active.` },
      approved: { en: `${name}: your application was accepted. Pay in Health coverage to start the cover.`, fr: `${name} : votre demande est acceptée. Payez dans Couverture santé pour commencer la couverture.` },
      declined: { en: `${name}: your application was not accepted.${input.note ? ' ' + input.note : ''}`, fr: `${name} : votre demande n’a pas été acceptée.${input.note ? ' ' + input.note : ''}` },
      ended: { en: `${name}: your cover has ended.`, fr: `${name} : votre couverture a pris fin.` }
    }[status][lang];
    this.store.db.prepare('INSERT INTO notifications VALUES (?,?,?,?,?)').run(randomUUID(), row.patient_id, message, 'Health coverage', now);
    return this.member(this.memberRow(id), { withDetails: true });
  }

  saveScheme(adminUser, id, raw) {
    const input = schemeInput.parse(raw);
    const existing = id ? this.schemeRow(id) : null;
    if (id && !existing) throw Object.assign(new Error('Not found'), { status: 404 });
    const plans = input.plans.map(plan => ({ ...plan, id: plan.id || plan.name.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || randomUUID().slice(0, 8) }));
    if (new Set(plans.map(plan => plan.id)).size !== plans.length) throw Object.assign(new Error('Each plan needs a different name'), { status: 400 });
    // The CSU's own plans and target groups follow the programme; an administrator may only change prices, wording and collection.
    if (existing?.kind === 'government') {
      const before = JSON.parse(existing.plans);
      if (plans.length !== before.length || plans.some(plan => !before.some(old => old.id === plan.id))) throw Object.assign(new Error('The CSU plans follow the programme: change prices or wording only'), { status: 400 });
      plans.forEach(plan => { plan.targets = before.find(old => old.id === plan.id).targets; });
    }
    if (!existing?.kind && !input.licence) throw Object.assign(new Error('Enter the insurer’s CIMA approval (licence) number'), { status: 400 });
    const now = new Date().toISOString(), schemeId = id || `ins-${randomUUID().slice(0, 8)}`;
    if (existing) {
      this.store.db.prepare(`UPDATE coverage_schemes SET name=?,licence=?,contact_email=?,contact_phone=?,description=?,plans=?,collect_by_hfa=?,status=?,updated_at=? WHERE id=?`)
        .run(input.name, input.licence, input.contactEmail || '', input.contactPhone || '', input.description, JSON.stringify(plans), input.collectByHfa ? 1 : 0, input.status || existing.status, now, schemeId);
    } else {
      this.store.db.prepare(`INSERT INTO coverage_schemes (id,kind,name,licence,contact_email,contact_phone,description,plans,collect_by_hfa,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(schemeId, 'insurer', input.name, input.licence, input.contactEmail || '', input.contactPhone || '', input.description, JSON.stringify(plans), input.collectByHfa ? 1 : 0, input.status || 'active', now, now);
    }
    this.store.audit(adminUser.id, existing ? 'COVERAGE_SCHEME_UPDATED' : 'COVERAGE_SCHEME_ADDED', { targetId: null, details: { scheme: schemeId, name: input.name, collectByHfa: !!input.collectByHfa } });
    return scheme(this.schemeRow(schemeId));
  }

  /** Applications of one scheme for sending to the insurer (or the CSU officer): only people who consented. */
  exportRows(adminUser, schemeId) {
    const s = scheme(this.schemeRow(schemeId));
    if (!s) throw Object.assign(new Error('Not found'), { status: 404 });
    const rows = this.store.db.prepare("SELECT * FROM coverage_members WHERE scheme_id=? AND status IN ('requested','approved','active') ORDER BY created_at").all(schemeId).map(row => {
      const person = this.store.user(row.patient_id) || {}, details = this.details(row);
      return { application: row.id, status: row.status, kind: row.kind, plan: row.plan_id, reference: row.reference, consentAt: row.consent_at, hfaNumber: person.hfaNumber || '',
        name: person.name || '', dateOfBirth: person.dateOfBirth || '', gender: person.gender || '', phone: person.phone || '', ...details };
    });
    this.store.audit(adminUser.id, 'COVERAGE_EXPORTED', { targetId: null, details: { scheme: schemeId, rows: rows.length } });
    return { scheme: s, rows };
  }

  // ── Mobile Money (payments.js) ──
  priceXaf(payer, coverageId) {
    const row = coverageId && this.memberRow(coverageId);
    if (!row || row.patient_id !== payer.id) throw Object.assign(new Error('Choose one of your coverage applications'), { status: 400 });
    const { scheme: s, plan } = this.plan(row);
    if (!this.payable(row, s, plan)) throw Object.assign(new Error('Nothing is due for this cover through HFA'), { status: 409 });
    return plan.priceXaf;
  }
  paid(payment) {
    const row = this.memberRow(payment.target_id);
    if (!row) return;
    const { plan } = this.plan(row);
    const from = row.paid_until && row.paid_until > today() ? row.paid_until : today();
    const until = plan?.period === 'once' ? null : addPeriod(from, plan?.period || 'month');
    this.store.db.prepare("UPDATE coverage_members SET status='active', paid_until=?, updated_at=? WHERE id=?").run(until, new Date().toISOString(), row.id);
    this.store.audit(row.patient_id, 'COVERAGE_PAID', { targetId: row.patient_id, details: { coverageId: row.id, paymentId: payment.id, paidUntil: until } });
  }
}

function installCoverageRoutes(app, config, store, authenticated, admin, payments) {
  const coverage = new Coverage(config, store);
  if (payments) payments.coverage = coverage;
  const envelope = (data, message = 'OK') => ({ success: true, data, message, timestamp: new Date().toISOString() });
  const handle = fn => (request, response) => {
    try { response.json(envelope(fn(request))); } catch (error) {
      if (error.status) return response.status(error.status).json({ error: error.message });
      throw error;
    }
  };
  const patientOnly = (request, response, next) => request.user.role !== 'patient' || request.impersonator ? response.status(403).json({ error: 'Only the patient (or their guardian) can manage their coverage' }) : next();
  const ownAdmin = (request, response, next) => request.impersonator ? response.status(403).json({ error: 'Return to your administrator account first' }) : next();

  app.get('/api/v1/coverage', authenticated, patientOnly, handle(request => ({
    schemes: coverage.schemes(), memberships: coverage.mine(request.user.id), targets: CSU_TARGETS, idTypes: ID_TYPES, regions: REGIONS,
    paymentsAvailable: !!payments?.available && payments.mtn?.currency === 'XAF'
  })));
  app.post('/api/v1/coverage/applications', authenticated, patientOnly, (request, response, next) => {
    try { response.status(201).json(envelope({ membership: coverage.apply(request.user, request.body) }, 'Application sent')); }
    catch (error) { if (error.status) return response.status(error.status).json({ error: error.message }); next(error); }
  });
  app.post('/api/v1/coverage/applications/:id/withdraw', authenticated, patientOnly, handle(request => ({ membership: coverage.withdraw(request.user, request.params.id) })));

  app.get('/api/v1/admin/coverage', authenticated, ownAdmin, admin, handle(() => ({
    schemes: coverage.schemes({ all: true }),
    applications: store.db.prepare('SELECT * FROM coverage_members ORDER BY created_at DESC LIMIT 500').all().map(row => {
      const person = store.user(row.patient_id) || {};
      return { ...coverage.member(row, { withDetails: true }), patient: { id: row.patient_id, name: person.name || '', hfaNumber: person.hfaNumber || '', dateOfBirth: person.dateOfBirth || '', phone: person.phone || '' } };
    })
  })));
  app.post('/api/v1/admin/coverage/schemes', authenticated, ownAdmin, admin, (request, response, next) => {
    try { response.status(201).json(envelope({ scheme: coverage.saveScheme(request.user, null, request.body) })); }
    catch (error) { if (error.status) return response.status(error.status).json({ error: error.message }); next(error); }
  });
  app.put('/api/v1/admin/coverage/schemes/:id', authenticated, ownAdmin, admin, handle(request => ({ scheme: coverage.saveScheme(request.user, request.params.id, request.body) })));
  app.post('/api/v1/admin/coverage/applications/:id/decision', authenticated, ownAdmin, admin, handle(request => ({ membership: coverage.decide(request.user, request.params.id, request.body) })));
  app.get('/api/v1/admin/coverage/schemes/:id/export', authenticated, ownAdmin, admin, handle(request => coverage.exportRows(request.user, request.params.id)));
  return coverage;
}

module.exports = { installCoverageRoutes, Coverage, CSU_ID, CSU_TARGETS, ID_TYPES, REGIONS, addPeriod };
