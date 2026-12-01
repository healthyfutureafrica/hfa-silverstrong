// An error from a mobile money operator.
//   uncertain: true  -> the request may have reached the operator (timeout, network error, 5xx, 429): the payment stays
//                       pending and status checks learn the truth. Never retried blindly, so it never charges twice.
//   uncertain: false -> the operator certainly did not take money (refused request, bad credentials before any charge).
//   reference        -> the operator's reference, when one was already issued (needed to check the status later).
//   reason           -> a short code for the patient-facing message (for example 'merchant_pin_refused').
class ProviderError extends Error {
  constructor(message, { status = null, uncertain = false, reference = null, reason = null } = {}) {
    super(message);
    this.name = 'ProviderError';
    Object.assign(this, { status, uncertain, reference, reason });
  }
}

/** fetch with a time limit; network failures and timeouts become uncertain ProviderErrors. */
async function send(fetchImpl, url, options, { timeoutMs, label }) {
  try {
    return await fetchImpl(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    throw new ProviderError(`${label} could not be reached`, { uncertain: true });
  }
}

/** Caches an OAuth access token until one minute before it expires. */
class TokenCache {
  constructor(fetchToken) { this.fetchToken = fetchToken; this.cached = null; this.inflight = null; }
  async get(forceRefresh = false) {
    if (!forceRefresh && this.cached && this.cached.expiresAt > Date.now() + 60000) return this.cached.value;
    // Concurrent payments share one token request.
    this.inflight ||= this.fetchToken().then(({ value, expiresIn }) => {
      this.cached = { value, expiresAt: Date.now() + Math.max(Number(expiresIn) || 3600, 120) * 1000 };
      return value;
    }).finally(() => { this.inflight = null; });
    return this.inflight;
  }
}

module.exports = { ProviderError, send, TokenCache };
