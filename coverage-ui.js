// Health coverage (server: backend/coverage.js).
// - Patients: Cameroon's Universal Health Coverage (CSU) — check who phase I covers, ask HFA to enrol them, or record
//   an existing CSU receipt — and the health insurers partnering with HFA: compare plans, apply with consent, pay
//   premiums by MTN Mobile Money or Orange Money when HFA collects them, or record a policy they already hold.
// - Administrators: partners (insurers, with their CIMA approval and plans), applications to accept or decline, the
//   CSU receipt number for each enrolment, and an export of consenting applicants for each partner.
(function () {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const tf = (key, values) => t(key).replace(/\{(\w+)\}/g, (match, name) => name in values ? values[name] : match);
  const online = () => typeof ApiState !== 'undefined' && ApiState.enabled && ApiState.authenticated && !ApiState.offline;
  const fail = (box, error) => { if (box) box.innerHTML = `<div class="alt ae" role="alert">${esc(error.message)}</div>`; };
  const xaf = n => `${Number(n || 0).toLocaleString(LANG === 'fr' ? 'fr-FR' : 'en-US')} FCFA`;

  Object.assign(T.en, {
    cov_nav: 'Health coverage', cov_title: 'Health coverage', cov_intro: 'Your cover from Cameroon’s Universal Health Coverage (CSU) and from health insurers that partner with HFA.',
    cov_admin_nav: 'Coverage partners', cov_admin_title: 'Health coverage partners', cov_admin_intro: 'The CSU and the insurers patients can join through HFA, and the applications to handle.',
    cov_csu_title: 'Universal Health Coverage (CSU)', cov_csu_about: 'Run by the Ministry of Public Health. Phase I covers pregnant women, children aged 0 to 5, people living with HIV, people with tuberculosis and dialysis patients. Enrolment is free. Pregnant women pay a one-off 6,000 FCFA “chèque santé” (antenatal visits, delivery including caesarean, the newborn up to 42 days); dialysis costs 15,000 FCFA a year.',
    cov_csu_official: 'You can also enrol yourself on the CameroonHealthCoverage app, at csu.minsante.cm or with an enrolment agent at a health facility or town hall.',
    cov_csu_hfa: 'HFA is not the government. An HFA enrolment officer completes your request on the official CSU platform and records your receipt number here.',
    cov_csu_enrol: 'Ask HFA to enrol me', cov_csu_have: 'I am already enrolled', cov_target: 'Who the CSU covers that applies to you', cov_plan: 'Plan',
    cov_t_pregnant: 'Pregnant woman', cov_t_child_under_5: 'Child under 5', cov_t_hiv: 'Person living with HIV', cov_t_tuberculosis: 'Person with tuberculosis', cov_t_dialysis: 'Patient needing dialysis',
    cov_id_type: 'Identity document', cov_id_number: 'Document number', cov_id_national_id: 'National ID card', cov_id_birth_certificate: 'Birth certificate', cov_id_residence_permit: 'Residence permit',
    cov_id_passport: 'Passport', cov_id_driving_licence: 'Driving licence', cov_id_indigence_card: 'Indigence card', cov_id_refugee_card: 'Refugee card', cov_id_disability_card: 'Disability card', cov_id_guarantor: 'No document: a guarantor’s document',
    cov_guarantor_name: 'Guarantor’s full name', cov_guarantor_phone: 'Guarantor’s phone', cov_guarantor_id: 'Guarantor’s document number', cov_region: 'Region', cov_town: 'Town or village', cov_due: 'Expected delivery date (optional)',
    cov_receipt: 'Number on your CSU receipt (récépissé)', cov_policy: 'Your policy number', cov_consent_csu: 'I agree that HFA keeps these details and uses them only to enrol me in the CSU on the official platform.',
    cov_consent_ins: 'I agree that HFA shares my name, date of birth, sex, phone, HFA number and these details with {name} for this application.',
    cov_send: 'Send', cov_cancel: 'Cancel', cov_choose: 'Choose…', cov_sent: 'Sent. You will get a notification when it is handled.',
    cov_ins_title: 'Health insurance partners', cov_ins_none: 'No insurer partners yet. Insurers that partner with HFA will appear here.', cov_ins_apply: 'Apply', cov_ins_have: 'I have a policy with this insurer',
    cov_licence: 'CIMA approval {n}', cov_per_month: '{p} a month', cov_per_year: '{p} a year', cov_once: '{p} once', cov_free: 'Free', cov_consult_cover: 'Covers {n}% of consultations',
    cov_mine: 'My cover and applications', cov_mine_none: 'No cover or application yet.', cov_s_requested: 'Being checked', cov_s_approved: 'Accepted: payment due', cov_s_active: 'Active',
    cov_s_declined: 'Not accepted', cov_s_withdrawn: 'Withdrawn', cov_s_ended: 'Ended', cov_paid_until: 'Paid until {date}', cov_reference: 'No. {n}', cov_pay: 'Pay {p}', cov_withdraw: 'Withdraw',
    cov_withdraw_confirm: 'Withdraw this application?', cov_pay_later: 'Online payment is not available yet. You will be told how to pay.', cov_paid: 'Payment received: your cover is active.',
    cov_offline: 'Health coverage needs an internet connection.', pay_p_coverage_contribution: 'Health coverage',
    cov_apps: 'Applications', cov_apps_none: 'No applications.', cov_patient: 'Patient', cov_scheme: 'Coverage', cov_details: 'Details', cov_status: 'Status', cov_k_enrol: 'New', cov_k_existing: 'Already covered',
    cov_accept: 'Accept', cov_decline: 'Decline', cov_end: 'End cover', cov_ask_receipt: 'Receipt number from the CSU platform for this enrolment:', cov_ask_ref: 'Policy or membership number (optional):',
    cov_ask_note: 'Reason shown to the patient (optional):', cov_partners: 'Partners', cov_add_partner: 'Add an insurer', cov_edit: 'Edit', cov_export: 'Export applicants',
    cov_f_name: 'Insurer name', cov_f_licence: 'CIMA approval (licence) number', cov_f_email: 'Contact email', cov_f_phone: 'Contact phone', cov_f_desc: 'Description for patients',
    cov_f_plans: 'Plans, one per line: name | price in FCFA | month, year or once | what it covers | % of consultations covered',
    cov_f_collect: 'HFA collects the payments by Mobile Money, MTN or Orange (only with a signed agreement)', cov_f_status: 'Open for applications', cov_save: 'Save', cov_saved: 'Saved.',
    cov_csu_collect_note: 'Turn on HFA payment collection for the CSU only after an agreement with the Ministry of Public Health. Enrol people on the official platform only once HFA is an approved CSU partner structure.',
    cov_plan_csu_phase1: 'CSU phase I (children 0–5, HIV, tuberculosis)', cov_plan_csu_maternity: 'CSU maternity (chèque santé)', cov_plan_csu_dialysis: 'CSU dialysis',
    cov_g: 'Government', cov_i: 'Insurer', cov_paused: 'Paused', cov_bad_plan: 'Line {n}: write name | price | month, year or once | what it covers'
  });
  Object.assign(T.fr, {
    cov_nav: 'Couverture santé', cov_title: 'Couverture santé', cov_intro: 'Votre couverture par la Couverture Santé Universelle (CSU) du Cameroun et par les assureurs partenaires de HFA.',
    cov_admin_nav: 'Partenaires de couverture', cov_admin_title: 'Partenaires de couverture santé', cov_admin_intro: 'La CSU et les assureurs que les patients peuvent rejoindre via HFA, et les demandes à traiter.',
    cov_csu_title: 'Couverture Santé Universelle (CSU)', cov_csu_about: 'Pilotée par le Ministère de la Santé Publique. La phase I couvre les femmes enceintes, les enfants de 0 à 5 ans, les personnes vivant avec le VIH, les personnes atteintes de tuberculose et les patients dialysés. L’enrôlement est gratuit. Les femmes enceintes paient une fois le « chèque santé » de 6 000 FCFA (consultations prénatales, accouchement y compris césarienne, le nouveau-né jusqu’à 42 jours) ; la dialyse coûte 15 000 FCFA par an.',
    cov_csu_official: 'Vous pouvez aussi vous enrôler vous-même sur l’application CameroonHealthCoverage, sur csu.minsante.cm ou auprès d’un agent enrôleur dans une formation sanitaire ou une mairie.',
    cov_csu_hfa: 'HFA n’est pas l’État. Un agent enrôleur de HFA complète votre demande sur la plateforme officielle de la CSU et enregistre ici votre numéro de récépissé.',
    cov_csu_enrol: 'Demander à HFA de m’enrôler', cov_csu_have: 'Je suis déjà enrôlé(e)', cov_target: 'Ce qui vous concerne dans la CSU', cov_plan: 'Formule',
    cov_t_pregnant: 'Femme enceinte', cov_t_child_under_5: 'Enfant de moins de 5 ans', cov_t_hiv: 'Personne vivant avec le VIH', cov_t_tuberculosis: 'Personne atteinte de tuberculose', cov_t_dialysis: 'Patient ayant besoin de dialyse',
    cov_id_type: 'Pièce d’identité', cov_id_number: 'Numéro de la pièce', cov_id_national_id: 'Carte nationale d’identité', cov_id_birth_certificate: 'Acte de naissance', cov_id_residence_permit: 'Carte de séjour',
    cov_id_passport: 'Passeport', cov_id_driving_licence: 'Permis de conduire', cov_id_indigence_card: 'Carte d’indigence', cov_id_refugee_card: 'Carte de réfugié', cov_id_disability_card: 'Carte d’invalidité', cov_id_guarantor: 'Sans pièce : la pièce d’un garant',
    cov_guarantor_name: 'Nom complet du garant', cov_guarantor_phone: 'Téléphone du garant', cov_guarantor_id: 'Numéro de la pièce du garant', cov_region: 'Région', cov_town: 'Ville ou village', cov_due: 'Date prévue de l’accouchement (facultatif)',
    cov_receipt: 'Numéro de votre récépissé CSU', cov_policy: 'Votre numéro de police', cov_consent_csu: 'J’accepte que HFA conserve ces informations et les utilise uniquement pour m’enrôler à la CSU sur la plateforme officielle.',
    cov_consent_ins: 'J’accepte que HFA transmette mon nom, ma date de naissance, mon sexe, mon téléphone, mon numéro HFA et ces informations à {name} pour cette demande.',
    cov_send: 'Envoyer', cov_cancel: 'Annuler', cov_choose: 'Choisir…', cov_sent: 'Envoyé. Vous recevrez une notification quand ce sera traité.',
    cov_ins_title: 'Assureurs santé partenaires', cov_ins_none: 'Pas encore d’assureur partenaire. Les assureurs partenaires de HFA apparaîtront ici.', cov_ins_apply: 'Souscrire', cov_ins_have: 'J’ai une police chez cet assureur',
    cov_licence: 'Agrément CIMA {n}', cov_per_month: '{p} par mois', cov_per_year: '{p} par an', cov_once: '{p} une fois', cov_free: 'Gratuit', cov_consult_cover: 'Couvre {n} % des consultations',
    cov_mine: 'Ma couverture et mes demandes', cov_mine_none: 'Aucune couverture ni demande.', cov_s_requested: 'En cours de vérification', cov_s_approved: 'Acceptée : paiement dû', cov_s_active: 'Active',
    cov_s_declined: 'Non acceptée', cov_s_withdrawn: 'Retirée', cov_s_ended: 'Terminée', cov_paid_until: 'Payé jusqu’au {date}', cov_reference: 'N° {n}', cov_pay: 'Payer {p}', cov_withdraw: 'Retirer',
    cov_withdraw_confirm: 'Retirer cette demande ?', cov_pay_later: 'Le paiement en ligne n’est pas encore disponible. On vous dira comment payer.', cov_paid: 'Paiement reçu : votre couverture est active.',
    cov_offline: 'La couverture santé nécessite une connexion internet.', pay_p_coverage_contribution: 'Couverture santé',
    cov_apps: 'Demandes', cov_apps_none: 'Aucune demande.', cov_patient: 'Patient', cov_scheme: 'Couverture', cov_details: 'Détails', cov_status: 'Statut', cov_k_enrol: 'Nouvelle', cov_k_existing: 'Déjà couvert',
    cov_accept: 'Accepter', cov_decline: 'Refuser', cov_end: 'Mettre fin', cov_ask_receipt: 'Numéro du récépissé donné par la plateforme CSU pour cet enrôlement :', cov_ask_ref: 'Numéro de police ou d’adhérent (facultatif) :',
    cov_ask_note: 'Motif affiché au patient (facultatif) :', cov_partners: 'Partenaires', cov_add_partner: 'Ajouter un assureur', cov_edit: 'Modifier', cov_export: 'Exporter les demandeurs',
    cov_f_name: 'Nom de l’assureur', cov_f_licence: 'Numéro d’agrément CIMA', cov_f_email: 'E-mail de contact', cov_f_phone: 'Téléphone de contact', cov_f_desc: 'Description pour les patients',
    cov_f_plans: 'Formules, une par ligne : nom | prix en FCFA | month, year ou once | ce qui est couvert | % des consultations couvert',
    cov_f_collect: 'HFA encaisse les paiements par Mobile Money, MTN ou Orange (uniquement avec un accord signé)', cov_f_status: 'Ouvert aux demandes', cov_save: 'Enregistrer', cov_saved: 'Enregistré.',
    cov_csu_collect_note: 'N’activez l’encaissement par HFA pour la CSU qu’après un accord avec le Ministère de la Santé Publique. N’enrôlez des personnes sur la plateforme officielle qu’une fois HFA agréée comme structure partenaire de la CSU.',
    cov_plan_csu_phase1: 'CSU phase I (enfants 0–5 ans, VIH, tuberculose)', cov_plan_csu_maternity: 'CSU maternité (chèque santé)', cov_plan_csu_dialysis: 'CSU dialyse',
    cov_g: 'État', cov_i: 'Assureur', cov_paused: 'En pause', cov_bad_plan: 'Ligne {n} : écrivez nom | prix | month, year ou once | ce qui est couvert'
  });

  let state = null, adminState = null;
  // The CSU's own plans are shown in the reader's language; partners' plans as the insurer wrote them.
  const planName = (id, name) => { const key = 'cov_plan_' + String(id).replace(/-/g, '_'); return t(key) !== key ? t(key) : name; };
  const price = plan => !(plan.priceXaf > 0) ? t('cov_free') : tf(plan.period === 'month' ? 'cov_per_month' : plan.period === 'year' ? 'cov_per_year' : 'cov_once', { p: xaf(plan.priceXaf) });
  const statusBadge = status => `<span class="badge ${status === 'active' ? 'bsu' : ['requested', 'approved'].includes(status) ? 'bwa' : 'bda'}">${esc(t('cov_s_' + status))}</span>`;
  const options = (values, prefix) => `<option value="">${esc(t('cov_choose'))}</option>` + values.map(value => `<option value="${esc(value)}">${esc(prefix ? t(prefix + value) : value)}</option>`).join('');
  const field = (id, label, html) => `<div class="fg"><label class="fl" for="${id}">${esc(label)}</label>${html}</div>`;
  const input = (id, label, extra = '') => field(id, label, `<input class="fc" id="${id}" ${extra}>`);

  // ───── Patients ─────
  async function renderMine(pc) {
    $('tbt').textContent = t('cov_title');
    pc.innerHTML = `<div class="page"><div class="ph"><h2>${esc(t('cov_title'))}</h2><p>${esc(t('cov_intro'))}</p></div><div id="cov-msg" aria-live="polite"></div><div id="cov-box"><div class="card"><p class="mu sm">…</p></div></div></div>`;
    if (!online()) { $('cov-box').innerHTML = `<div class="card"><p class="mu">${esc(t('cov_offline'))}</p></div>`; return; }
    try { state = (await apiRequest('/api/v1/coverage')).data; paintMine(); } catch (error) { fail($('cov-box'), error); }
  }
  function paintMine() {
    const box = $('cov-box'); if (!box || !state) return;
    const csu = state.schemes.find(s => s.kind === 'government'), insurers = state.schemes.filter(s => s.kind === 'insurer');
    const open = id => state.memberships.some(m => m.schemeId === id && ['requested', 'approved', 'active'].includes(m.status));
    const mine = state.memberships.length ? state.memberships.map(m => `<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px 0;border-bottom:1px solid var(--bd)">
        <div style="flex:1;min-width:200px"><div class="bo sm">${esc(m.schemeName)} — ${esc(planName(m.planId, m.planName))}</div>
        <div class="mu sm">${m.targetGroup ? esc(t('cov_t_' + m.targetGroup)) + ' · ' : ''}${m.reference ? esc(tf('cov_reference', { n: m.reference })) + ' · ' : ''}${m.paidUntil ? esc(tf('cov_paid_until', { date: m.paidUntil })) : ''}${m.note ? ' · ' + esc(m.note) : ''}</div></div>
        ${statusBadge(m.status)}
        ${m.payable ? `<button type="button" class="btn bp bsm" data-novalidate onclick="HFACoverage.pay('${esc(m.id)}')">${esc(tf('cov_pay', { p: xaf(m.priceXaf) }))}</button>` : ''}
        ${['requested', 'approved'].includes(m.status) ? `<button type="button" class="btn bs bsm" data-novalidate onclick="HFACoverage.withdraw('${esc(m.id)}')">${esc(t('cov_withdraw'))}</button>` : ''}</div>`).join('')
      : `<p class="mu sm">${esc(t('cov_mine_none'))}</p>`;
    box.innerHTML = `<div class="card mb18"><h3 class="mb12">${esc(t('cov_mine'))}</h3>${mine}</div>
      ${csu ? `<div class="card mb18"><h3>🇨🇲 ${esc(t('cov_csu_title'))}</h3><p class="sm mt8">${esc(t('cov_csu_about'))}</p>
        <ul class="sm mt8" style="padding-left:18px">${csu.plans.map(plan => `<li><strong>${esc(planName(plan.id, plan.name))}</strong> — ${esc(price(plan))}</li>`).join('')}</ul>
        <p class="mu sm mt8">${esc(t('cov_csu_official'))}</p><p class="mu sm">${esc(t('cov_csu_hfa'))}</p>
        ${open(csu.id) ? '' : `<div style="display:flex;gap:8px;flex-wrap:wrap" class="mt8"><button type="button" class="btn bp" data-novalidate onclick="HFACoverage.form('${esc(csu.id)}','enrol')">${esc(t('cov_csu_enrol'))}</button>
          <button type="button" class="btn bs" data-novalidate onclick="HFACoverage.form('${esc(csu.id)}','existing')">${esc(t('cov_csu_have'))}</button></div>`}
        <div id="cov-form-${esc(csu.id)}"></div></div>` : ''}
      <div class="card"><h3 class="mb12">${esc(t('cov_ins_title'))}</h3>${insurers.length ? insurers.map(s => `<div style="padding:12px 0;border-bottom:1px solid var(--bd)">
          <div class="bo">${esc(s.name)}</div><div class="mu sm">${esc(tf('cov_licence', { n: s.licence }))}${s.contactPhone ? ' · ' + esc(s.contactPhone) : ''}${s.contactEmail ? ' · ' + esc(s.contactEmail) : ''}</div>
          <p class="sm mt8">${esc(s.description)}</p>
          <ul class="sm" style="padding-left:18px">${s.plans.map(plan => `<li><strong>${esc(plan.name)}</strong> — ${esc(price(plan))}${plan.covers ? ': ' + esc(plan.covers) : ''}${plan.consultationCoverPercent ? ' · ' + esc(tf('cov_consult_cover', { n: plan.consultationCoverPercent })) : ''}</li>`).join('')}</ul>
          ${open(s.id) ? '' : `<div style="display:flex;gap:8px;flex-wrap:wrap" class="mt8"><button type="button" class="btn bp bsm" data-novalidate onclick="HFACoverage.form('${esc(s.id)}','enrol')">${esc(t('cov_ins_apply'))}</button>
            <button type="button" class="btn bs bsm" data-novalidate onclick="HFACoverage.form('${esc(s.id)}','existing')">${esc(t('cov_ins_have'))}</button></div>`}
          <div id="cov-form-${esc(s.id)}"></div></div>`).join('') : `<p class="mu sm">${esc(t('cov_ins_none'))}</p>`}</div>`;
  }
  function form(schemeId, kind) {
    const s = state.schemes.find(item => item.id === schemeId), host = $('cov-form-' + schemeId); if (!s || !host) return;
    document.querySelectorAll('[id^="cov-form-"]').forEach(el => { el.innerHTML = ''; });
    const csu = s.kind === 'government';
    const plans = `<select class="fc" id="cf-plan" required>${options(s.plans.map(plan => plan.id))}</select>`;
    host.innerHTML = `<form id="cov-form" class="mt12" style="border-top:1px solid var(--bd);padding-top:12px" novalidate>
      ${csu ? field('cf-target', t('cov_target'), `<select class="fc" id="cf-target" required>${options(state.targets, 'cov_t_')}</select>`) : ''}
      ${field('cf-plan', t('cov_plan'), plans)}
      ${kind === 'existing' ? input('cf-ref', t(csu ? 'cov_receipt' : 'cov_policy'), 'required maxlength="60"') : ''}
      ${kind === 'enrol' && csu ? `${field('cf-idtype', t('cov_id_type'), `<select class="fc" id="cf-idtype" required>${options(state.idTypes, 'cov_id_')}</select>`)}
        <div id="cf-id-own">${input('cf-idno', t('cov_id_number'), 'maxlength="40"')}</div>
        <div id="cf-id-guarantor" class="hid">${input('cf-gname', t('cov_guarantor_name'), 'maxlength="120"')}${input('cf-gphone', t('cov_guarantor_phone'), 'inputmode="tel" maxlength="30"')}${input('cf-gid', t('cov_guarantor_id'), 'maxlength="40"')}</div>
        <div id="cf-due-box" class="hid">${input('cf-due', t('cov_due'), 'type="date"')}</div>` : ''}
      ${kind === 'enrol' ? `${field('cf-region', t('cov_region'), `<select class="fc" id="cf-region" ${csu ? 'required' : ''}>${options(state.regions)}</select>`)}${input('cf-town', t('cov_town'), 'maxlength="80"')}` : ''}
      <label class="sm" style="display:flex;gap:8px;align-items:flex-start;margin:10px 0"><input type="checkbox" id="cf-consent" required> <span>${esc(csu ? t('cov_consent_csu') : tf('cov_consent_ins', { name: s.name }))}</span></label>
      <div id="cf-msg" aria-live="polite"></div>
      <div style="display:flex;gap:8px"><button type="button" class="btn bs" data-novalidate onclick="HFACoverage.closeForm()">${esc(t('cov_cancel'))}</button><button type="submit" class="btn bp">${esc(t('cov_send'))}</button></div></form>`;
    const planSelect = $('cf-plan');
    s.plans.forEach((plan, index) => { planSelect.options[index + 1].textContent = `${planName(plan.id, plan.name)} — ${price(plan)}`; });
    // CSU: the plan follows the target group; the guarantor fields replace the document number.
    $('cf-target')?.addEventListener('change', event => {
      const plan = s.plans.find(item => item.targets?.includes(event.target.value)); if (plan) planSelect.value = plan.id;
      $('cf-due-box')?.classList.toggle('hid', event.target.value !== 'pregnant');
    });
    $('cf-idtype')?.addEventListener('change', event => { const g = event.target.value === 'guarantor'; $('cf-id-own').classList.toggle('hid', g); $('cf-id-guarantor').classList.toggle('hid', !g); });
    $('cov-form').addEventListener('submit', event => { event.preventDefault(); send(s, kind); });
    planSelect.focus();
  }
  async function send(s, kind) {
    const value = id => ($(id)?.value || '').trim();
    const details = Object.fromEntries(Object.entries({ targetGroup: value('cf-target'), idType: value('cf-idtype'), idNumber: value('cf-idno'), guarantorName: value('cf-gname'),
      guarantorPhone: value('cf-gphone'), guarantorIdNumber: value('cf-gid'), region: value('cf-region'), town: value('cf-town'), dueDate: value('cf-due') }).filter(([, v]) => v));
    if (details.idType === 'guarantor') delete details.idNumber; else { delete details.guarantorName; delete details.guarantorPhone; delete details.guarantorIdNumber; }
    if (details.targetGroup !== 'pregnant') delete details.dueDate;
    const body = { schemeId: s.id, planId: value('cf-plan'), kind, consent: !!$('cf-consent')?.checked, details, ...(value('cf-ref') ? { reference: value('cf-ref') } : {}) };
    if (!body.consent) { $('cf-msg').innerHTML = `<div class="alt ae" role="alert">${esc(s.kind === 'government' ? t('cov_consent_csu') : tf('cov_consent_ins', { name: s.name }))}</div>`; return; }
    try {
      await apiRequest('/api/v1/coverage/applications', 'POST', body);
      state = (await apiRequest('/api/v1/coverage')).data; paintMine();
      $('cov-msg').innerHTML = `<div class="alt ao mb18" role="status">${esc(t('cov_sent'))}</div>`;
    } catch (error) { fail($('cf-msg'), error); }
  }
  async function pay(id) {
    const m = state?.memberships.find(item => item.id === id); if (!m) return;
    if (!state.paymentsAvailable || typeof HFAMobileMoney === 'undefined' || !HFAMobileMoney.available()) { $('cov-msg').innerHTML = `<div class="alt ai mb18" role="status">${esc(t('cov_pay_later'))}</div>`; return; }
    try {
      await HFAMobileMoney.charge({ id: `cov${id}${Date.now()}`, purpose: 'coverage_contribution', metadata: { coverageId: id } });
      state = (await apiRequest('/api/v1/coverage')).data; paintMine();
      $('cov-msg').innerHTML = `<div class="alt ao mb18" role="status">${esc(t('cov_paid'))}</div>`;
    } catch (error) { fail($('cov-msg'), error); }
  }
  async function withdraw(id) {
    if (!window.confirm(t('cov_withdraw_confirm'))) return;
    try { await apiRequest(`/api/v1/coverage/applications/${encodeURIComponent(id)}/withdraw`, 'POST', {}); state = (await apiRequest('/api/v1/coverage')).data; paintMine(); }
    catch (error) { fail($('cov-msg'), error); }
  }

  // ───── Administrators ─────
  async function renderAdmin(pc) {
    $('tbt').textContent = t('cov_admin_title');
    pc.innerHTML = `<div class="page"><div class="ph"><h2>${esc(t('cov_admin_title'))}</h2><p>${esc(t('cov_admin_intro'))}</p></div><div id="cova-msg" aria-live="polite"></div><div id="cova-box"><div class="card"><p class="mu sm">…</p></div></div></div>`;
    if (!online()) { $('cova-box').innerHTML = `<div class="card"><p class="mu">${esc(t('cov_offline'))}</p></div>`; return; }
    try { adminState = (await apiRequest('/api/v1/admin/coverage')).data; paintAdmin(); } catch (error) { fail($('cova-box'), error); }
  }
  const detailText = a => {
    const d = a.details || {};
    return [d.targetGroup && t('cov_t_' + d.targetGroup), d.idType && `${t('cov_id_' + d.idType)}${d.idNumber ? ' ' + d.idNumber : ''}`,
      d.guarantorName && `${t('cov_guarantor_name')}: ${d.guarantorName} ${d.guarantorPhone || ''} ${d.guarantorIdNumber || ''}`, d.region, d.town, d.dueDate && `${t('cov_due')}: ${d.dueDate}`,
      a.reference && tf('cov_reference', { n: a.reference })].filter(Boolean).join(' · ');
  };
  function paintAdmin() {
    const box = $('cova-box'); if (!box || !adminState) return;
    const apps = adminState.applications;
    box.innerHTML = `<div class="card mb18"><h3 class="mb12">${esc(t('cov_apps'))}</h3>${apps.length ? `<div class="tw"><table><thead><tr><th>${esc(t('cov_patient'))}</th><th>${esc(t('cov_scheme'))}</th><th>${esc(t('cov_details'))}</th><th>${esc(t('cov_status'))}</th><th></th></tr></thead><tbody>
        ${apps.map(a => `<tr><td class="sm"><div class="bo">${esc(a.patient.name)}</div><div class="mu">${esc(a.patient.hfaNumber)}${a.patient.dateOfBirth ? ' · ' + esc(a.patient.dateOfBirth) : ''}</div></td>
          <td class="sm">${esc(a.schemeName)}<div class="mu">${esc(planName(a.planId, a.planName))} · ${esc(t('cov_k_' + a.kind))}</div></td><td class="sm">${esc(detailText(a))}</td><td>${statusBadge(a.status)}</td>
          <td style="white-space:nowrap">${a.status === 'requested' ? `<button type="button" class="btn bp bsm" data-novalidate onclick="HFACoverage.decide('${esc(a.id)}','accept')">${esc(t('cov_accept'))}</button> ` : ''}
          ${['requested', 'approved'].includes(a.status) ? `<button type="button" class="btn bs bsm" data-novalidate onclick="HFACoverage.decide('${esc(a.id)}','decline')">${esc(t('cov_decline'))}</button>` : ''}
          ${a.status === 'active' ? `<button type="button" class="btn bs bsm" data-novalidate onclick="HFACoverage.decide('${esc(a.id)}','end')">${esc(t('cov_end'))}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : `<p class="mu sm">${esc(t('cov_apps_none'))}</p>`}</div>
      <div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap" class="mb12"><h3>${esc(t('cov_partners'))}</h3>
        <button type="button" class="btn bp bsm" data-novalidate onclick="HFACoverage.editScheme('')">${esc(t('cov_add_partner'))}</button></div><div id="cova-edit-"></div>
        ${adminState.schemes.map(s => `<div style="padding:12px 0;border-bottom:1px solid var(--bd)"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <div style="flex:1;min-width:200px"><span class="bo">${esc(s.name)}</span> <span class="badge ${s.kind === 'government' ? 'bsu' : 'bwa'}">${esc(t(s.kind === 'government' ? 'cov_g' : 'cov_i'))}</span>${s.status === 'paused' ? ` <span class="badge bda">${esc(t('cov_paused'))}</span>` : ''}
          <div class="mu sm">${esc(s.licence)} · ${s.plans.map(plan => `${esc(planName(plan.id, plan.name))} (${esc(price(plan))})`).join(', ')}${s.collectByHfa ? ' · Mobile Money' : ''}</div></div>
          <button type="button" class="btn bs bsm" data-novalidate onclick="HFACoverage.editScheme('${esc(s.id)}')">${esc(t('cov_edit'))}</button>
          <button type="button" class="btn bs bsm" data-novalidate onclick="HFACoverage.exportScheme('${esc(s.id)}')">${esc(t('cov_export'))}</button></div><div id="cova-edit-${esc(s.id)}"></div></div>`).join('')}</div>`;
  }
  async function decide(id, decision) {
    const a = adminState?.applications.find(item => item.id === id); if (!a) return;
    const body = { decision };
    if (decision === 'accept') {
      const csuEnrol = a.schemeKind === 'government' && a.kind === 'enrol';
      const reference = window.prompt(t(csuEnrol ? 'cov_ask_receipt' : 'cov_ask_ref'), a.reference || '');
      if (reference === null || (csuEnrol && !reference.trim())) return;
      if (reference.trim()) body.reference = reference.trim();
    } else {
      const note = window.prompt(t('cov_ask_note'), ''); if (note === null) return;
      if (note.trim()) body.note = note.trim();
    }
    try { await apiRequest(`/api/v1/admin/coverage/applications/${encodeURIComponent(id)}/decision`, 'POST', body); adminState = (await apiRequest('/api/v1/admin/coverage')).data; paintAdmin(); }
    catch (error) { fail($('cova-msg'), error); }
  }
  function editScheme(id) {
    const s = adminState.schemes.find(item => item.id === id) || { name: '', licence: '', contactEmail: '', contactPhone: '', description: '', plans: [], collectByHfa: false, status: 'active' };
    const host = $('cova-edit-' + id); if (!host) return;
    document.querySelectorAll('[id^="cova-edit-"]').forEach(el => { el.innerHTML = ''; });
    const government = s.kind === 'government';
    const lines = s.plans.map(plan => [plan.name, plan.priceXaf, plan.period, plan.covers, plan.consultationCoverPercent ?? ''].join(' | ')).join('\n');
    host.innerHTML = `<form id="cova-form" class="mt12" novalidate>
      ${government ? `<div class="alt ai mb12">${esc(t('cov_csu_collect_note'))}</div>` : ''}
      ${input('sf-name', t('cov_f_name'), `required maxlength="120" value="${esc(s.name)}" ${government ? 'readonly' : ''}`)}
      ${input('sf-licence', t('cov_f_licence'), `required maxlength="80" value="${esc(s.licence)}" ${government ? 'readonly' : ''}`)}
      ${government ? '' : `${input('sf-email', t('cov_f_email'), `type="email" maxlength="120" value="${esc(s.contactEmail)}"`)}${input('sf-phone', t('cov_f_phone'), `inputmode="tel" maxlength="30" value="${esc(s.contactPhone)}"`)}`}
      ${field('sf-desc', t('cov_f_desc'), `<textarea class="fc" id="sf-desc" rows="3" maxlength="600" required>${esc(s.description)}</textarea>`)}
      ${field('sf-plans', t('cov_f_plans'), `<textarea class="fc" id="sf-plans" rows="4" required>${esc(lines)}</textarea>`)}
      <label class="sm" style="display:flex;gap:8px;margin:8px 0"><input type="checkbox" id="sf-collect" ${s.collectByHfa ? 'checked' : ''}> <span>${esc(t('cov_f_collect'))}</span></label>
      <label class="sm" style="display:flex;gap:8px;margin:8px 0"><input type="checkbox" id="sf-open" ${s.status !== 'paused' ? 'checked' : ''}> <span>${esc(t('cov_f_status'))}</span></label>
      <div id="sf-msg" aria-live="polite"></div>
      <div style="display:flex;gap:8px"><button type="button" class="btn bs" data-novalidate onclick="HFACoverage.closeForm()">${esc(t('cov_cancel'))}</button><button type="submit" class="btn bp">${esc(t('cov_save'))}</button></div></form>`;
    $('cova-form').addEventListener('submit', event => { event.preventDefault(); saveScheme(s); });
  }
  async function saveScheme(s) {
    const value = id => ($(id)?.value || '').trim();
    const plans = [];
    const lines = value('sf-plans').split('\n').map(line => line.trim()).filter(Boolean);
    for (const [index, line] of lines.entries()) {
      const [name, priceText, period, covers = '', percent = ''] = line.split('|').map(part => part.trim());
      const priceXaf = Number(String(priceText || '').replace(/[\s,.]/g, ''));
      if (!name || !Number.isInteger(priceXaf) || !['month', 'year', 'once'].includes(period)) { $('sf-msg').innerHTML = `<div class="alt ae" role="alert">${esc(tf('cov_bad_plan', { n: index + 1 }))}</div>`; return; }
      const existing = s.plans.find(plan => plan.name === name) || (s.kind === 'government' ? s.plans[index] : null);
      plans.push({ ...(existing ? { id: existing.id } : {}), name, priceXaf, period, covers, ...(percent !== '' && Number.isInteger(Number(percent)) ? { consultationCoverPercent: Number(percent) } : {}) });
    }
    const body = { name: value('sf-name'), licence: value('sf-licence'), description: value('sf-desc'), plans, collectByHfa: !!$('sf-collect').checked, status: $('sf-open').checked ? 'active' : 'paused',
      ...(s.kind === 'government' ? {} : { contactEmail: value('sf-email'), contactPhone: value('sf-phone') }) };
    try {
      if (s.id) await apiRequest(`/api/v1/admin/coverage/schemes/${encodeURIComponent(s.id)}`, 'PUT', body); else await apiRequest('/api/v1/admin/coverage/schemes', 'POST', body);
      adminState = (await apiRequest('/api/v1/admin/coverage')).data; paintAdmin();
      $('cova-msg').innerHTML = `<div class="alt ao mb18" role="status">${esc(t('cov_saved'))}</div>`;
    } catch (error) { fail($('sf-msg'), error); }
  }
  async function exportScheme(id) {
    try {
      const { scheme, rows } = (await apiRequest(`/api/v1/admin/coverage/schemes/${encodeURIComponent(id)}/export`)).data;
      const columns = ['application', 'status', 'kind', 'plan', 'reference', 'consentAt', 'hfaNumber', 'name', 'dateOfBirth', 'gender', 'phone', 'targetGroup', 'idType', 'idNumber',
        'guarantorName', 'guarantorPhone', 'guarantorIdNumber', 'region', 'town', 'dueDate'];
      // Cells that start with = + - @ are prefixed so a spreadsheet never runs them as formulas.
      const cell = value => { let text = String(value ?? ''); if (/^[=+\-@]/.test(text)) text = "'" + text; return `"${text.replace(/"/g, '""')}"`; };
      const csv = [columns.join(','), ...rows.map(row => columns.map(column => cell(row[column])).join(','))].join('\r\n');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
      link.download = `${scheme.name.replace(/[^\p{L}\p{N}]+/gu, '-')}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    } catch (error) { fail($('cova-msg'), error); }
  }
  const closeForm = () => document.querySelectorAll('[id^="cov-form-"],[id^="cova-edit-"]').forEach(el => { el.innerHTML = ''; });

  // ───── Menus and pages ─────
  const addNav = (role, item) => { const section = NAV[role]?.[0]; if (section && !section.items.some(entry => entry.id === item.id)) section.items.push(item); };
  addNav('patient', { id: 'my-coverage', l: () => t('cov_nav'), i: 'shield' });
  addNav('admin', { id: 'coverage-admin', l: () => t('cov_admin_nav'), i: 'shield' });
  const PAGES = { 'my-coverage': ['patient'], 'coverage-admin': ['admin'] };
  const handles = (page, role) => !!PAGES[page]?.includes(role);
  const renderPage = (page, pc) => (page === 'my-coverage' ? renderMine : renderAdmin)(pc);

  window.HFACoverage = { handles, renderPage, form, closeForm, pay, withdraw, decide, editScheme, exportScheme };
})();
