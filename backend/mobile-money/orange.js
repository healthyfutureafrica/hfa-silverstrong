// Orange Money Cameroon, merchant payment ("mp") API with a USSD push to the payer's phone.
//   1. POST {base}/token                                      -> access token (Basic auth: consumer key + secret,
//                                                                form body grant_type=client_credentials)
//   2. POST {base}/omcoreapis/{version}/mp/init               -> data.payToken (nothing is charged yet)
//   3. POST {base}/omcoreapis/{version}/mp/pay                -> the payer gets a prompt to confirm with their PIN
//   4. GET  {base}/omcoreapis/{version}/mp/paymentstatus/{payToken}
//                                                             -> data.status PENDING | SUCCESSFULL | FAILED | EXPIRED ...
// Every call after the token also carries X-AUTH-TOKEN, a credential issued by Orange with the merchant account.
// The payToken is our reference for status checks. Orange spells success "SUCCESSFULL"; both spellings are accepted.
// Limits seen in production: orderId at most 20 characters; numbers in the 9-digit local form (6XXXXXXXX).
// A wrong merchant PIN blocks the merchant account (unblock with #150*1# from the merchant SIM), so a refused PIN is
// reported loudly and never retried.
const { randomUUID } = require('node:crypto');
const { ProviderError, send, TokenCache } = require('./errors');
const { cameroonMobile, localNumber } = require('./msisdn');

function orangeSettings(env = process.env) {
  const baseUrl = (env.ORANGE_BASE_URL || 'https://api-s1.orange.cm').replace(/\/$/, '');
  const settings = {
    baseUrl, tokenUrl: env.ORANGE_TOKEN_URL || `${baseUrl}/token`, apiVersion: env.ORANGE_API_VERSION || '1.0.2',
    consumerKey: env.ORANGE_CONSUMER_KEY || '', consumerSecret: env.ORANGE_CONSUMER_SECRET || '', authToken: env.ORANGE_AUTH_TOKEN || '',
    merchantNumber: env.ORANGE_MERCHANT_NUMBER ? localNumber(cameroonMobile(env.ORANGE_MERCHANT_NUMBER) || '') : '', pin: env.ORANGE_MERCHANT_PIN || '',
    currency: 'XAF', callbackSecret: env.ORANGE_CALLBACK_SECRET || ''
  };
  settings.ready = !!(settings.consumerKey && settings.consumerSecret && settings.authToken && settings.merchantNumber && settings.pin);
  return settings;
}

const SUCCESS = ['SUCCESSFULL', 'SUCCESSFUL', 'SUCCESS'];
const FAILURE = ['FAILED', 'CANCELLED', 'CANCELED', 'EXPIRED', 'REJECTED'];
/** Orange's order id: our payment id without dashes, cut to 20 characters. */
const orderIdOf = paymentId => String(paymentId).replace(/[^A-Za-z0-9]/g, '').slice(0, 20);

/** Low-level HTTP client. */
class OrangeMoneyClient {
  constructor({ baseUrl, tokenUrl, apiVersion, consumerKey, consumerSecret, authToken, merchantNumber, pin, fetchImpl = fetch, timeoutMs = 20000 }) {
    Object.assign(this, { baseUrl, tokenUrl, apiVersion, consumerKey, consumerSecret, authToken, merchantNumber, pin, fetchImpl, timeoutMs });
    this.tokens = new TokenCache(async () => {
      const response = await send(this.fetchImpl, this.tokenUrl, {
        method: 'POST', body: 'grant_type=client_credentials',
        headers: { Authorization: `Basic ${Buffer.from(`${this.consumerKey}:${this.consumerSecret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }
      }, { timeoutMs: this.timeoutMs, label: 'Orange Money' });
      if (!response.ok) throw new ProviderError('Orange Money authentication failed', { status: response.status, reason: 'provider_unavailable' });
      const data = await response.json();
      return { value: data.access_token, expiresIn: data.expires_in };
    });
  }

  async call(path, { method = 'GET', body } = {}) {
    const attempt = token => send(this.fetchImpl, `${this.baseUrl}/omcoreapis/${this.apiVersion}/mp/${path}`, {
      method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, 'X-AUTH-TOKEN': this.authToken, 'Content-Type': 'application/json', Accept: 'application/json' }
    }, { timeoutMs: this.timeoutMs, label: 'Orange Money' });
    const response = await attempt(await this.tokens.get());
    return response.status === 401 ? attempt(await this.tokens.get(true)) : response;
  }

  static async json(response) { try { return await response.json(); } catch { return {}; } }

  /** Step 1: a payToken. Nothing can be charged before step 2, so every failure here is certain. */
  async init() {
    let response;
    try { response = await this.call('init', { method: 'POST' }); }
    catch (error) { throw new ProviderError(error.message, { status: error.status, reason: error.reason || 'provider_unavailable' }); }
    const payToken = (await OrangeMoneyClient.json(response))?.data?.payToken;
    if (!response.ok || !payToken) throw new ProviderError(`Orange Money could not start the payment (HTTP ${response.status})`, { status: response.status, reason: 'provider_unavailable' });
    return payToken;
  }

  /** Step 2: the push to the payer's phone. Returns Orange's transaction data. */
  async pay({ payToken, amount, msisdn, orderId, description, notifUrl }) {
    let response;
    try {
      response = await this.call('pay', {
        method: 'POST',
        body: { notifUrl, channelUserMsisdn: this.merchantNumber, amount: String(amount), subscriberMsisdn: localNumber(msisdn), pin: this.pin, orderId, description, payToken }
      });
    } catch (error) {
      // The push may have reached Orange: keep the payToken so status checks can find out.
      throw new ProviderError(error.message, { status: error.status, uncertain: true, reference: payToken });
    }
    const data = (await OrangeMoneyClient.json(response))?.data || {};
    if (response.ok) return data;
    if (response.status === 417 && String(data.inittxnstatus || '') === '00036') {
      console.error('Orange Money refused the merchant PIN. Check ORANGE_MERCHANT_PIN; the merchant account may now be blocked (#150*1# on the merchant SIM).');
      throw new ProviderError('Orange Money refused the merchant PIN', { status: 417, reference: payToken, reason: 'merchant_pin_refused' });
    }
    throw new ProviderError(`Orange Money refused the payment request (HTTP ${response.status})`, {
      status: response.status, reference: payToken, uncertain: response.status >= 500 || response.status === 429,
      reason: String(data.inittxnmessage || data.message || '').slice(0, 120) || null
    });
  }

  async status(payToken) {
    const response = await this.call(`paymentstatus/${encodeURIComponent(payToken)}`);
    if (response.status === 404) return { status: 'NOT_FOUND' };
    if (!response.ok) throw new ProviderError(`Orange Money status check failed (HTTP ${response.status})`, { status: response.status, uncertain: true });
    const data = (await OrangeMoneyClient.json(response))?.data || {};
    return { status: String(data.status || 'PENDING').toUpperCase(), amount: data.amount, txnid: data.txnid || null, message: data.confirmtxnmessage || data.inittxnmessage || null };
  }
}

/** The provider used by payments.js (same shape as mtn.js). */
function orangeProvider(settings, { client = null, callbackUrl = '' } = {}) {
  const api = client || new OrangeMoneyClient(settings);
  return {
    id: 'orange_money', label: 'Orange Money', currency: 'XAF', sandbox: false, callbackSecret: settings.callbackSecret,
    msisdn: cameroonMobile,
    // A placeholder until Orange issues the payToken: a payment still holding it was never pushed to the payer.
    newReference: () => `om-unsent-${randomUUID()}`,
    async start({ paymentId, amount, msisdn, description }) {
      const payToken = await api.init();
      const data = await api.pay({ payToken, amount, msisdn, orderId: orderIdOf(paymentId), description: description.slice(0, 100), notifUrl: callbackUrl });
      const status = String(data.status || '').toUpperCase();
      if (FAILURE.includes(status)) throw new ProviderError('Orange Money refused the payment', { reference: payToken, reason: String(data.inittxnmessage || status).slice(0, 120) });
      return { reference: payToken };
    },
    async check(reference) {
      if (reference.startsWith('om-unsent-')) return { state: 'not_found', providerStatus: 'NOT_SENT' };
      const result = await api.status(reference);
      const state = result.status === 'NOT_FOUND' ? 'not_found' : SUCCESS.includes(result.status) ? 'successful' : FAILURE.includes(result.status) ? 'failed' : 'pending';
      return { state, providerStatus: result.status, amount: result.amount, currency: 'XAF', transactionId: result.txnid, reason: state === 'failed' ? (result.message || result.status) : null };
    },
    // Orange's notification names the payToken (top level or inside data).
    callbackLookup: body => {
      const token = body?.payToken || body?.data?.payToken || body?.pay_token;
      return { paymentId: null, reference: typeof token === 'string' ? token : null };
    }
  };
}

module.exports = { OrangeMoneyClient, orangeProvider, orangeSettings, orderIdOf };
