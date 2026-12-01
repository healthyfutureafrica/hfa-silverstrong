// MTN Mobile Money, Collections API (https://momodeveloper.mtn.com).
//   1. POST /collection/token/                 -> access token (Basic auth: API user + API key)
//   2. POST /collection/v1_0/requesttopay      -> the payer gets a prompt on their phone (202 Accepted)
//   3. GET  /collection/v1_0/requesttopay/{id} -> PENDING | SUCCESSFUL | FAILED (+ reason)
// Our reference (X-Reference-Id) is chosen before the request, so a timeout never loses track of a payment.
// Sandbox: target environment "sandbox", currency EUR, base https://sandbox.momodeveloper.mtn.com.
// Cameroon production: "mtncameroon", XAF, base https://proxy.momoapi.mtn.com.
const { randomUUID } = require('node:crypto');
const { ProviderError, send, TokenCache } = require('./errors');
const { cameroonMobile } = require('./msisdn');

function mtnSettings(env = process.env) {
  const targetEnvironment = env.MTN_TARGET_ENVIRONMENT || 'sandbox';
  const settings = {
    baseUrl: env.MTN_BASE_URL || (targetEnvironment === 'sandbox' ? 'https://sandbox.momodeveloper.mtn.com' : 'https://proxy.momoapi.mtn.com'),
    subscriptionKey: env.MTN_COLLECTION_SUBSCRIPTION_KEY || '', apiUser: env.MTN_API_USER || '', apiKey: env.MTN_API_KEY || '',
    targetEnvironment, currency: env.MTN_CURRENCY || (targetEnvironment === 'sandbox' ? 'EUR' : 'XAF'), callbackSecret: env.MTN_CALLBACK_SECRET || ''
  };
  settings.ready = !!(settings.subscriptionKey && settings.apiUser && settings.apiKey);
  return settings;
}

/** Low-level HTTP client. */
class MtnMomoClient {
  constructor({ baseUrl, subscriptionKey, apiUser, apiKey, targetEnvironment, fetchImpl = fetch, timeoutMs = 15000 }) {
    Object.assign(this, { baseUrl: baseUrl.replace(/\/$/, ''), subscriptionKey, apiUser, apiKey, targetEnvironment, fetchImpl, timeoutMs });
    this.tokens = new TokenCache(async () => {
      const response = await this.send('/collection/token/', { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${this.apiUser}:${this.apiKey}`).toString('base64')}` } });
      // No money moves before a token exists, so a refused or failed token request is never "uncertain".
      if (!response.ok) throw new ProviderError('MTN MoMo authentication failed', { status: response.status, reason: 'provider_unavailable' });
      const data = await response.json();
      return { value: data.access_token, expiresIn: data.expires_in };
    });
  }

  send(path, { method = 'GET', headers = {}, body } = {}) {
    return send(this.fetchImpl, `${this.baseUrl}${path}`, {
      method, headers: { 'Ocp-Apim-Subscription-Key': this.subscriptionKey, ...headers }, body: body === undefined ? undefined : JSON.stringify(body)
    }, { timeoutMs: this.timeoutMs, label: 'MTN MoMo' });
  }

  async authorised(path, options = {}) {
    let token;
    try { token = await this.tokens.get(); } catch (error) { throw error instanceof ProviderError ? Object.assign(error, { uncertain: false }) : error; }
    const attempt = value => this.send(path, { ...options, headers: { Authorization: `Bearer ${value}`, 'X-Target-Environment': this.targetEnvironment, ...options.headers } });
    const response = await attempt(token);
    return response.status === 401 ? attempt(await this.tokens.get(true)) : response; // token revoked early: refresh once
  }

  /** Returns when MTN accepted the request (202), or when the reference was already used (409: an earlier attempt arrived). */
  async requestToPay({ referenceId, amount, currency, externalId, msisdn, payerMessage, payeeNote, callbackUrl }) {
    const response = await this.authorised('/collection/v1_0/requesttopay', {
      method: 'POST',
      headers: { 'X-Reference-Id': referenceId, 'Content-Type': 'application/json', ...(callbackUrl ? { 'X-Callback-Url': callbackUrl } : {}) },
      body: { amount: String(amount), currency, externalId, payer: { partyIdType: 'MSISDN', partyId: msisdn }, payerMessage, payeeNote }
    });
    if (response.status === 202 || response.status === 409) return;
    throw new ProviderError(`MTN MoMo refused the payment request (HTTP ${response.status})`, { status: response.status, uncertain: response.status >= 500 || response.status === 429 });
  }

  async getStatus(referenceId) {
    const response = await this.authorised(`/collection/v1_0/requesttopay/${encodeURIComponent(referenceId)}`);
    if (response.status === 404) return { status: 'NOT_FOUND' };
    if (!response.ok) throw new ProviderError(`MTN MoMo status check failed (HTTP ${response.status})`, { status: response.status, uncertain: true });
    const data = await response.json();
    return {
      status: data.status, financialTransactionId: data.financialTransactionId || null,
      reason: typeof data.reason === 'string' ? data.reason : data.reason?.code || null, amount: data.amount, currency: data.currency, externalId: data.externalId
    };
  }
}

/** The provider used by payments.js (same shape as orange.js). */
function mtnProvider(settings, { client = null, callbackUrl = '' } = {}) {
  const api = client || new MtnMomoClient(settings);
  const sandbox = settings.targetEnvironment === 'sandbox';
  return {
    id: 'mtn_momo', label: 'MTN Mobile Money', currency: settings.currency, sandbox, callbackSecret: settings.callbackSecret,
    // The sandbox only accepts MTN's own test numbers (any 8 to 15 digits).
    msisdn: input => sandbox ? (/^\d{8,15}$/.test(String(input || '').replace(/\D/g, '')) ? String(input).replace(/\D/g, '') : null) : cameroonMobile(input),
    newReference: () => randomUUID(),
    async start({ reference, paymentId, amount, currency, msisdn, description }) {
      await api.requestToPay({ referenceId: reference, amount, currency, externalId: paymentId, msisdn, payerMessage: 'HFA SilverStrong', payeeNote: description, callbackUrl });
      return { reference };
    },
    async check(reference) {
      const result = await api.getStatus(reference);
      const state = { SUCCESSFUL: 'successful', FAILED: 'failed', REJECTED: 'failed', TIMEOUT: 'failed', NOT_FOUND: 'not_found' }[result.status] || 'pending';
      return { state, providerStatus: result.status, amount: result.amount, currency: result.currency, transactionId: result.financialTransactionId || null, reason: result.reason || null };
    },
    // MTN sends back our payment id as externalId (and its own referenceId).
    callbackLookup: body => ({ paymentId: typeof body?.externalId === 'string' ? body.externalId : null, reference: typeof body?.referenceId === 'string' ? body.referenceId : null })
  };
}

module.exports = { MtnMomoClient, mtnProvider, mtnSettings };
