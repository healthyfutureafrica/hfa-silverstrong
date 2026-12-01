// Real payments with mobile money (MTN Mobile Money and Orange Money, see ./mobile-money), inside the main server.
//
// - The server decides every amount from its own records (doctor's fee, subscription price, nurse's home-visit fee,
//   rescheduling fee), never from the browser, and converts USD prices to XAF at the CEMAC display rate.
// - The payer chooses their operator and approves the request on their phone; the result is taken only from the
//   operator (status check, callback re-checked), and the amount and currency it reports must match what was asked for.
// - Idempotency keys make retries on weak networks safe: the same key never charges twice.
// - A paid subscription becomes active only after the operator confirms the payment.
// - Without operator credentials nothing is ever marked paid: GET /api/v1/payments/options says payments are unavailable.
const { randomUUID } = require('node:crypto');
const { z } = require('zod');
const { createProviders, mobileMoneySettings, guessOperator, ProviderError, WEBHOOK_PATHS, PROVIDER_IDS } = require('./mobile-money');
const { seal } = require('./records');
const { filesConfigured } = require('./files');

const USD_TO_XAF = 600; // same fixed CEMAC rate as the prices shown in the app
const SUBSCRIPTION_XAF = { essential: 1000, standard: 3000, premium: 10000 };
const RESCHEDULE_USD = 5;
const DEFAULT_HOME_VISIT_USD = 10;
const TIMEOUT_MS = 10 * 60 * 1000; // the payer has 10 minutes to approve on their phone
const POLL_BACKOFF_SECONDS = [5, 10, 20, 30, 60];
const MAX_NOT_FOUND = 4;
const PURPOSES = ['consultation_fee', 'subscription', 'nurse_home_visit', 'appointment_reschedule', 'coverage_contribution'];
// Charged in XAF at the price set by the scheme (CSU contribution or insurer premium, see coverage.js).
const XAF_PURPOSES = ['subscription', 'coverage_contribution'];
const DESCRIPTIONS = { consultation_fee: 'Consultation fee', subscription: 'Monthly plan', nurse_home_visit: 'Nurse home visit', appointment_reschedule: 'Rescheduling fee', coverage_contribution: 'Health coverage' };
const fail = (message, status) => Object.assign(new Error(message), { status });

function ensurePaymentTable(store) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY, payer_id TEXT NOT NULL REFERENCES users(id), purpose TEXT NOT NULL, target_id TEXT, details TEXT NOT NULL DEFAULT '{}',
    amount INTEGER NOT NULL, currency TEXT NOT NULL, usd REAL NOT NULL, provider TEXT NOT NULL, provider_reference TEXT NOT NULL UNIQUE,
    idempotency_key TEXT NOT NULL, msisdn_nonce BLOB, msisdn_encrypted BLOB, msisdn_tag BLOB,
    status TEXT NOT NULL, provider_status TEXT, failure_reason TEXT, financial_transaction_id TEXT,
    created_at TEXT NOT NULL, completed_at TEXT, expires_at INTEGER NOT NULL, next_poll_at INTEGER, poll_attempts INTEGER NOT NULL DEFAULT 0, not_found_count INTEGER NOT NULL DEFAULT 0,
    UNIQUE(payer_id, idempotency_key)
  );
  CREATE INDEX IF NOT EXISTS payments_pending ON payments(status, next_poll_at);`);
}

class Payments {
  constructor(config, store, { providers = createProviders(mobileMoneySettings(), { origin: config.origin }) } = {}) {
    this.config = config; this.store = store; this.providers = providers;
    ensurePaymentTable(store);
  }
  get available() { return Object.keys(this.providers).length > 0 && filesConfigured(this.config); }
  /** Plans and coverage are priced in XAF, so they need an operator that charges XAF (not the MTN EUR sandbox). */
  get xafAvailable() { return this.available && Object.values(this.providers).some(provider => provider.currency === 'XAF'); }
  get providerList() { return this.available ? Object.values(this.providers).map(({ id, label, currency, sandbox }) => ({ id, label, currency, sandbox })) : []; }

  /** Price in USD decided by the server for this purpose. */
  priceUsd(payer, { purpose, targetId, tier }) {
    if (purpose === 'subscription') {
      if (!SUBSCRIPTION_XAF[tier]) throw fail('Choose one of the paid monthly plans', 400);
      return SUBSCRIPTION_XAF[tier] / USD_TO_XAF;
    }
    if (purpose === 'coverage_contribution') { if (!this.coverage) throw fail('Coverage is not available', 503); return this.coverage.priceXaf(payer, targetId) / USD_TO_XAF; }
    if (purpose === 'appointment_reschedule') return RESCHEDULE_USD;
    const target = targetId && this.store.user(targetId);
    if (purpose === 'consultation_fee') { if (target?.role !== 'doctor' || !(target.consultationFee > 0)) throw fail('This doctor has no consultation fee', 400); return target.consultationFee; }
    if (purpose === 'nurse_home_visit') { if (target?.role !== 'nurse' || target.status !== 'active') throw fail('Choose an active nurse', 400); return Number(target.homeVisitFee) > 0 ? Number(target.homeVisitFee) : DEFAULT_HOME_VISIT_USD; }
    throw fail('Unknown payment', 400);
  }

  /** The operator the payer chose; without a choice, the one their number was first allocated to, or the only one. */
  chooseProvider(input) {
    const ids = Object.keys(this.providers);
    const id = input.provider || (ids.length === 1 ? ids[0] : guessOperator(input.msisdn) || ids[0]);
    const provider = this.providers[id];
    if (!provider) {
      const others = Object.values(this.providers).map(item => item.label).join(' or ');
      throw fail(`${id === 'orange_money' ? 'Orange Money' : 'MTN Mobile Money'} is not available yet. Pay with ${others}.`, 400);
    }
    return provider;
  }

  summary(row) {
    return row && { id: row.id, purpose: row.purpose, targetId: row.target_id, amount: row.amount, currency: row.currency, usd: row.usd, provider: row.provider,
      status: row.status, failureReason: row.failure_reason, financialTransactionId: row.financial_transaction_id, createdAt: row.created_at, completedAt: row.completed_at, details: JSON.parse(row.details || '{}') };
  }
  row(id) { return this.store.db.prepare('SELECT * FROM payments WHERE id=?').get(id); }

  async initiate(payer, input) {
    const replay = this.store.db.prepare('SELECT * FROM payments WHERE payer_id=? AND idempotency_key=?').get(payer.id, input.idempotencyKey);
    if (replay) {
      if (replay.purpose !== input.purpose || (replay.target_id || null) !== (input.targetId || input.tier || null)) throw fail('This payment key was already used for a different payment', 409);
      return { payment: this.summary(replay), replayed: true };
    }
    const provider = this.chooseProvider(input);
    const msisdn = provider.msisdn(input.msisdn);
    if (!msisdn) throw fail(`Enter a valid ${provider.label} number, for example 6XX XX XX XX`, 400);
    if (XAF_PURPOSES.includes(input.purpose) && provider.currency !== 'XAF') throw fail('Subscriptions and health coverage can only be charged in XAF', 503);
    const usd = this.priceUsd(payer, input);
    const amount = input.purpose === 'subscription' ? SUBSCRIPTION_XAF[input.tier] : input.purpose === 'coverage_contribution' ? this.coverage.priceXaf(payer, input.targetId) : Math.round(usd * USD_TO_XAF);
    const currency = XAF_PURPOSES.includes(input.purpose) ? 'XAF' : provider.currency;
    const id = randomUUID(), reference = provider.newReference(), now = Date.now();
    const sealed = seal(this.config, `payment-msisdn:${id}`, Buffer.from(msisdn));
    this.store.db.prepare(`INSERT INTO payments (id,payer_id,purpose,target_id,details,amount,currency,usd,provider,provider_reference,idempotency_key,msisdn_nonce,msisdn_encrypted,msisdn_tag,status,created_at,expires_at,next_poll_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, payer.id, input.purpose, input.targetId || input.tier || null, JSON.stringify(input.details || {}), amount, currency, usd, provider.id, reference,
      input.idempotencyKey, sealed.nonce, sealed.encrypted, sealed.tag, 'pending', new Date(now).toISOString(), now + TIMEOUT_MS, now + POLL_BACKOFF_SECONDS[0] * 1000);
    this.store.audit(payer.id, 'PAYMENT_REQUESTED', { targetId: payer.id, details: { paymentId: id, purpose: input.purpose, amount, currency, provider: provider.id } });
    const keepReference = value => { if (value && value !== reference) this.store.db.prepare('UPDATE payments SET provider_reference=? WHERE id=?').run(value, id); };
    try {
      keepReference((await provider.start({ reference, paymentId: id, amount, currency, msisdn, description: `HFA SilverStrong - ${DESCRIPTIONS[input.purpose]}` })).reference);
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      keepReference(error.reference);
      if (!error.uncertain) this.finalise(id, 'failed', { failureReason: error.reason || `provider_rejected_${error.status}` });
      // Otherwise the outcome is unknown (timeout, 5xx): stay pending; status checks will learn the truth.
    }
    return { payment: this.summary(this.row(id)), replayed: false };
  }

  /** Moves a pending payment to its final status exactly once, and applies what it paid for. */
  finalise(id, status, fields = {}) {
    const row = this.row(id);
    if (!row || row.status !== 'pending') return row;
    this.store.db.exec('BEGIN IMMEDIATE');
    try {
      const changed = this.store.db.prepare("UPDATE payments SET status=?,provider_status=?,failure_reason=?,financial_transaction_id=?,completed_at=?,next_poll_at=NULL WHERE id=? AND status='pending'")
        .run(status, fields.providerStatus || null, fields.failureReason || null, fields.financialTransactionId || null, new Date().toISOString(), id).changes;
      if (changed && status === 'successful' && row.purpose === 'subscription') {
        const now = new Date(), today = now.toISOString().slice(0, 10), current = this.store.user(row.payer_id)?.subscription;
        const baseDate = current?.status === 'active' && current.renewalDate >= today
          ? new Date(`${current.renewalDate}T00:00:00.000Z`) : now;
        const start = new Date(now), renewal = new Date(Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth() + 1, Math.min(
          baseDate.getUTCDate(), new Date(Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth() + 2, 0)).getUTCDate()
        )));
        this.store.updateUser(row.payer_id, { profile: { subscription: { tier: row.target_id, status: 'active', startDate: start.toISOString().slice(0, 10), renewalDate: renewal.toISOString().slice(0, 10),
          monthlyVisitsAllowed: row.target_id === 'premium' ? 1 : 0, amount: row.amount, currency: row.currency, paymentId: id, paymentStatus: 'completed' } } });
      }
      if (changed && status === 'successful' && row.purpose === 'coverage_contribution' && this.coverage) this.coverage.paid(row);
      if (changed) this.store.audit(row.payer_id, status === 'successful' ? 'PAYMENT_SUCCEEDED' : 'PAYMENT_FAILED', { targetId: row.payer_id, details: { paymentId: id, purpose: row.purpose, provider: row.provider, reason: fields.failureReason || null } });
      this.store.db.exec('COMMIT');
    } catch (error) { this.store.db.exec('ROLLBACK'); throw error; }
    return this.row(id);
  }

  /** Asks the operator for the authoritative status of a pending payment. */
  async refresh(row) {
    const provider = this.providers[row.provider];
    if (row.status !== 'pending' || !provider) return row; // an operator that is switched off cannot settle anything
    let result;
    try { result = await provider.check(row.provider_reference); }
    catch (error) { this.reschedule(row); return this.row(row.id); }
    if (result.state === 'successful') {
      if (Number(result.amount) !== Number(row.amount) || result.currency !== row.currency) return this.finalise(row.id, 'failed', { providerStatus: result.providerStatus, failureReason: 'amount_mismatch' });
      return this.finalise(row.id, 'successful', { providerStatus: result.providerStatus, financialTransactionId: result.transactionId });
    }
    if (result.state === 'failed') return this.finalise(row.id, 'failed', { providerStatus: result.providerStatus, failureReason: String(result.reason || result.providerStatus).slice(0, 120) });
    if (result.state === 'not_found' && row.not_found_count + 1 >= MAX_NOT_FOUND) return this.finalise(row.id, 'failed', { providerStatus: result.providerStatus || 'NOT_FOUND', failureReason: 'not_received_by_provider' });
    if (Date.now() >= row.expires_at) return this.finalise(row.id, 'expired', { providerStatus: result.providerStatus, failureReason: 'payer_did_not_approve_in_time' });
    this.reschedule(row, result.state === 'not_found');
    return this.row(row.id);
  }
  reschedule(row, notFound = false) {
    const wait = POLL_BACKOFF_SECONDS[Math.min(row.poll_attempts, POLL_BACKOFF_SECONDS.length - 1)] * 1000;
    this.store.db.prepare('UPDATE payments SET poll_attempts=poll_attempts+1,next_poll_at=?,not_found_count=not_found_count+? WHERE id=?').run(Date.now() + wait, notFound ? 1 : 0, row.id);
  }
  async pollDue() {
    for (const row of this.store.db.prepare("SELECT * FROM payments WHERE status='pending' AND next_poll_at<=? ORDER BY next_poll_at LIMIT 20").all(Date.now())) await this.refresh(row);
  }
  /** Operator callback: never trusted alone; it only triggers a status check of that operator's payment. */
  async callback(providerId, body) {
    const provider = this.providers[providerId];
    if (!provider) return;
    const { paymentId, reference } = provider.callbackLookup(body);
    const row = (paymentId && this.row(paymentId)) || (reference && this.store.db.prepare('SELECT * FROM payments WHERE provider_reference=?').get(reference));
    if (row && row.provider === providerId) await this.refresh(row);
  }
}

/** Routes that must work without the app's request header (operators call them): installed before the CSRF guard. */
function installPaymentWebhook(app, payments) {
  const express = require('express');
  for (const id of PROVIDER_IDS) {
    const handler = async (request, response) => {
      const secret = payments.providers[id]?.callbackSecret;
      if (!secret || request.params.secret !== secret) return response.sendStatus(404);
      try { await payments.callback(id, request.body); } catch (error) { /* status checks will retry */ }
      response.sendStatus(200);
    };
    app.post(`/api/v1/payments/webhooks/${WEBHOOK_PATHS[id]}/:secret`, express.json({ limit: '32kb' }), handler);
    app.put(`/api/v1/payments/webhooks/${WEBHOOK_PATHS[id]}/:secret`, express.json({ limit: '32kb' }), handler);
  }
}

function installPaymentRoutes(app, config, store, authenticated, payments) {
  const envelope = (data, message = 'OK') => ({ success: true, data, message, timestamp: new Date().toISOString() });
  const patientOnly = (request, response, next) => request.user.role !== 'patient' || request.impersonator ? response.status(403).json({ error: 'Only the patient can pay' }) : next();

  app.get('/api/v1/payments/options', authenticated, (request, response) => response.json(envelope({
    available: payments.available, subscriptionAvailable: payments.xafAvailable, providers: payments.providerList,
    usdToXaf: USD_TO_XAF, prices: { subscription: SUBSCRIPTION_XAF, appointmentReschedule: RESCHEDULE_USD }
  })));

  app.post('/api/v1/payments', authenticated, patientOnly, async (request, response) => {
    if (!payments.available) return response.status(503).json({ error: 'Online payment is not available yet. Pay at the health facility.', code: 'payments_unavailable' });
    const input = z.object({
      purpose: z.enum(PURPOSES), targetId: z.string().max(100).optional(), tier: z.enum(['essential', 'standard', 'premium']).optional(), msisdn: z.string().max(30),
      provider: z.enum(PROVIDER_IDS).optional(),
      idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/), details: z.record(z.string(), z.union([z.string().max(200), z.number()])).optional()
    }).strict().parse(request.body);
    const subscription = request.user.subscription;
    const hasCurrentPlan = subscription?.status === 'active'
      && ['essential', 'standard', 'premium', 'basic'].includes(subscription.tier)
      && typeof subscription.renewalDate === 'string'
      && subscription.renewalDate >= new Date().toISOString().slice(0, 10);
    // Government and insurer cover does not depend on an HFA plan.
    if (!hasCurrentPlan && !XAF_PURPOSES.includes(input.purpose)) {
      return response.status(403).json({ error: 'Choose and pay for a patient subscription before making other payments', code: 'subscription_required' });
    }
    try {
      const { payment, replayed } = await payments.initiate(request.user, input);
      response.status(replayed ? 200 : 202).json(envelope({ payment, replayed }, payment.status === 'pending' ? 'Approve the payment request on your phone' : `Payment ${payment.status}`));
    } catch (error) { if (error.status) return response.status(error.status).json({ error: error.message }); throw error; }
  });

  app.get('/api/v1/payments', authenticated, (request, response) =>
    response.json(envelope({ payments: store.db.prepare('SELECT * FROM payments WHERE payer_id=? ORDER BY created_at DESC LIMIT 100').all(request.user.id).map(row => payments.summary(row)) })));

  app.get('/api/v1/payments/:id', authenticated, async (request, response) => {
    let row = payments.row(request.params.id);
    if (!row || (row.payer_id !== request.user.id && request.user.role !== 'admin')) return response.sendStatus(404);
    if (row.status === 'pending') row = await payments.refresh(row);
    response.json(envelope({ payment: payments.summary(row) }));
  });

}

module.exports = { Payments, installPaymentRoutes, installPaymentWebhook, USD_TO_XAF, SUBSCRIPTION_XAF, RESCHEDULE_USD };
