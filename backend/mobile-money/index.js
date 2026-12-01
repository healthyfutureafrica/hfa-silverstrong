// HFA mobile money package: MTN Mobile Money and Orange Money (Cameroon), behind one provider shape.
//
// Every provider object has:
//   id, label, currency, sandbox, callbackSecret
//   msisdn(input)        -> the payer's number in the operator's format, or null when it is not a valid number
//   newReference()       -> a reference stored before the request is sent (MTN uses it; Orange replaces it)
//   start({ reference, paymentId, amount, currency, msisdn, description })
//                        -> { reference }: the operator's reference for status checks
//                           throws ProviderError: uncertain=false means no money moved; uncertain=true means check later
//   check(reference)     -> { state: 'pending' | 'successful' | 'failed' | 'not_found', providerStatus, amount, currency,
//                             transactionId, reason }
//   callbackLookup(body) -> { paymentId, reference }: which payment a callback is about (callbacks only trigger a check)
//
// Only providers whose credentials are all set are created; with none, payments stay unavailable and nothing is charged.
const { ProviderError } = require('./errors');
const { cameroonMobile, guessOperator, localNumber } = require('./msisdn');
const { MtnMomoClient, mtnProvider, mtnSettings } = require('./mtn');
const { OrangeMoneyClient, orangeProvider, orangeSettings, orderIdOf } = require('./orange');

const WEBHOOK_PATHS = { mtn_momo: 'mtn', orange_money: 'orange' };
const PROVIDER_IDS = Object.keys(WEBHOOK_PATHS);

/** Settings for every operator, from the environment (see .env.example). */
function mobileMoneySettings(env = process.env) {
  return { mtn_momo: mtnSettings(env), orange_money: orangeSettings(env) };
}

/** Callbacks need a public HTTPS address and a secret in the path. */
function callbackUrl(origin, id, secret) {
  return secret && String(origin || '').startsWith('https://') ? `${origin}/api/v1/payments/webhooks/${WEBHOOK_PATHS[id]}/${secret}` : '';
}

/** The ready providers, by id. `clients` replaces the HTTP clients (tests). */
function createProviders(settings, { origin = '', clients = {} } = {}) {
  const providers = {};
  if (settings.mtn_momo?.ready) providers.mtn_momo = mtnProvider(settings.mtn_momo, { client: clients.mtn_momo, callbackUrl: callbackUrl(origin, 'mtn_momo', settings.mtn_momo.callbackSecret) });
  if (settings.orange_money?.ready) {
    // Orange requires a notification address; without a callback secret it points at a path that answers 404,
    // and status checks alone settle the payment.
    const url = callbackUrl(origin, 'orange_money', settings.orange_money.callbackSecret) || `${origin}/api/v1/payments/webhooks/orange/off`;
    providers.orange_money = orangeProvider(settings.orange_money, { client: clients.orange_money, callbackUrl: url });
  }
  return providers;
}

module.exports = {
  createProviders, mobileMoneySettings, callbackUrl, WEBHOOK_PATHS, PROVIDER_IDS, ProviderError,
  cameroonMobile, guessOperator, localNumber, MtnMomoClient, OrangeMoneyClient, mtnSettings, orangeSettings, orderIdOf
};
