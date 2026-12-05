// Laboratory specimen register, test data analysis and public-health specimen requests.
//
// Why: the Specimen Sharing Agreement between the Government of the United States and the Government of Cameroon
// (signed Yaoundé 16 December 2025, in force 15 January 2026, TIAS 26-115) commits the Government of Cameroon to
// start sharing specimens and related data on novel and emerging infectious diseases with epidemic or pandemic
// potential within 5 days of a request (Art. 2a); where a specimen is objectively insufficient, not to share it
// with anyone else, and to report and share new specimens from the same case within 24 to 48 hours (Art. 2c); and
// to do so consistent with domestic law, including protection of human subjects, with a document describing the
// specimens (Art. 5e). The obligations are the Government's. HFA is a private platform, so it:
//  - keeps a register of every specimen its laboratories receive (type, collection, condition, storage, aliquots,
//    result, chain of custody), so the Ministry of Public Health can be answered within the deadlines;
//  - flags specimens suspected or confirmed for a priority (epidemic-prone) disease, holds them from destruction and
//    reminds the laboratory to notify the surveillance system (IDSR);
//  - records official requests only from Cameroon's public-health authorities (MINSANTE, the national reference
//    laboratory, a regional delegation) with the 5-day clock, never from a foreign body directly;
//  - hands over a de-identified description (no name, HFA number, phone, exact birth date or town) as required by
//    Law No. 2024/017 on personal data; the patient sees in "Who opened my record" that a sample went to the Ministry.
// Analysis gives laboratories and administrators volumes, positivity, turnaround and rejection rates by test,
// region and week; the export for the Ministry hides counts below 3.
const { randomUUID } = require('node:crypto');
const { z } = require('zod');
const { unseal } = require('./records');
const { healthRecord } = require('./records');
const { filesConfigured } = require('./files');
const { ensureClinicalTable } = require('./clinical');

const HOUR = 3600000, DAY = 24 * HOUR;
const REQUEST_DAYS = 5; // Art. 2a: start sharing within five days of the request
const FOLLOW_UP_HOURS = 48; // Art. 2c: new specimens shared within 24 and no later than 48 hours
const IDSR_HOURS = 24; // immediately notifiable diseases: report to the surveillance system within 24 hours
const SMALL_CELL = 3;

const SPECIMEN_TYPES = ['whole_blood', 'serum', 'plasma', 'dried_blood_spot', 'nasopharyngeal_swab', 'oropharyngeal_swab', 'sputum', 'stool', 'rectal_swab', 'urine', 'csf', 'skin_lesion', 'tissue', 'other'];
const STORAGE = ['room_temperature', 'fridge_2_8', 'freezer_minus_20', 'freezer_minus_80', 'not_stored'];
// Diseases with epidemic or pandemic potential that Cameroon reports immediately under IDSR (suspected or confirmed).
const PRIORITY_PATHOGENS = ['cholera', 'meningitis', 'measles', 'mpox', 'yellow_fever', 'viral_haemorrhagic_fever', 'novel_influenza', 'novel_coronavirus', 'polio_afp', 'plague', 'anthrax', 'diphtheria', 'unexplained_cluster'];
const OUTCOMES = ['pending', 'positive', 'negative', 'inconclusive'];
const AUTHORITIES = ['minsante', 'national_reference_lab', 'regional_delegation'];
const AGE_BANDS = [[5, '0-4'], [15, '5-14'], [25, '15-24'], [45, '25-44'], [65, '45-64'], [Infinity, '65+']];

const plain = (max, min = 0) => z.string().trim().min(min).max(max).regex(/^[^<>"`\u0000-\u001f]*$/, 'remove < > " and ` characters');
const isoTime = z.string().max(40).refine(value => !Number.isNaN(Date.parse(value)), 'Enter a valid date and time');
const ok = (data, message = 'OK') => ({ success: true, data, message, timestamp: new Date().toISOString() });

function ageBand(dateOfBirth, at = new Date()) {
  if (!dateOfBirth) return 'unknown';
  const born = new Date(dateOfBirth), age = (at - born) / (365.25 * DAY);
  if (!(age >= 0)) return 'unknown';
  return AGE_BANDS.find(([limit]) => age < limit)[1];
}
const median = values => {
  const sorted = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return Math.round((sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2) * 10) / 10;
};
const isoWeek = value => {
  const date = new Date(value), d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() + 4 - day);
  const start = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return `${d.getUTCFullYear()}-W${String(Math.ceil(((d - start) / DAY + 1) / 7)).padStart(2, '0')}`;
};

function ensureSpecimenTables(store) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS specimens (
      id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, order_id TEXT UNIQUE, patient_id TEXT NOT NULL, lab_tech_id TEXT NOT NULL,
      laboratory TEXT NOT NULL DEFAULT '', test_type TEXT NOT NULL, specimen_type TEXT NOT NULL, ordered_at TEXT, collected_at TEXT NOT NULL,
      received_at TEXT NOT NULL, condition TEXT NOT NULL, rejection_reason TEXT, aliquots INTEGER NOT NULL, storage TEXT NOT NULL,
      storage_location TEXT NOT NULL DEFAULT '', priority_pathogen TEXT, outcome TEXT NOT NULL DEFAULT 'pending', resulted_at TEXT,
      region TEXT NOT NULL DEFAULT 'unknown', age_band TEXT NOT NULL DEFAULT 'unknown', sex TEXT NOT NULL DEFAULT 'unknown',
      status TEXT NOT NULL DEFAULT 'stored', public_health_hold INTEGER NOT NULL DEFAULT 0, external_block INTEGER NOT NULL DEFAULT 0,
      idsr_notified_at TEXT, idsr_reference TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS specimens_lab ON specimens(lab_tech_id, received_at);
    CREATE INDEX IF NOT EXISTS specimens_patient ON specimens(patient_id);
    CREATE TABLE IF NOT EXISTS specimen_events (
      id TEXT PRIMARY KEY, specimen_id TEXT NOT NULL, kind TEXT NOT NULL, actor_id TEXT NOT NULL, details TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS specimen_events_specimen ON specimen_events(specimen_id, created_at);
    CREATE TABLE IF NOT EXISTS specimen_requests (
      id TEXT PRIMARY KEY, reference TEXT NOT NULL, authority TEXT NOT NULL, authority_contact TEXT NOT NULL DEFAULT '',
      pathogen TEXT NOT NULL, description TEXT NOT NULL, received_at TEXT NOT NULL, due_at TEXT NOT NULL, status TEXT NOT NULL,
      specimen_ids TEXT NOT NULL DEFAULT '[]', handed_over_at TEXT, handed_over_to TEXT, handover_reference TEXT,
      joint_assessment TEXT, follow_up_due_at TEXT, note TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, created_at TEXT NOT NULL,
      closed_by TEXT, closed_at TEXT
    );
  `);
}

function installSpecimenRoutes(app, config, store, authenticated, admin) {
  ensureClinicalTable(store);
  ensureSpecimenTables(store);
  const now = () => new Date().toISOString();
  const storage = (request, response, next) => filesConfigured(config) ? next() : response.status(503).json({ error: 'Encrypted record storage is not configured' });
  const labtech = (request, response, next) => request.user.role === 'labtech' && request.user.status === 'active' ? next() : response.status(403).json({ error: 'Laboratory technician required' });
  const own = (request, response, next) => request.impersonator ? response.status(403).json({ error: 'Specimen records can only be changed from your own account' }) : next();
  const event = (specimenId, kind, actorId, details = {}) =>
    store.db.prepare('INSERT INTO specimen_events VALUES (?,?,?,?,?,?)').run(randomUUID(), specimenId, kind, actorId, JSON.stringify(details), now());
  const notifyAdmins = message => {
    const at = now();
    for (const row of store.db.prepare("SELECT id FROM users WHERE role='admin' AND status='active'").all())
      store.db.prepare('INSERT INTO notifications VALUES (?,?,?,?,?)').run(randomUUID(), row.id, message, 'Lab Results', at);
  };
  const labOrder = orderId => {
    const row = store.db.prepare("SELECT * FROM clinical_records WHERE collection='labOrders' AND id=?").get(orderId);
    return row ? JSON.parse(unseal(config, `clinical:labOrders:${row.id}`, row).toString()) : null;
  };
  const nextCode = () => {
    const year = new Date().getUTCFullYear();
    const count = store.db.prepare('SELECT COUNT(*) AS n FROM specimens WHERE code LIKE ?').get(`SP-${year}-%`).n;
    return `SP-${year}-${String(count + 1).padStart(6, '0')}`;
  };
  const row = id => store.db.prepare('SELECT * FROM specimens WHERE id=?').get(id);
  const openRequestFor = id => store.db.prepare("SELECT id FROM specimen_requests WHERE status IN ('open','insufficient') AND specimen_ids LIKE ?").get(`%"${id}"%`);
  const idsrOverdue = item => !!item.priority_pathogen && !item.idsr_notified_at && Date.now() - Date.parse(item.received_at) > IDSR_HOURS * HOUR;

  /** What the laboratory sees: its own specimens, with the patient it is about. */
  const labView = item => ({
    id: item.id, code: item.code, orderId: item.order_id, patientId: item.patient_id, patientName: store.user(item.patient_id)?.name || '', patientHfaId: store.user(item.patient_id)?.hfaId || '',
    laboratory: item.laboratory, testType: item.test_type, specimenType: item.specimen_type, collectedAt: item.collected_at, receivedAt: item.received_at,
    condition: item.condition, rejectionReason: item.rejection_reason, aliquots: item.aliquots, storage: item.storage, storageLocation: item.storage_location,
    priorityPathogen: item.priority_pathogen, outcome: item.outcome, resultedAt: item.resulted_at, status: item.status,
    publicHealthHold: !!item.public_health_hold, externalBlock: !!item.external_block, idsrNotifiedAt: item.idsr_notified_at, idsrReference: item.idsr_reference,
    idsrOverdue: idsrOverdue(item)
  });
  /** The de-identified description handed to the public-health authority (Art. 5e; Law 2024/017): no identity. */
  const manifestEntry = item => ({
    specimenCode: item.code, specimenType: item.specimen_type, testType: item.test_type, priorityPathogen: item.priority_pathogen, result: item.outcome,
    collectedDate: String(item.collected_at).slice(0, 10), receivedDate: String(item.received_at).slice(0, 10), condition: item.condition,
    aliquotsAvailable: item.aliquots, storage: item.storage, laboratory: item.laboratory, region: item.region, ageBand: item.age_band, sex: item.sex
  });
  const requestView = item => {
    const ids = JSON.parse(item.specimen_ids || '[]');
    return {
      id: item.id, reference: item.reference, authority: item.authority, authorityContact: item.authority_contact, pathogen: item.pathogen, description: item.description,
      receivedAt: item.received_at, dueAt: item.due_at, status: item.status, specimenIds: ids, specimens: ids.map(row).filter(Boolean).map(manifestEntry),
      handedOverAt: item.handed_over_at, handedOverTo: item.handed_over_to, handoverReference: item.handover_reference, jointAssessment: item.joint_assessment,
      followUpDueAt: item.follow_up_due_at, note: item.note, createdAt: item.created_at, closedAt: item.closed_at,
      overdue: item.status === 'open' && !item.handed_over_at && item.due_at < now(),
      followUpOverdue: !!item.follow_up_due_at && item.status === 'insufficient' && item.follow_up_due_at < now()
    };
  };

  // ───── Laboratory: register a specimen received for a lab order ─────
  app.post('/api/v1/specimens', authenticated, labtech, own, storage, (request, response) => {
    const input = z.object({
      orderId: z.string().max(100), specimenType: z.enum(SPECIMEN_TYPES), collectedAt: isoTime, condition: z.enum(['acceptable', 'rejected']),
      rejectionReason: plain(300).optional(), aliquots: z.number().int().min(0).max(50), storage: z.enum(STORAGE), storageLocation: plain(120).optional(),
      priorityPathogen: z.enum(PRIORITY_PATHOGENS).nullable().optional()
    }).strict().parse(request.body);
    const order = labOrder(input.orderId);
    if (!order || order.labTechId !== request.user.id) return response.status(404).json({ error: 'Lab order not found' });
    if (order.status === 'cancelled') return response.status(409).json({ error: 'This order was cancelled' });
    if (store.db.prepare('SELECT 1 FROM specimens WHERE order_id=?').get(input.orderId)) return response.status(409).json({ error: 'A specimen is already registered for this order' });
    if (input.condition === 'rejected' && !(input.rejectionReason || '').trim()) return response.status(400).json({ error: 'rejectionReason: Say why the specimen was rejected' });
    if (Date.parse(input.collectedAt) > Date.now() + 5 * 60000) return response.status(400).json({ error: 'collectedAt: The collection time cannot be in the future' });
    const health = (() => { try { return healthRecord(config, store, order.patientId); } catch (error) { return null; } })();
    const at = now(), id = randomUUID(), code = nextCode(), hold = input.priorityPathogen ? 1 : 0;
    const stored = input.condition === 'acceptable' && input.storage !== 'not_stored' && input.aliquots > 0;
    store.db.prepare(`INSERT INTO specimens (id,code,order_id,patient_id,lab_tech_id,laboratory,test_type,specimen_type,ordered_at,collected_at,received_at,condition,rejection_reason,
      aliquots,storage,storage_location,priority_pathogen,outcome,region,age_band,sex,status,public_health_hold,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(id, code, input.orderId, order.patientId, request.user.id, request.user.laboratory || request.user.name, order.testType, input.specimenType, order.orderedAt || null,
        new Date(input.collectedAt).toISOString(), at, input.condition, input.condition === 'rejected' ? input.rejectionReason.trim() : null, input.aliquots, input.storage,
        input.storageLocation || '', input.priorityPathogen || null, 'pending', health?.location?.region || 'unknown', ageBand(health?.identity?.dateOfBirth), health?.identity?.gender || 'unknown',
        stored ? 'stored' : 'not_stored', hold, at, at);
    event(id, 'received', request.user.id, { condition: input.condition, aliquots: input.aliquots, storage: input.storage, priorityPathogen: input.priorityPathogen || null });
    store.audit(request.user.id, 'SPECIMEN_REGISTERED', { targetId: order.patientId, details: { specimen: code, priorityPathogen: input.priorityPathogen || null }, ip: request.ip });
    if (hold) {
      notifyAdmins(`HFA SilverStrong: A specimen for a priority disease was registered (${code}). Sign in to review public-health specimens.`);
      // Art. 2c: a request left open because earlier specimens were insufficient must be told within 24-48 hours.
      const waiting = store.db.prepare("SELECT id FROM specimen_requests WHERE status='insufficient' AND pathogen=? AND follow_up_due_at IS NULL").all(input.priorityPathogen);
      for (const item of waiting) store.db.prepare('UPDATE specimen_requests SET follow_up_due_at=? WHERE id=?').run(new Date(Date.now() + FOLLOW_UP_HOURS * HOUR).toISOString(), item.id);
    }
    response.status(201).json(ok({ specimen: labView(row(id)) }, 'Specimen registered'));
  });

  app.get('/api/v1/specimens', authenticated, labtech, (request, response) => {
    const items = store.db.prepare('SELECT * FROM specimens WHERE lab_tech_id=? ORDER BY received_at DESC LIMIT 500').all(request.user.id);
    response.set('Cache-Control', 'no-store').json(ok({ specimens: items.map(labView), specimenTypes: SPECIMEN_TYPES, storage: STORAGE, pathogens: PRIORITY_PATHOGENS, outcomes: OUTCOMES }));
  });

  // Chain of custody: result, aliquot used, storage moved, surveillance notified, destroyed.
  app.post('/api/v1/specimens/:id/events', authenticated, own, (request, response) => {
    const item = row(request.params.id);
    const actor = request.user;
    if (!item) return response.sendStatus(404);
    const isLab = actor.role === 'labtech' && actor.id === item.lab_tech_id, isAdmin = actor.role === 'admin';
    if (!isLab && !(isAdmin && request.body?.kind === 'idsr_notified')) return response.status(403).json({ error: 'Only the laboratory that holds this specimen can change it' });
    const input = z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('result'), outcome: z.enum(['positive', 'negative', 'inconclusive']), priorityPathogen: z.enum(PRIORITY_PATHOGENS).nullable().optional() }).strict(),
      z.object({ kind: z.literal('aliquot_used'), count: z.number().int().min(1).max(50), purpose: plain(200, 3) }).strict(),
      z.object({ kind: z.literal('storage_moved'), storage: z.enum(STORAGE), storageLocation: plain(120).optional() }).strict(),
      z.object({ kind: z.literal('idsr_notified'), reference: plain(120, 2) }).strict(),
      z.object({ kind: z.literal('destroyed'), reason: plain(300, 5) }).strict()
    ]).parse(request.body);
    if (['destroyed', 'transferred'].includes(item.status) && input.kind !== 'idsr_notified') return response.status(409).json({ error: `This specimen was ${item.status}` });
    const at = now();
    if (input.kind === 'result') {
      const pathogen = input.priorityPathogen === undefined ? item.priority_pathogen : input.priorityPathogen;
      const hold = pathogen && input.outcome !== 'negative' ? 1 : item.public_health_hold && input.outcome !== 'negative' ? 1 : 0;
      store.db.prepare('UPDATE specimens SET outcome=?, resulted_at=?, priority_pathogen=?, public_health_hold=?, updated_at=? WHERE id=?').run(input.outcome, at, pathogen || null, hold, at, item.id);
      if (hold && !item.public_health_hold) notifyAdmins(`HFA SilverStrong: A specimen for a priority disease needs public-health follow-up (${item.code}). Sign in to review it.`);
    }
    if (input.kind === 'aliquot_used') {
      if (input.count > item.aliquots) return response.status(409).json({ error: `Only ${item.aliquots} aliquots are left` });
      const left = item.aliquots - input.count;
      store.db.prepare('UPDATE specimens SET aliquots=?, status=?, updated_at=? WHERE id=?').run(left, left === 0 ? 'used_up' : item.status, at, item.id);
    }
    if (input.kind === 'storage_moved') store.db.prepare("UPDATE specimens SET storage=?, storage_location=?, status=CASE WHEN ?='not_stored' THEN 'not_stored' ELSE 'stored' END, updated_at=? WHERE id=?").run(input.storage, input.storageLocation || '', input.storage, at, item.id);
    if (input.kind === 'idsr_notified') {
      if (!item.priority_pathogen) return response.status(400).json({ error: 'Only specimens for a priority disease are reported this way' });
      store.db.prepare('UPDATE specimens SET idsr_notified_at=?, idsr_reference=?, updated_at=? WHERE id=?').run(at, input.reference, at, item.id);
    }
    if (input.kind === 'destroyed') {
      if (item.public_health_hold) return response.status(409).json({ error: 'This specimen is held for public health and cannot be destroyed until an administrator releases it' });
      if (openRequestFor(item.id)) return response.status(409).json({ error: 'This specimen is part of an open public-health request' });
      store.db.prepare("UPDATE specimens SET status='destroyed', aliquots=0, updated_at=? WHERE id=?").run(at, item.id);
    }
    event(item.id, input.kind, actor.id, input);
    store.audit(actor.id, 'SPECIMEN_UPDATED', { targetId: item.patient_id, details: { specimen: item.code, kind: input.kind }, ip: request.ip });
    response.json(ok({ specimen: labView(row(item.id)) }));
  });

  app.get('/api/v1/specimens/:id/history', authenticated, (request, response) => {
    const item = row(request.params.id);
    if (!item || !(request.user.role === 'admin' || request.user.id === item.lab_tech_id)) return response.sendStatus(404);
    const events = store.db.prepare('SELECT e.kind, e.details, e.created_at AS at, u.name AS actor FROM specimen_events e LEFT JOIN users u ON u.id=e.actor_id WHERE specimen_id=? ORDER BY e.created_at').all(item.id)
      .map(entry => ({ ...entry, details: JSON.parse(entry.details) }));
    response.json(ok({ code: item.code, events }));
  });

  // ───── Analysis (laboratory: its own; administrators: all, de-identified) ─────
  function analysis(items) {
    const resulted = items.filter(item => ['positive', 'negative', 'inconclusive'].includes(item.outcome));
    const group = key => {
      const map = new Map();
      for (const item of items) {
        const name = key(item), entry = map.get(name) || { name, specimens: 0, rejected: 0, resulted: 0, positive: 0, negative: 0, inconclusive: 0 };
        entry.specimens++; if (item.condition === 'rejected') entry.rejected++;
        if (['positive', 'negative', 'inconclusive'].includes(item.outcome)) { entry.resulted++; entry[item.outcome]++; }
        map.set(name, entry);
      }
      return [...map.values()].map(entry => ({ ...entry, positivity: entry.positive + entry.negative ? Math.round(entry.positive / (entry.positive + entry.negative) * 1000) / 10 : null }))
        .sort((a, b) => b.specimens - a.specimens);
    };
    const hours = (from, to) => from && to ? (Date.parse(to) - Date.parse(from)) / HOUR : NaN;
    return {
      totals: {
        specimens: items.length, rejected: items.filter(item => item.condition === 'rejected').length, resulted: resulted.length,
        positive: resulted.filter(item => item.outcome === 'positive').length, pending: items.filter(item => item.outcome === 'pending' && item.condition !== 'rejected').length,
        priority: items.filter(item => item.priority_pathogen).length, held: items.filter(item => item.public_health_hold).length, idsrOverdue: items.filter(idsrOverdue).length,
        stored: items.filter(item => item.status === 'stored').length
      },
      turnaround: {
        orderToReceiptHours: median(items.map(item => hours(item.ordered_at, item.received_at))),
        collectionToReceiptHours: median(items.map(item => hours(item.collected_at, item.received_at))),
        receiptToResultHours: median(resulted.map(item => hours(item.received_at, item.resulted_at)))
      },
      byTest: group(item => item.test_type), byRegion: group(item => item.region), bySpecimenType: group(item => item.specimen_type),
      byWeek: group(item => isoWeek(item.received_at)).sort((a, b) => a.name.localeCompare(b.name)),
      byPathogen: group(item => item.priority_pathogen || 'none').filter(entry => entry.name !== 'none')
    };
  }
  const range = query => {
    const parsed = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(query || {});
    return { from: parsed.from || '0000-01-01', to: parsed.to ? `${parsed.to}T23:59:59.999Z` : '9999-12-31' };
  };
  app.get('/api/v1/specimens/analysis', authenticated, labtech, (request, response) => {
    const { from, to } = range(request.query);
    response.set('Cache-Control', 'no-store').json(ok(analysis(store.db.prepare('SELECT * FROM specimens WHERE lab_tech_id=? AND received_at BETWEEN ? AND ?').all(request.user.id, from, to))));
  });
  app.get('/api/v1/admin/specimens/analysis', authenticated, admin, (request, response) => {
    const { from, to } = range(request.query);
    const items = store.db.prepare('SELECT * FROM specimens WHERE received_at BETWEEN ? AND ?').all(from, to);
    store.audit(request.user.id, 'SPECIMEN_ANALYSIS_VIEWED', { details: { specimens: items.length }, ip: request.ip });
    const laboratories = [...new Set(items.map(item => item.laboratory))].length;
    response.set('Cache-Control', 'no-store').json(ok({ ...analysis(items), laboratories }));
  });
  // Weekly counts by region, test and result for the Ministry (DHIS2-style); counts below 3 are hidden.
  app.get('/api/v1/admin/specimens/export.csv', authenticated, admin, (request, response) => {
    const { from, to } = range(request.query);
    const cells = new Map();
    for (const item of store.db.prepare('SELECT * FROM specimens WHERE received_at BETWEEN ? AND ?').all(from, to)) {
      const key = [isoWeek(item.received_at), item.region, item.test_type, item.priority_pathogen || '', item.condition === 'rejected' ? 'rejected' : item.outcome].join('\u0001');
      cells.set(key, (cells.get(key) || 0) + 1);
    }
    const quote = value => `"${String(value).replace(/"/g, '""')}"`;
    const lines = [['week', 'region', 'test', 'priority_disease', 'result', 'specimens'].join(',')];
    for (const [key, count] of [...cells.entries()].sort()) lines.push([...key.split('\u0001').map(quote), count < SMALL_CELL ? `"<${SMALL_CELL}"` : count].join(','));
    store.audit(request.user.id, 'SPECIMEN_EXPORT', { details: { rows: lines.length - 1 }, ip: request.ip });
    response.set('Content-Disposition', 'attachment; filename="hfa-laboratory-weekly.csv"').type('text/csv').send(lines.join('\n') + '\n');
  });

  // ───── Administrators: public-health specimens and official requests ─────
  app.get('/api/v1/admin/specimens/public-health', authenticated, admin, (request, response) => {
    const items = store.db.prepare('SELECT * FROM specimens WHERE priority_pathogen IS NOT NULL OR public_health_hold=1 ORDER BY received_at DESC LIMIT 500').all();
    const requests = store.db.prepare('SELECT * FROM specimen_requests ORDER BY received_at DESC LIMIT 200').all().map(requestView);
    store.audit(request.user.id, 'SPECIMEN_REGISTER_VIEWED', { details: { specimens: items.length }, ip: request.ip });
    response.set('Cache-Control', 'no-store').json(ok({
      specimens: items.map(item => ({ id: item.id, ...manifestEntry(item), status: item.status, publicHealthHold: !!item.public_health_hold, externalBlock: !!item.external_block,
        idsrNotifiedAt: item.idsr_notified_at, idsrReference: item.idsr_reference, idsrOverdue: idsrOverdue(item) })),
      requests, pathogens: PRIORITY_PATHOGENS, authorities: AUTHORITIES, requestDays: REQUEST_DAYS, followUpHours: FOLLOW_UP_HOURS
    }));
  });

  app.post('/api/v1/admin/specimens/:id/release-hold', authenticated, admin, own, (request, response) => {
    const item = row(request.params.id);
    if (!item) return response.sendStatus(404);
    const input = z.object({ reason: plain(500, 10) }).strict().parse(request.body);
    if (openRequestFor(item.id)) return response.status(409).json({ error: 'This specimen is part of an open public-health request' });
    store.db.prepare('UPDATE specimens SET public_health_hold=0, updated_at=? WHERE id=?').run(now(), item.id);
    event(item.id, 'hold_released', request.user.id, input);
    store.audit(request.user.id, 'SPECIMEN_HOLD_RELEASED', { targetId: item.patient_id, details: { specimen: item.code }, ip: request.ip });
    response.json(ok({ released: true }));
  });

  app.post('/api/v1/admin/specimen-requests', authenticated, admin, own, (request, response) => {
    const input = z.object({
      reference: plain(120, 3), authority: z.enum(AUTHORITIES), authorityContact: plain(200).optional(), pathogen: z.enum(PRIORITY_PATHOGENS),
      description: plain(1000, 10), receivedAt: isoTime, note: plain(1000).optional()
    }).strict().parse(request.body);
    const received = new Date(input.receivedAt);
    if (received.getTime() > Date.now() + 5 * 60000) return response.status(400).json({ error: 'receivedAt: The request date cannot be in the future' });
    const id = randomUUID(), at = now();
    store.db.prepare(`INSERT INTO specimen_requests (id,reference,authority,authority_contact,pathogen,description,received_at,due_at,status,note,created_by,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, input.reference, input.authority, input.authorityContact || '', input.pathogen, input.description,
      received.toISOString(), new Date(received.getTime() + REQUEST_DAYS * DAY).toISOString(), 'open', input.note || '', request.user.id, at);
    store.audit(request.user.id, 'SPECIMEN_REQUEST_RECORDED', { details: { request: id, authority: input.authority, pathogen: input.pathogen }, ip: request.ip });
    response.status(201).json(ok({ request: requestView(store.db.prepare('SELECT * FROM specimen_requests WHERE id=?').get(id)) }, 'Request recorded'));
  });

  const requestRow = id => store.db.prepare('SELECT * FROM specimen_requests WHERE id=?').get(id);
  // Choose the specimens that answer the request (only ones still available).
  app.post('/api/v1/admin/specimen-requests/:id/specimens', authenticated, admin, own, (request, response) => {
    const item = requestRow(request.params.id);
    if (!item) return response.sendStatus(404);
    if (!['open', 'insufficient'].includes(item.status)) return response.status(409).json({ error: 'This request is closed' });
    const input = z.object({ specimenIds: z.array(z.string().max(100)).max(100) }).strict().parse(request.body);
    for (const specimenId of input.specimenIds) {
      const specimen = row(specimenId);
      if (!specimen) return response.status(400).json({ error: 'specimenIds: A specimen was not found' });
      if (['destroyed', 'transferred'].includes(specimen.status)) return response.status(409).json({ error: `${specimen.code} was ${specimen.status}` });
    }
    store.db.prepare('UPDATE specimen_requests SET specimen_ids=? WHERE id=?').run(JSON.stringify([...new Set(input.specimenIds)]), item.id);
    response.json(ok({ request: requestView(requestRow(item.id)) }));
  });

  // The document describing the specimens (Art. 5e), de-identified.
  app.get('/api/v1/admin/specimen-requests/:id/manifest', authenticated, admin, (request, response) => {
    const item = requestRow(request.params.id);
    if (!item) return response.sendStatus(404);
    const view = requestView(item);
    store.audit(request.user.id, 'SPECIMEN_MANIFEST_EXPORTED', { details: { request: item.id, specimens: view.specimens.length }, ip: request.ip });
    response.set('Content-Disposition', `attachment; filename="hfa-specimen-manifest-${item.reference.replace(/[^A-Za-z0-9_-]/g, '_')}.json"`).json({
      document: 'Description of specimens and related data', sender: 'Healthy Future Africa (HFA SilverStrong)', recipient: item.authority, requestReference: item.reference,
      pathogen: item.pathogen, generatedAt: now(), legalBasis: 'Shared with the Cameroon public-health authority for outbreak response, consistent with Law No. 2024/017 on personal data protection; de-identified (no name, HFA number, telephone, exact birth date or town).',
      specimens: view.specimens
    });
  });

  // Hand-over to the Cameroonian authority: each specimen's custody moves; each patient sees it in their access log.
  app.post('/api/v1/admin/specimen-requests/:id/handover', authenticated, admin, own, (request, response) => {
    const item = requestRow(request.params.id);
    if (!item) return response.sendStatus(404);
    if (!['open', 'insufficient'].includes(item.status)) return response.status(409).json({ error: 'This request is closed' });
    const input = z.object({ handedOverTo: plain(200, 3), reference: plain(120, 2) }).strict().parse(request.body);
    const ids = JSON.parse(item.specimen_ids || '[]');
    if (!ids.length) return response.status(400).json({ error: 'Choose the specimens for this request first' });
    const at = now();
    for (const specimenId of ids) {
      const specimen = row(specimenId);
      if (!specimen || ['destroyed', 'transferred'].includes(specimen.status)) continue;
      store.db.prepare("UPDATE specimens SET status='transferred', updated_at=? WHERE id=?").run(at, specimenId);
      event(specimenId, 'transferred', request.user.id, { to: input.handedOverTo, authority: item.authority, request: item.reference, reference: input.reference });
      store.audit(request.user.id, 'SPECIMEN_SHARED_PUBLIC_HEALTH', { targetId: specimen.patient_id, details: { specimen: specimen.code, authority: item.authority, kind: 'specimen' }, ip: request.ip });
    }
    store.db.prepare("UPDATE specimen_requests SET status='fulfilled', handed_over_at=?, handed_over_to=?, handover_reference=? WHERE id=?").run(at, input.handedOverTo, input.reference, item.id);
    response.json(ok({ request: requestView(requestRow(item.id)) }, 'Hand-over recorded'));
  });

  // Art. 2c: specimens objectively insufficient, on a joint assessment; they must not go to anyone else.
  app.post('/api/v1/admin/specimen-requests/:id/insufficient', authenticated, admin, own, (request, response) => {
    const item = requestRow(request.params.id);
    if (!item) return response.sendStatus(404);
    if (item.status !== 'open') return response.status(409).json({ error: 'Only an open request can be marked insufficient' });
    const input = z.object({ jointAssessment: plain(2000, 20) }).strict().parse(request.body);
    for (const specimenId of JSON.parse(item.specimen_ids || '[]')) {
      store.db.prepare('UPDATE specimens SET external_block=1, public_health_hold=1, updated_at=? WHERE id=?').run(now(), specimenId);
      event(specimenId, 'external_sharing_blocked', request.user.id, { request: item.reference });
    }
    store.db.prepare("UPDATE specimen_requests SET status='insufficient', joint_assessment=? WHERE id=?").run(input.jointAssessment, item.id);
    store.audit(request.user.id, 'SPECIMEN_REQUEST_INSUFFICIENT', { details: { request: item.id }, ip: request.ip });
    response.json(ok({ request: requestView(requestRow(item.id)) }));
  });

  app.post('/api/v1/admin/specimen-requests/:id/close', authenticated, admin, own, (request, response) => {
    const item = requestRow(request.params.id);
    if (!item) return response.sendStatus(404);
    const input = z.object({ note: plain(1000, 10) }).strict().parse(request.body);
    store.db.prepare("UPDATE specimen_requests SET status='closed', closed_by=?, closed_at=?, note=? WHERE id=?").run(request.user.id, now(), [item.note, input.note].filter(Boolean).join('\n'), item.id);
    store.audit(request.user.id, 'SPECIMEN_REQUEST_CLOSED', { details: { request: item.id }, ip: request.ip });
    response.json(ok({ request: requestView(requestRow(item.id)) }));
  });

  // ───── Patients: their own samples ─────
  app.get('/api/v1/me/specimens', authenticated, (request, response) => {
    if (request.user.role !== 'patient') return response.status(403).json({ error: 'Only patients have lab samples' });
    const items = store.db.prepare('SELECT * FROM specimens WHERE patient_id=? ORDER BY received_at DESC').all(request.user.id).map(item => {
      const shared = store.db.prepare("SELECT details, created_at FROM specimen_events WHERE specimen_id=? AND kind='transferred' ORDER BY created_at DESC").get(item.id);
      return { code: item.code, testType: item.test_type, specimenType: item.specimen_type, laboratory: item.laboratory, collectedAt: item.collected_at, status: item.status,
        publicHealthHold: !!item.public_health_hold, sharedWith: shared ? JSON.parse(shared.details).authority : null, sharedAt: shared?.created_at || null };
    });
    response.json(ok({ specimens: items }));
  });
}

module.exports = { installSpecimenRoutes, ensureSpecimenTables, ageBand, SPECIMEN_TYPES, STORAGE, PRIORITY_PATHOGENS, AUTHORITIES, REQUEST_DAYS, FOLLOW_UP_HOURS };
