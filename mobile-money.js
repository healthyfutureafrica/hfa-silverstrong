// Mobile money in the browser (MTN Mobile Money or Orange Money): the payer chooses their operator and number, the HFA
// server sets the amount and sends the request, then we wait while the payer approves on their phone. Resolves only
// when the operator confirms.
(function () {
  const esc = window.hfaEscape, tf = window.hfaFormat;
  const POLL_MS = 4000, GIVE_UP_MS = 11 * 60 * 1000;
  const OPERATORS = {
    mtn_momo: { label: 'MTN Mobile Money', short: 'MTN MoMo', colour: '#ffcc00', ink: '#1a1a1a', approveCode: '*126#' },
    orange_money: { label: 'Orange Money', short: 'Orange Money', colour: '#ff7900', ink: '#ffffff', approveCode: '#150*50#' }
  };

  Object.assign(T.en, {
    mm_title: 'Pay with Mobile Money', mm_operator: 'Pay with', mm_number: 'Your Mobile Money number', mm_number_hint: 'For example 6XX XX XX XX. You will approve the payment on this phone.',
    mm_send: 'Send payment request', mm_cancel: 'Cancel', mm_waiting: 'A payment request for {amount} was sent to {number} ({operator}). Approve it on your phone with your Mobile Money PIN.',
    mm_no_prompt: 'No message on your phone? Dial {code} to see and approve waiting payments.',
    mm_success: 'Payment received. Thank you.', mm_failed: 'The payment was not completed: {reason}', mm_close: 'Close',
    payments_unavailable: 'Online payment is not available yet. The fee is recorded and payable at the health facility.',
    payments_unavailable_short: 'Online payment is not available yet.', fee_due_at_visit: 'Booked. The fee is payable at the visit.', mtn_momo: 'Mobile Money (MTN or Orange)'
  });
  Object.assign(T.fr, {
    mm_title: 'Payer par Mobile Money', mm_operator: 'Payer avec', mm_number: 'Votre numéro Mobile Money', mm_number_hint: 'Par exemple 6XX XX XX XX. Vous validerez le paiement sur ce téléphone.',
    mm_send: 'Envoyer la demande de paiement', mm_cancel: 'Annuler', mm_waiting: 'Une demande de paiement de {amount} a été envoyée au {number} ({operator}). Validez-la sur votre téléphone avec votre code Mobile Money.',
    mm_no_prompt: 'Aucun message sur votre téléphone ? Composez le {code} pour voir et valider les paiements en attente.',
    mm_success: 'Paiement reçu. Merci.', mm_failed: 'Le paiement n’a pas abouti : {reason}', mm_close: 'Fermer',
    payments_unavailable: 'Le paiement en ligne n’est pas encore disponible. Les frais sont enregistrés et payables au centre de santé.',
    payments_unavailable_short: 'Le paiement en ligne n’est pas encore disponible.', fee_due_at_visit: 'Réservé. Les frais sont payables lors de la visite.', mtn_momo: 'Mobile Money (MTN ou Orange)'
  });

  const available = () => ApiState.enabled && ApiState.authenticated && !ApiState.offline && !!ApiState.paymentsAvailable;
  /** The operators the server has switched on (older servers only offered MTN). */
  const operators = () => (Array.isArray(ApiState.paymentProviders) && ApiState.paymentProviders.length ? ApiState.paymentProviders : ['mtn_momo']).filter(id => OPERATORS[id]);
  /** The operator a Cameroon number was first allocated to: only a starting suggestion, numbers can move. */
  function guessOperator(number) {
    const digits = String(number || '').replace(/\D/g, '').replace(/^00/, '').replace(/^237(?=6\d{8}$)/, '');
    if (/^6(7\d|5[0-4]|8[0-4])/.test(digits)) return 'mtn_momo';
    if (/^6(9\d|5[5-9]|8[5-9])/.test(digits)) return 'orange_money';
    return null;
  }
  const fr = () => LANG === 'fr';
  const reason = code => ({
    payer_did_not_approve_in_time: fr() ? 'non validé à temps' : 'not approved in time', amount_mismatch: fr() ? 'montant différent' : 'amount did not match',
    not_received_by_provider: fr() ? 'demande non reçue par l’opérateur' : 'the operator did not receive the request',
    provider_unavailable: fr() ? 'l’opérateur est indisponible, réessayez plus tard' : 'the operator is unavailable, try again later',
    merchant_pin_refused: fr() ? 'problème du côté de HFA, payez avec l’autre opérateur ou plus tard' : 'a problem on HFA’s side, pay with the other operator or later',
    NOT_ENOUGH_FUNDS: fr() ? 'solde insuffisant' : 'not enough money in the account', PAYER_NOT_FOUND: fr() ? 'ce numéro n’a pas de compte MTN MoMo' : 'this number has no MTN MoMo account',
    APPROVAL_REJECTED: fr() ? 'refusé sur le téléphone' : 'declined on the phone', EXPIRED: fr() ? 'expiré' : 'expired', FAILED: fr() ? 'échec' : 'failed', TIMEOUT: fr() ? 'délai dépassé' : 'timed out'
  }[code] || code || '—');

  /** What the server needs to price this payment (it never accepts an amount from the browser). */
  // A new attempt (after the operator refused the previous one outright) gets its own key; a retry of the same attempt
  // on a weak network reuses its key and is never charged twice.
  function apiBody(request, msisdn, provider, attempt = 0) {
    const key = request.id.replace(/[^A-Za-z0-9_-]/g, '').padEnd(8, '0').slice(0, attempt ? 58 : 64);
    const body = { purpose: request.purpose, msisdn, idempotencyKey: attempt ? `${key}-r${attempt}` : key };
    if (provider) body.provider = provider;
    if (request.purpose === 'subscription') body.tier = request.metadata.tier;
    if (['consultation_fee', 'nurse_home_visit'].includes(request.purpose)) body.targetId = request.payeeId;
    if (request.purpose === 'coverage_contribution') body.targetId = String(request.metadata.coverageId);
    if (request.metadata.appointmentId) body.details = { appointmentId: String(request.metadata.appointmentId) };
    return body;
  }

  function dialog() {
    let box = document.getElementById('mm-overlay');
    if (!box) {
      box = document.createElement('div');
      box.id = 'mm-overlay'; box.className = 'sg-overlay';
      box.innerHTML = '<div class="sg-box" role="dialog" aria-modal="true" aria-labelledby="mm-title" id="mm-box"></div>';
      document.body.appendChild(box);
    }
    return box;
  }
  const close = () => document.getElementById('mm-overlay')?.remove();
  const chip = (id, checked) => {
    const o = OPERATORS[id];
    return `<label class="mm-op" style="display:flex;align-items:center;gap:8px;flex:1;min-width:140px;padding:10px 12px;border:2px solid var(--bd);border-radius:10px;cursor:pointer">
      <input type="radio" name="mm-op" value="${id}"${checked ? ' checked' : ''}><span aria-hidden="true" style="display:inline-block;width:14px;height:14px;border-radius:50%;background:${o.colour};flex:none"></span><span class="bo sm">${esc(o.label)}</span></label>`;
  };

  /** Runs one payment; resolves { success: true, reference, providerStatus, paymentId } or rejects. */
  function charge(request) {
    return new Promise((resolve, reject) => {
      const box = dialog(), inner = box.querySelector('#mm-box');
      const number = String(CU?.whatsappNumber || CU?.phone || '').replace(/^\+?237/, '');
      const choices = operators();
      const first = choices.includes(guessOperator(number)) ? guessOperator(number) : choices[0];
      inner.innerHTML = `<h2 id="mm-title">📱 ${esc(t('mm_title'))}</h2>
        <div class="fg mt8"><label class="fl" for="mm-number">${esc(t('mm_number'))}</label><input class="fc" id="mm-number" inputmode="tel" autocomplete="tel" value="${esc(number)}"></div>
        <p class="mu sm">${esc(t('mm_number_hint'))}</p>
        ${choices.length > 1 ? `<fieldset class="fg" style="border:0;padding:0;margin:0 0 12px"><legend class="fl">${esc(t('mm_operator'))}</legend><div style="display:flex;gap:8px;flex-wrap:wrap">${choices.map(id => chip(id, id === first)).join('')}</div></fieldset>`
          : `<input type="hidden" name="mm-op" value="${choices[0]}" checked>`}
        <div id="mm-msg" aria-live="polite"></div>
        <div class="sg-actions"><button type="button" class="btn bs" id="mm-cancel">${esc(t('mm_cancel'))}</button><button type="button" class="btn bp" id="mm-send">${esc(t('mm_send'))}</button></div>`;
      const message = (html, kind = 'ai') => { inner.querySelector('#mm-msg').innerHTML = `<div class="alt ${kind}">${html}</div>`; };
      const chosen = () => (inner.querySelector('input[name="mm-op"]:checked') || inner.querySelector('input[name="mm-op"]'))?.value || choices[0];
      const paint = () => inner.querySelectorAll('.mm-op').forEach(label => { label.style.borderColor = label.querySelector('input').checked ? 'var(--p)' : 'var(--bd)'; });
      let picked = false;
      inner.querySelectorAll('input[name="mm-op"]').forEach(radio => radio.addEventListener('change', () => { picked = true; paint(); }));
      // Until the payer picks, follow the number they type.
      inner.querySelector('#mm-number').addEventListener('input', event => {
        const guess = guessOperator(event.target.value);
        if (picked || !choices.includes(guess)) return;
        const radio = inner.querySelector(`input[name="mm-op"][value="${guess}"]`);
        if (radio && radio.type === 'radio') { radio.checked = true; paint(); }
      });
      paint();
      let attempt = 0;
      inner.querySelector('#mm-number').focus();
      inner.querySelector('#mm-cancel').onclick = () => { close(); reject(new Error(t('payment_failed'))); };
      inner.querySelector('#mm-send').onclick = async () => {
        const send = inner.querySelector('#mm-send'), cancel = inner.querySelector('#mm-cancel');
        const provider = chosen(), typed = inner.querySelector('#mm-number').value;
        send.disabled = true;
        let payment;
        try { payment = (await apiRequest('/api/v1/payments', 'POST', apiBody(request, typed, provider, attempt), 30000)).data.payment; }
        catch (error) { send.disabled = false; message(esc(error.message), 'ae'); return; }
        const operator = OPERATORS[payment.provider] || OPERATORS[provider];
        // Refused outright (no money moved): let the payer correct the number or choose the other operator.
        if (payment.status === 'failed' || payment.status === 'expired') { attempt++; send.disabled = false; message(esc(tf('mm_failed', { reason: reason(payment.failureReason || payment.status) })), 'ae'); return; }
        const amount = `${Number(payment.amount).toLocaleString(fr() ? 'fr-FR' : 'en-GB')} ${payment.currency}`;
        message(`${esc(tf('mm_waiting', { amount, number: typed, operator: operator.label }))}<br><span class="sm">${esc(tf('mm_no_prompt', { code: operator.approveCode }))}</span>`);
        inner.querySelectorAll('input').forEach(input => { input.disabled = true; });
        send.hidden = true; send.style.display = 'none'; cancel.textContent = t('mm_close'); // .btn styles override [hidden]
        const started = Date.now();
        let stop = false;
        cancel.onclick = () => { stop = true; close(); reject(new Error(t('payment_failed'))); };
        while (!stop && payment.status === 'pending' && Date.now() - started < GIVE_UP_MS) {
          await new Promise(done => setTimeout(done, POLL_MS));
          try { payment = (await apiRequest(`/api/v1/payments/${encodeURIComponent(payment.id)}`)).data.payment; } catch (error) { /* weak network: keep waiting */ }
        }
        if (stop) return;
        if (payment.status === 'successful') {
          message(esc(t('mm_success')), 'ao');
          setTimeout(close, 1200);
          resolve({ success: true, reference: payment.financialTransactionId || payment.id, providerStatus: 'completed', paymentId: payment.id, amount: payment.amount, currency: payment.currency, provider: payment.provider });
        } else {
          message(esc(tf('mm_failed', { reason: reason(payment.failureReason || payment.status) })), 'ae');
          reject(new Error(tf('mm_failed', { reason: reason(payment.failureReason || payment.status) })));
        }
      };
    });
  }

  window.HFAMobileMoney = { available, charge, apiBody, operators, guessOperator, OPERATORS };
})();
