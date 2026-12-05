// Screens for the specimen register and public-health specimen requests (backend/specimens.js):
// - laboratory: register each specimen received for a lab order, keep its chain of custody, see its own test data;
// - administrators: laboratory test analysis, specimens for priority diseases, and official requests from the
//   Cameroonian public-health authority (5-day clock, de-identified description, hand-over, insufficient specimens);
// - patients: their own lab samples and whether one was shared with the Ministry of Public Health.
// Built for the US–Cameroon Specimen Sharing Agreement (TIAS 26-115) and Cameroon Law No. 2024/017.
(function () {
  const esc = window.hfaEscape, tf = window.hfaFormat;
  const online = () => typeof ApiState !== 'undefined' && ApiState.enabled && ApiState.authenticated && !ApiState.offline;
  const list = name => (Array.isArray(DB[name]) ? DB[name] : (DB[name] = []));
  const fr = () => LANG === 'fr';
  const when = value => value ? esc(String(value).slice(0, 16).replace('T', ' ')) : '—';
  const day = value => value ? esc(String(value).slice(0, 10)) : '—';
  const badge = (text, tone) => `<span class="badge ${tone}">${esc(text)}</span>`;
  const fail = (box, error) => { if (box) box.innerHTML = `<div class="alt ae">${esc(error.message)}</div>`; };
  const val = id => document.getElementById(id)?.value.trim() || '';

  Object.assign(T.en, {
    sp_nav: 'Specimen register', sp_title: 'Specimen register', sp_intro: 'Register every specimen you receive: type, collection time, condition, aliquots and where it is stored. Specimens for a priority disease are held for public health and must be reported to the surveillance system within 24 hours.',
    sp_waiting: 'Orders waiting for a specimen record', sp_none_waiting: 'Every received sample has a specimen record.', sp_register: 'Register specimen', sp_registered: 'Specimen registered',
    sp_type: 'Specimen type', sp_collected: 'Collected at', sp_condition: 'Condition on arrival', sp_acceptable: 'Acceptable', sp_rejected: 'Rejected', sp_rejection: 'Why was it rejected?',
    sp_aliquots: 'Aliquots kept', sp_storage: 'Storage', sp_location: 'Location (fridge, rack, box)', sp_pathogen: 'Priority disease (suspected or confirmed)', sp_none: 'None',
    sp_pathogen_hint: 'Choose one only when the patient is suspected or confirmed to have it. The specimen is then held and administrators are told.',
    sp_list: 'Specimens', sp_no_specimens: 'No specimens registered yet.', sp_result: 'Record result', sp_use: 'Use aliquots', sp_move: 'Move', sp_idsr: 'Reported to surveillance',
    sp_destroy: 'Destroy', sp_history: 'History', sp_outcome: 'Result', sp_count: 'How many?', sp_purpose: 'What for?', sp_reference: 'Reference (who you told, when)', sp_reason: 'Reason',
    sp_hold: 'Held for public health', sp_blocked: 'Not to be shared with anyone else', sp_idsr_due: 'Report to surveillance — overdue', sp_idsr_done: 'Reported {date}',
    sp_s_stored: 'Stored', sp_s_not_stored: 'Not stored', sp_s_used_up: 'Used up', sp_s_transferred: 'Handed to the Ministry', sp_s_destroyed: 'Destroyed',
    sp_o_pending: 'Pending', sp_o_positive: 'Positive', sp_o_negative: 'Negative', sp_o_inconclusive: 'Inconclusive',
    sp_analysis: 'Test data', sp_t_specimens: 'Specimens', sp_t_rejected: 'Rejected', sp_t_positive: 'Positive', sp_t_pending: 'Awaiting result', sp_t_priority: 'Priority diseases', sp_t_overdue: 'Reports overdue',
    sp_tat: 'Median time — collection to arrival: {a} h · arrival to result: {b} h · order to arrival: {c} h', sp_by_test: 'By test', sp_by_region: 'By region', sp_by_week: 'By week',
    sp_col_name: 'Name', sp_col_code: 'Specimen', sp_col_place: 'Region · age · sex', sp_col_n: 'Specimens', sp_col_rej: 'Rejected', sp_col_pos: 'Positive', sp_col_neg: 'Negative', sp_col_rate: 'Positivity',
    sp_from: 'From', sp_to: 'To', sp_apply: 'Apply', sp_export: 'Download weekly CSV for the Ministry', sp_export_hint: 'Counts below 3 are hidden so no patient can be recognised.',
    sp_admin_nav: 'Specimens & public health', sp_admin_intro: 'Laboratory test data across HFA, specimens for priority diseases, and official requests from Cameroon’s public-health authorities. Patients are never named here.',
    sp_agreement: 'Under the Specimen Sharing Agreement between the United States and Cameroon (in force 15 January 2026), the Government of Cameroon starts sharing specimens for diseases with epidemic or pandemic potential within 5 days of a request. HFA answers only the Ministry of Public Health, the national reference laboratory or a regional delegation — never a foreign body directly — and sends only a de-identified description, as Law No. 2024/017 requires.',
    sp_ph_title: 'Specimens for priority diseases', sp_no_ph: 'No specimens for priority diseases.', sp_release: 'Release hold', sp_release_reason: 'Why can the hold be released?',
    sp_req_title: 'Official requests', sp_req_new: 'Record a request', sp_no_req: 'No requests recorded.', sp_req_ref: 'Request reference', sp_req_auth: 'From', sp_req_contact: 'Contact at the authority',
    sp_req_pathogen: 'Disease', sp_req_desc: 'What was requested', sp_req_received: 'Received at', sp_req_note: 'Note', sp_req_save: 'Save request', sp_req_saved: 'Request recorded',
    sp_due: 'Start sharing by {date}', sp_overdue: 'Overdue', sp_req_choose: 'Specimens for this request', sp_req_save_choice: 'Save choice', sp_manifest: 'Download description (de-identified)',
    sp_handover: 'Record hand-over', sp_handover_to: 'Handed to (body and person)', sp_handover_ref: 'Delivery reference', sp_insufficient: 'Specimens insufficient',
    sp_joint: 'Joint assessment with the Ministry (why the specimens are insufficient)', sp_close: 'Close request', sp_close_note: 'Closing note', sp_followup: 'New specimen available: tell the Ministry and share by {date}',
    sp_r_open: 'Open', sp_r_fulfilled: 'Handed over', sp_r_insufficient: 'Insufficient', sp_r_closed: 'Closed',
    sp_a_minsante: 'Ministry of Public Health (MINSANTE)', sp_a_national_reference_lab: 'National reference laboratory', sp_a_regional_delegation: 'Regional delegation of public health',
    sp_my_nav: 'My lab samples', sp_my_intro: 'The samples HFA laboratories took for your tests. If a sample is linked to a disease that can cause an epidemic, the law lets the Ministry of Public Health ask for it to protect everyone. HFA then sends it without your name, number or address, and you see it here and in “Who opened my record”.',
    sp_my_none: 'You have no lab samples on record.', sp_my_shared: 'Shared with {who} on {date} (without your name)', sp_my_hold: 'Kept for public health',
    pc_act_SPECIMEN_SHARED_PUBLIC_HEALTH: 'Sent one of your lab samples to the Ministry of Public Health, without your name',
    sp_needs_server: 'This page needs the HFA server.'
  });
  Object.assign(T.fr, {
    sp_nav: 'Registre des échantillons', sp_title: 'Registre des échantillons', sp_intro: 'Enregistrez chaque échantillon reçu : type, heure du prélèvement, état, aliquotes et lieu de conservation. Les échantillons liés à une maladie prioritaire sont conservés pour la santé publique et doivent être notifiés à la surveillance dans les 24 heures.',
    sp_waiting: 'Demandes en attente d’enregistrement', sp_none_waiting: 'Chaque prélèvement reçu est enregistré.', sp_register: 'Enregistrer l’échantillon', sp_registered: 'Échantillon enregistré',
    sp_type: 'Type d’échantillon', sp_collected: 'Prélevé le', sp_condition: 'État à l’arrivée', sp_acceptable: 'Conforme', sp_rejected: 'Non conforme', sp_rejection: 'Pourquoi est-il non conforme ?',
    sp_aliquots: 'Aliquotes conservées', sp_storage: 'Conservation', sp_location: 'Emplacement (réfrigérateur, portoir, boîte)', sp_pathogen: 'Maladie prioritaire (suspectée ou confirmée)', sp_none: 'Aucune',
    sp_pathogen_hint: 'À choisir seulement si le patient est suspect ou confirmé. L’échantillon est alors conservé et les administrateurs sont prévenus.',
    sp_list: 'Échantillons', sp_no_specimens: 'Aucun échantillon enregistré.', sp_result: 'Saisir le résultat', sp_use: 'Utiliser des aliquotes', sp_move: 'Déplacer', sp_idsr: 'Notifié à la surveillance',
    sp_destroy: 'Détruire', sp_history: 'Historique', sp_outcome: 'Résultat', sp_count: 'Combien ?', sp_purpose: 'Pour quoi ?', sp_reference: 'Référence (qui, quand)', sp_reason: 'Motif',
    sp_hold: 'Conservé pour la santé publique', sp_blocked: 'Ne doit être partagé avec personne d’autre', sp_idsr_due: 'Notification à la surveillance — en retard', sp_idsr_done: 'Notifié le {date}',
    sp_s_stored: 'Conservé', sp_s_not_stored: 'Non conservé', sp_s_used_up: 'Épuisé', sp_s_transferred: 'Remis au Ministère', sp_s_destroyed: 'Détruit',
    sp_o_pending: 'En attente', sp_o_positive: 'Positif', sp_o_negative: 'Négatif', sp_o_inconclusive: 'Non concluant',
    sp_analysis: 'Données des analyses', sp_t_specimens: 'Échantillons', sp_t_rejected: 'Non conformes', sp_t_positive: 'Positifs', sp_t_pending: 'Résultat attendu', sp_t_priority: 'Maladies prioritaires', sp_t_overdue: 'Notifications en retard',
    sp_tat: 'Délai médian — prélèvement à l’arrivée : {a} h · arrivée au résultat : {b} h · demande à l’arrivée : {c} h', sp_by_test: 'Par analyse', sp_by_region: 'Par région', sp_by_week: 'Par semaine',
    sp_col_name: 'Nom', sp_col_code: 'Échantillon', sp_col_place: 'Région · âge · sexe', sp_col_n: 'Échantillons', sp_col_rej: 'Non conformes', sp_col_pos: 'Positifs', sp_col_neg: 'Négatifs', sp_col_rate: 'Positivité',
    sp_from: 'Du', sp_to: 'Au', sp_apply: 'Appliquer', sp_export: 'Télécharger le CSV hebdomadaire pour le Ministère', sp_export_hint: 'Les effectifs inférieurs à 3 sont masqués pour qu’aucun patient ne soit reconnaissable.',
    sp_admin_nav: 'Échantillons & santé publique', sp_admin_intro: 'Données des analyses de laboratoire de HFA, échantillons liés aux maladies prioritaires et demandes officielles des autorités de santé publique du Cameroun. Les patients ne sont jamais nommés ici.',
    sp_agreement: 'Selon l’Accord de partage d’échantillons entre les États-Unis et le Cameroun (en vigueur depuis le 15 janvier 2026), le Gouvernement du Cameroun commence à partager les échantillons des maladies à potentiel épidémique ou pandémique dans les 5 jours suivant une demande. HFA ne répond qu’au Ministère de la Santé publique, au laboratoire national de référence ou à une délégation régionale — jamais directement à un organisme étranger — et n’envoie qu’une description dépersonnalisée, comme l’exige la loi n° 2024/017.',
    sp_ph_title: 'Échantillons des maladies prioritaires', sp_no_ph: 'Aucun échantillon lié à une maladie prioritaire.', sp_release: 'Lever la conservation', sp_release_reason: 'Pourquoi la conservation peut-elle être levée ?',
    sp_req_title: 'Demandes officielles', sp_req_new: 'Enregistrer une demande', sp_no_req: 'Aucune demande enregistrée.', sp_req_ref: 'Référence de la demande', sp_req_auth: 'De', sp_req_contact: 'Contact auprès de l’autorité',
    sp_req_pathogen: 'Maladie', sp_req_desc: 'Ce qui est demandé', sp_req_received: 'Reçue le', sp_req_note: 'Note', sp_req_save: 'Enregistrer la demande', sp_req_saved: 'Demande enregistrée',
    sp_due: 'Commencer le partage avant le {date}', sp_overdue: 'En retard', sp_req_choose: 'Échantillons pour cette demande', sp_req_save_choice: 'Enregistrer le choix', sp_manifest: 'Télécharger la description (dépersonnalisée)',
    sp_handover: 'Enregistrer la remise', sp_handover_to: 'Remis à (organisme et personne)', sp_handover_ref: 'Référence de remise', sp_insufficient: 'Échantillons insuffisants',
    sp_joint: 'Évaluation conjointe avec le Ministère (pourquoi les échantillons sont insuffisants)', sp_close: 'Clore la demande', sp_close_note: 'Note de clôture', sp_followup: 'Nouvel échantillon disponible : informez le Ministère et partagez avant le {date}',
    sp_r_open: 'Ouverte', sp_r_fulfilled: 'Remise', sp_r_insufficient: 'Insuffisant', sp_r_closed: 'Close',
    sp_a_minsante: 'Ministère de la Santé publique (MINSANTE)', sp_a_national_reference_lab: 'Laboratoire national de référence', sp_a_regional_delegation: 'Délégation régionale de la santé publique',
    sp_my_nav: 'Mes échantillons', sp_my_intro: 'Les échantillons prélevés par les laboratoires HFA pour vos analyses. Si un échantillon est lié à une maladie pouvant causer une épidémie, la loi permet au Ministère de la Santé publique de le demander pour protéger tout le monde. HFA l’envoie alors sans votre nom, numéro ni adresse, et vous le voyez ici et dans « Qui a consulté mon dossier ».',
    sp_my_none: 'Aucun échantillon enregistré pour vous.', sp_my_shared: 'Partagé avec {who} le {date} (sans votre nom)', sp_my_hold: 'Conservé pour la santé publique',
    pc_act_SPECIMEN_SHARED_PUBLIC_HEALTH: 'A envoyé un de vos échantillons au Ministère de la Santé publique, sans votre nom',
    sp_needs_server: 'Cette page nécessite le serveur HFA.'
  });

  const LABELS = {
    specimenType: { whole_blood: ['Whole blood', 'Sang total'], serum: ['Serum', 'Sérum'], plasma: ['Plasma', 'Plasma'], dried_blood_spot: ['Dried blood spot', 'Goutte de sang séché'], nasopharyngeal_swab: ['Nasopharyngeal swab', 'Écouvillon nasopharyngé'], oropharyngeal_swab: ['Throat swab', 'Écouvillon oropharyngé'], sputum: ['Sputum', 'Crachat'], stool: ['Stool', 'Selles'], rectal_swab: ['Rectal swab', 'Écouvillon rectal'], urine: ['Urine', 'Urine'], csf: ['Cerebrospinal fluid', 'Liquide céphalorachidien'], skin_lesion: ['Skin lesion swab', 'Prélèvement de lésion cutanée'], tissue: ['Tissue', 'Tissu'], other: ['Other', 'Autre'] },
    storage: { room_temperature: ['Room temperature', 'Température ambiante'], fridge_2_8: ['Fridge 2–8 °C', 'Réfrigérateur 2–8 °C'], freezer_minus_20: ['Freezer −20 °C', 'Congélateur −20 °C'], freezer_minus_80: ['Freezer −80 °C', 'Congélateur −80 °C'], not_stored: ['Not kept', 'Non conservé'] },
    pathogen: { cholera: ['Cholera', 'Choléra'], meningitis: ['Meningitis', 'Méningite'], measles: ['Measles', 'Rougeole'], mpox: ['Mpox', 'Mpox'], yellow_fever: ['Yellow fever', 'Fièvre jaune'], viral_haemorrhagic_fever: ['Viral haemorrhagic fever (Ebola, Marburg, Lassa…)', 'Fièvre hémorragique virale (Ebola, Marburg, Lassa…)'], novel_influenza: ['New influenza (avian or pandemic)', 'Nouvelle grippe (aviaire ou pandémique)'], novel_coronavirus: ['New coronavirus (COVID-19, SARS, MERS)', 'Nouveau coronavirus (COVID-19, SRAS, MERS)'], polio_afp: ['Polio / acute flaccid paralysis', 'Polio / paralysie flasque aiguë'], plague: ['Plague', 'Peste'], anthrax: ['Anthrax', 'Charbon'], diphtheria: ['Diphtheria', 'Diphtérie'], unexplained_cluster: ['Unexplained cluster or new disease', 'Groupe de cas inexpliqués ou maladie nouvelle'] }
  };
  const label = (kind, key) => (LABELS[kind][key] || [key, key])[fr() ? 1 : 0];
  const options = (kind, selected) => Object.keys(LABELS[kind]).map(key => `<option value="${key}" ${key === selected ? 'selected' : ''}>${esc(label(kind, key))}</option>`).join('');
  const statusTone = status => ({ stored: 'bin', not_stored: 'bse', used_up: 'bse', transferred: 'bwa', destroyed: 'bda' }[status] || 'bse');
  const outcomeTone = outcome => ({ positive: 'bda', negative: 'bsu', inconclusive: 'bwa' }[outcome] || 'bse');
  const regionName = code => {
    const region = typeof HFACountryData !== 'undefined' ? (HFACountryData.get('CM')?.location.regions || []).find(item => item.code === code) : null;
    return region ? region.name[LANG] || region.name.en : code === 'unknown' ? '—' : code;
  };
  const needsServer = pc => { pc.innerHTML = `<div class="page"><div class="card"><p class="mu sm">${esc(t('sp_needs_server'))}</p></div></div>`; };

  // ───── Shared: test-data summary ─────
  const tiles = totals => `<div class="stats">${[['sp_t_specimens', totals.specimens, 'cb'], ['sp_t_rejected', totals.rejected, 'cb'], ['sp_t_positive', totals.positive, 'cr'], ['sp_t_pending', totals.pending, 'cg'], ['sp_t_priority', totals.priority, 'cr'], ['sp_t_overdue', totals.idsrOverdue, totals.idsrOverdue ? 'cr' : 'cg']]
    .map(([key, value, tone]) => `<div class="sc ${tone}"><div class="sv">${esc(String(value))}</div><div class="sl">${esc(t(key))}</div></div>`).join('')}</div>`;
  const table = (rows, name = value => value) => rows.length ? `<div class="tw"><table><thead><tr><th>${esc(t('sp_col_name'))}</th><th>${esc(t('sp_col_n'))}</th><th>${esc(t('sp_col_rej'))}</th><th>${esc(t('sp_col_pos'))}</th><th>${esc(t('sp_col_neg'))}</th><th>${esc(t('sp_col_rate'))}</th></tr></thead><tbody>
    ${rows.map(row => `<tr><td>${esc(name(row.name))}</td><td>${row.specimens}</td><td>${row.rejected}</td><td>${row.positive}</td><td>${row.negative}</td><td>${row.positivity === null ? '—' : esc(row.positivity + ' %')}</td></tr>`).join('')}</tbody></table></div>` : `<p class="mu sm">—</p>`;
  const hours = value => value === null || value === undefined ? '—' : String(value);
  const analysisHTML = data => `${tiles(data.totals)}<p class="sm mu">${esc(tf('sp_tat', { a: hours(data.turnaround.collectionToReceiptHours), b: hours(data.turnaround.receiptToResultHours), c: hours(data.turnaround.orderToReceiptHours) }))}</p>
    <div class="card mb18"><div class="ch"><div class="ct">${esc(t('sp_by_test'))}</div></div>${table(data.byTest)}</div>
    <div class="card mb18"><div class="ch"><div class="ct">${esc(t('sp_by_region'))}</div></div>${table(data.byRegion, regionName)}</div>
    <div class="card mb18"><div class="ch"><div class="ct">${esc(t('sp_by_week'))}</div></div>${table(data.byWeek)}</div>`;
  const rangeForm = (prefix, onApply) => `<div class="fr" style="align-items:flex-end;gap:8px;flex-wrap:wrap"><div class="fg"><label class="fl" for="${prefix}-from">${esc(t('sp_from'))}</label><input class="fc" type="date" id="${prefix}-from"></div>
    <div class="fg"><label class="fl" for="${prefix}-to">${esc(t('sp_to'))}</label><input class="fc" type="date" id="${prefix}-to"></div><div class="fg"><button class="btn bs bsm" onclick="${onApply}">${esc(t('sp_apply'))}</button></div></div>`;
  const rangeQuery = prefix => { const params = new URLSearchParams(); if (val(`${prefix}-from`)) params.set('from', val(`${prefix}-from`)); if (val(`${prefix}-to`)) params.set('to', val(`${prefix}-to`)); const q = params.toString(); return q ? `?${q}` : ''; };

  // ───── Laboratory ─────
  let labState = { specimens: [] };
  async function renderLab(pc) {
    $('tbt').textContent = t('sp_title');
    if (!online()) return needsServer(pc);
    pc.innerHTML = `<div class="page"><div class="ph"><h2>${esc(t('sp_title'))}</h2><p>${esc(t('sp_intro'))}</p></div><div id="sp-lab"><div class="card"><p class="mu sm">…</p></div></div></div>`;
    const box = $('sp-lab');
    try {
      const [register, analysis] = await Promise.all([apiRequest('/api/v1/specimens'), apiRequest('/api/v1/specimens/analysis')]);
      if (!box.isConnected) return;
      labState = register.data;
      const recorded = new Set(labState.specimens.map(item => item.orderId));
      const waiting = list('labOrders').filter(order => order.labTechId === CU.id && ['sample_received', 'completed'].includes(order.status) && !recorded.has(order.id));
      box.innerHTML = `<div class="card mb18"><div class="ch"><div class="ct">${esc(t('sp_waiting'))}</div></div>
          ${waiting.length ? waiting.map(order => `<div class="ct-row"><div><strong>${esc(order.testType)}</strong> — ${esc(order.patientName || '')} <code class="code-chip">${esc(order.patientHfaId || '')}</code><div class="mu sm">${when(order.sample_receivedAt || order.orderedAt)}</div></div>
            <div class="ct-actions"><button class="btn bp bsm" onclick="HFASpecimens.registerForm('${esc(order.id)}')">${esc(t('sp_register'))}</button></div></div>`).join('') : `<p class="mu sm">${esc(t('sp_none_waiting'))}</p>`}</div>
        <div class="card mb18"><div class="ch"><div class="ct">${esc(t('sp_list'))}</div></div>${labState.specimens.length ? labState.specimens.map(specimenRow).join('') : `<p class="mu sm">${esc(t('sp_no_specimens'))}</p>`}</div>
        <h3 class="mt8">${esc(t('sp_analysis'))}</h3>${analysisHTML(analysis.data)}`;
    } catch (error) { fail(box, error); }
  }
  function specimenRow(item) {
    const closed = ['destroyed', 'transferred'].includes(item.status);
    const flags = [item.publicHealthHold ? badge(t('sp_hold'), 'bwa') : '', item.externalBlock ? badge(t('sp_blocked'), 'bda') : '',
      item.priorityPathogen ? (item.idsrNotifiedAt ? badge(tf('sp_idsr_done', { date: String(item.idsrNotifiedAt).slice(0, 10) }), 'bsu') : item.idsrOverdue ? badge(t('sp_idsr_due'), 'bda') : '') : ''].join(' ');
    return `<div class="ct-row"><div><strong><code class="code-chip">${esc(item.code)}</code> ${esc(item.testType)}</strong> — ${esc(item.patientName)}
        <div class="mu sm">${esc(label('specimenType', item.specimenType))} · ${esc(t('sp_collected'))} ${when(item.collectedAt)} · ${esc(label('storage', item.storage))}${item.storageLocation ? ' (' + esc(item.storageLocation) + ')' : ''} · ${esc(t('sp_aliquots'))}: ${item.aliquots}
        ${item.priorityPathogen ? ' · <strong>' + esc(label('pathogen', item.priorityPathogen)) + '</strong>' : ''}${item.condition === 'rejected' ? ' · ' + esc(t('sp_rejected')) + ': ' + esc(item.rejectionReason || '') : ''}</div><div class="mt8">${flags}</div><div id="sp-msg-${esc(item.id)}"></div></div>
      <div class="ct-actions">${badge(t('sp_o_' + item.outcome), outcomeTone(item.outcome))} ${badge(t('sp_s_' + item.status), statusTone(item.status))}
        ${closed ? '' : `<button class="btn bs bsm" onclick="HFASpecimens.eventForm('${esc(item.id)}','result')">${esc(t('sp_result'))}</button>
        ${item.aliquots > 0 ? `<button class="btn bs bsm" onclick="HFASpecimens.eventForm('${esc(item.id)}','aliquot_used')">${esc(t('sp_use'))}</button>` : ''}
        <button class="btn bs bsm" onclick="HFASpecimens.eventForm('${esc(item.id)}','storage_moved')">${esc(t('sp_move'))}</button>
        ${item.priorityPathogen && !item.idsrNotifiedAt ? `<button class="btn bp bsm" onclick="HFASpecimens.eventForm('${esc(item.id)}','idsr_notified')">${esc(t('sp_idsr'))}</button>` : ''}
        ${item.publicHealthHold ? '' : `<button class="btn bd2 bsm" onclick="HFASpecimens.eventForm('${esc(item.id)}','destroyed')">${esc(t('sp_destroy'))}</button>`}`}
        <button class="btn bs bsm" onclick="HFASpecimens.history('${esc(item.id)}')">${esc(t('sp_history'))}</button></div></div>`;
  }
  function modal(title, body, action) {
    openMo(`<div class="mh"><div class="mt2">🧪 ${esc(title)}</div><button class="mc" onclick="closeMo()" aria-label="${esc(t('close'))}">${IC.x}</button></div>${body}<div id="sp-form-msg"></div>
      <div class="mf"><button class="btn bs" onclick="closeMo()">${esc(t('cancel'))}</button><button class="btn bp" id="sp-form-go">${esc(t('save'))}</button></div>`);
    document.getElementById('sp-form-go').onclick = action;
  }
  const field = (id, name, control) => `<div class="fg"><label class="fl" for="${id}">${esc(t(name))}</label>${control}</div>`;
  const localNow = () => { const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000); return d.toISOString().slice(0, 16); };
  async function submit(path, body, done) {
    const button = document.getElementById('sp-form-go'); if (button) button.disabled = true;
    try { await apiRequest(path, 'POST', body); closeMo(); if (done) toast(done); navigate(CP); }
    catch (error) { if (button) button.disabled = false; fail(document.getElementById('sp-form-msg'), error); }
  }
  const toast = text => { const box = document.createElement('div'); box.className = 'alt ao ct-toast'; box.setAttribute('role', 'status'); box.textContent = text; document.body.appendChild(box); setTimeout(() => box.remove(), 3500); };

  function registerForm(orderId) {
    const order = list('labOrders').find(item => item.id === orderId); if (!order) return;
    modal(`${t('sp_register')} — ${order.testType}`, `${field('sp-type', 'sp_type', `<select class="fc" id="sp-type">${options('specimenType', 'whole_blood')}</select>`)}
      ${field('sp-collected', 'sp_collected', `<input class="fc" type="datetime-local" id="sp-collected" value="${localNow()}" max="${localNow()}">`)}
      <div class="fr">${field('sp-condition', 'sp_condition', `<select class="fc" id="sp-condition" onchange="document.getElementById('sp-rej-box').hidden=this.value!=='rejected'"><option value="acceptable">${esc(t('sp_acceptable'))}</option><option value="rejected">${esc(t('sp_rejected'))}</option></select>`)}
      ${field('sp-aliquots', 'sp_aliquots', '<input class="fc" type="number" id="sp-aliquots" min="0" max="50" value="1">')}</div>
      <div id="sp-rej-box" hidden>${field('sp-rejection', 'sp_rejection', '<input class="fc" id="sp-rejection" maxlength="300">')}</div>
      <div class="fr">${field('sp-storage', 'sp_storage', `<select class="fc" id="sp-storage">${options('storage', 'fridge_2_8')}</select>`)}${field('sp-location', 'sp_location', '<input class="fc" id="sp-location" maxlength="120">')}</div>
      ${field('sp-pathogen', 'sp_pathogen', `<select class="fc" id="sp-pathogen"><option value="">${esc(t('sp_none'))}</option>${options('pathogen')}</select>`)}<p class="mu sm">${esc(t('sp_pathogen_hint'))}</p>`,
    () => submit('/api/v1/specimens', {
      orderId, specimenType: val('sp-type'), collectedAt: new Date(val('sp-collected')).toISOString(), condition: val('sp-condition'),
      ...(val('sp-condition') === 'rejected' ? { rejectionReason: val('sp-rejection') } : {}), aliquots: Number(val('sp-aliquots') || 0), storage: val('sp-storage'),
      ...(val('sp-location') ? { storageLocation: val('sp-location') } : {}), priorityPathogen: val('sp-pathogen') || null
    }, t('sp_registered')));
  }
  function eventForm(id, kind) {
    const item = labState.specimens.find(entry => entry.id === id); if (!item) return;
    const forms = {
      result: [field('sp-outcome', 'sp_outcome', `<select class="fc" id="sp-outcome">${['positive', 'negative', 'inconclusive'].map(o => `<option value="${o}">${esc(t('sp_o_' + o))}</option>`).join('')}</select>`) + field('sp-pathogen', 'sp_pathogen', `<select class="fc" id="sp-pathogen"><option value="">${esc(t('sp_none'))}</option>${options('pathogen', item.priorityPathogen)}</select>`),
        () => ({ kind, outcome: val('sp-outcome'), priorityPathogen: val('sp-pathogen') || null }), 'sp_result'],
      aliquot_used: [field('sp-count', 'sp_count', `<input class="fc" type="number" id="sp-count" min="1" max="${item.aliquots}" value="1">`) + field('sp-purpose', 'sp_purpose', '<input class="fc" id="sp-purpose" maxlength="200">'),
        () => ({ kind, count: Number(val('sp-count')), purpose: val('sp-purpose') }), 'sp_use'],
      storage_moved: [field('sp-storage', 'sp_storage', `<select class="fc" id="sp-storage">${options('storage', item.storage)}</select>`) + field('sp-location', 'sp_location', `<input class="fc" id="sp-location" maxlength="120" value="${esc(item.storageLocation || '')}">`),
        () => ({ kind, storage: val('sp-storage'), ...(val('sp-location') ? { storageLocation: val('sp-location') } : {}) }), 'sp_move'],
      idsr_notified: [field('sp-ref', 'sp_reference', '<input class="fc" id="sp-ref" maxlength="120">'), () => ({ kind, reference: val('sp-ref') }), 'sp_idsr'],
      destroyed: [field('sp-reason', 'sp_reason', '<input class="fc" id="sp-reason" maxlength="300">'), () => ({ kind, reason: val('sp-reason') }), 'sp_destroy']
    };
    const [body, read, title] = forms[kind];
    modal(`${t(title)} — ${item.code}`, body, () => submit(`/api/v1/specimens/${encodeURIComponent(id)}/events`, read()));
  }
  async function history(id) {
    try {
      const { code, events } = (await apiRequest(`/api/v1/specimens/${encodeURIComponent(id)}/history`)).data;
      openMo(`<div class="mh"><div class="mt2">🧪 ${esc(t('sp_history'))} — ${esc(code)}</div><button class="mc" onclick="closeMo()" aria-label="${esc(t('close'))}">${IC.x}</button></div>
        <ul class="sm">${events.map(entry => `<li>${when(entry.at)} · <strong>${esc(entry.kind.replace(/_/g, ' '))}</strong> · ${esc(entry.actor || '')}${entry.details.to ? ' → ' + esc(entry.details.to) : ''}${entry.details.reason || entry.details.purpose || entry.details.reference ? ' · ' + esc(entry.details.reason || entry.details.purpose || entry.details.reference) : ''}</li>`).join('')}</ul>
        <div class="mf"><button class="btn bs" onclick="closeMo()">${esc(t('close'))}</button></div>`);
    } catch (error) { toast(error.message); }
  }

  // ───── Administrators ─────
  let adminState = { specimens: [], requests: [] };
  async function renderAdmin(pc) {
    $('tbt').textContent = t('sp_admin_nav');
    if (!online()) return needsServer(pc);
    pc.innerHTML = `<div class="page"><div class="ph"><h2>${esc(t('sp_admin_nav'))}</h2><p>${esc(t('sp_admin_intro'))}</p></div><div class="alt ai mb18 sm">${esc(t('sp_agreement'))}</div>
      <div id="sp-requests"><div class="card"><p class="mu sm">…</p></div></div><div id="sp-ph"></div>
      <h3 class="mt8">${esc(t('sp_analysis'))}</h3><div class="card mb18">${rangeForm('sp-range', 'HFASpecimens.paintAnalysis()')}<p class="sm"><a href="#" onclick="HFASpecimens.download();return false">⬇ ${esc(t('sp_export'))}</a> <span class="mu">${esc(t('sp_export_hint'))}</span></p></div><div id="sp-analysis"></div></div>`;
    paintAnalysis();
    try {
      adminState = (await apiRequest('/api/v1/admin/specimens/public-health')).data;
      paintRequests(); paintHeld();
    } catch (error) { fail($('sp-requests'), error); }
  }
  async function paintAnalysis() {
    const box = $('sp-analysis'); if (!box) return;
    try { const data = (await apiRequest('/api/v1/admin/specimens/analysis' + rangeQuery('sp-range'))).data; if (box.isConnected) box.innerHTML = analysisHTML(data); } catch (error) { fail(box, error); }
  }
  async function download() {
    try {
      const response = await fetch('/api/v1/admin/specimens/export.csv' + rangeQuery('sp-range'), { credentials: 'same-origin', headers: { 'X-HFA-Request': '1' } });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || response.statusText);
      saveBlob(await response.blob(), 'hfa-laboratory-weekly.csv');
    } catch (error) { toast(error.message); }
  }
  const saveBlob = (blob, name) => { const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
  function paintHeld() {
    const box = $('sp-ph'); if (!box) return;
    box.innerHTML = `<div class="card mb18"><div class="ch"><div class="ct">${esc(t('sp_ph_title'))}</div></div>${adminState.specimens.length ? `<div class="tw"><table><thead><tr><th>${esc(t('sp_col_code'))}</th><th>${esc(t('sp_req_pathogen'))}</th><th>${esc(t('sp_type'))}</th><th>${esc(t('sp_outcome'))}</th><th>${esc(t('sp_col_place'))}</th><th>${esc(t('sp_collected'))}</th><th></th></tr></thead><tbody>
      ${adminState.specimens.map(item => `<tr><td><code class="code-chip">${esc(item.specimenCode)}</code><br><span class="mu sm">${esc(item.laboratory)}</span></td><td>${esc(item.priorityPathogen ? label('pathogen', item.priorityPathogen) : '—')}</td><td>${esc(label('specimenType', item.specimenType))}</td>
        <td>${badge(t('sp_o_' + item.result), outcomeTone(item.result))}</td><td>${esc(regionName(item.region))} · ${esc(item.ageBand)} · ${esc({ male: 'M', female: 'F' }[item.sex] || '—')}</td><td>${day(item.collectedDate)}</td>
        <td>${badge(t('sp_s_' + item.status), statusTone(item.status))} ${item.idsrOverdue ? badge(t('sp_idsr_due'), 'bda') : item.idsrNotifiedAt ? badge(tf('sp_idsr_done', { date: String(item.idsrNotifiedAt).slice(0, 10) }), 'bsu') : ''} ${item.externalBlock ? badge(t('sp_blocked'), 'bda') : ''}
        ${item.publicHealthHold && !item.externalBlock && !['transferred', 'destroyed'].includes(item.status) ? `<button class="btn bs bsm" onclick="HFASpecimens.releaseForm('${esc(item.id)}')">${esc(t('sp_release'))}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : `<p class="mu sm">${esc(t('sp_no_ph'))}</p>`}</div>`;
  }
  function paintRequests() {
    const box = $('sp-requests'); if (!box) return;
    const available = adminState.specimens.filter(item => !['destroyed', 'transferred'].includes(item.status));
    const card = request => {
      const open = ['open', 'insufficient'].includes(request.status);
      return `<div class="card mb18 tq-case ${request.overdue || request.followUpOverdue ? 'tq-emergency' : open ? 'tq-urgent' : 'tq-self_care'}">
        <div class="ch" style="flex-wrap:wrap;gap:8px"><div class="ct">${esc(request.reference)} · ${esc(label('pathogen', request.pathogen))}</div>
          <span>${badge(t('sp_r_' + request.status), request.status === 'fulfilled' ? 'bsu' : request.status === 'closed' ? 'bse' : 'bwa')} ${request.overdue ? badge(t('sp_overdue'), 'bda') : ''}</span></div>
        <p class="sm">${esc(t('sp_a_' + request.authority))}${request.authorityContact ? ' · ' + esc(request.authorityContact) : ''} · ${esc(t('sp_req_received'))} ${when(request.receivedAt)}<br>${esc(request.description)}</p>
        ${request.status === 'open' ? `<p class="sm"><strong>${esc(tf('sp_due', { date: String(request.dueAt).slice(0, 16).replace('T', ' ') }))}</strong></p>` : ''}
        ${request.followUpDueAt && request.status === 'insufficient' ? `<div class="alt ae sm">${esc(tf('sp_followup', { date: String(request.followUpDueAt).slice(0, 16).replace('T', ' ') }))}</div>` : ''}
        ${request.jointAssessment ? `<p class="sm mu">${esc(t('sp_joint'))}: ${esc(request.jointAssessment)}</p>` : ''}
        ${request.handedOverAt ? `<p class="sm">✅ ${esc(request.handedOverTo)} · ${esc(request.handoverReference || '')} · ${when(request.handedOverAt)}</p>` : ''}
        ${open ? `<div class="fg"><span class="fl">${esc(t('sp_req_choose'))}</span>${available.length ? available.map(item => `<label class="sm" style="display:block"><input type="checkbox" data-req="${esc(request.id)}" value="${esc(item.id)}" ${request.specimenIds.includes(item.id) ? 'checked' : ''}> <code class="code-chip">${esc(item.specimenCode)}</code> ${esc(label('pathogen', item.priorityPathogen || 'unexplained_cluster'))} · ${esc(label('specimenType', item.specimenType))} · ${esc(t('sp_aliquots'))}: ${item.aliquotsAvailable}</label>`).join('') : `<p class="mu sm">${esc(t('sp_no_ph'))}</p>`}</div>
          <div class="ct-actions" style="justify-content:flex-start"><button class="btn bs bsm" onclick="HFASpecimens.saveChoice('${esc(request.id)}')">${esc(t('sp_req_save_choice'))}</button>
          ${request.specimenIds.length ? `<button class="btn bs bsm" onclick="HFASpecimens.manifest('${esc(request.id)}')">⬇ ${esc(t('sp_manifest'))}</button><button class="btn bp bsm" onclick="HFASpecimens.handoverForm('${esc(request.id)}')">${esc(t('sp_handover'))}</button>` : ''}
          ${request.status === 'open' ? `<button class="btn bs bsm" onclick="HFASpecimens.insufficientForm('${esc(request.id)}')">${esc(t('sp_insufficient'))}</button>` : ''}
          <button class="btn bd2 bsm" onclick="HFASpecimens.closeForm('${esc(request.id)}')">${esc(t('sp_close'))}</button></div><div id="sp-req-msg-${esc(request.id)}"></div>` : ''}</div>`;
    };
    box.innerHTML = `<div class="ch mb18" style="display:flex;justify-content:space-between;align-items:center"><h3>${esc(t('sp_req_title'))}</h3><button class="btn bp bsm" onclick="HFASpecimens.requestForm()">${IC.plus} ${esc(t('sp_req_new'))}</button></div>
      ${adminState.requests.length ? adminState.requests.map(card).join('') : `<div class="card mb18"><p class="mu sm">${esc(t('sp_no_req'))}</p></div>`}`;
  }
  function requestForm() {
    modal(t('sp_req_new'), `${field('sp-r-ref', 'sp_req_ref', '<input class="fc" id="sp-r-ref" maxlength="120" placeholder="MINSANTE/…">')}
      <div class="fr">${field('sp-r-auth', 'sp_req_auth', `<select class="fc" id="sp-r-auth">${adminState.authorities.map(a => `<option value="${a}">${esc(t('sp_a_' + a))}</option>`).join('')}</select>`)}${field('sp-r-contact', 'sp_req_contact', '<input class="fc" id="sp-r-contact" maxlength="200">')}</div>
      <div class="fr">${field('sp-r-pathogen', 'sp_req_pathogen', `<select class="fc" id="sp-r-pathogen">${options('pathogen')}</select>`)}${field('sp-r-received', 'sp_req_received', `<input class="fc" type="datetime-local" id="sp-r-received" value="${localNow()}" max="${localNow()}">`)}</div>
      ${field('sp-r-desc', 'sp_req_desc', '<textarea class="fc" id="sp-r-desc" rows="3" maxlength="1000"></textarea>')}${field('sp-r-note', 'sp_req_note', '<input class="fc" id="sp-r-note" maxlength="1000">')}
      <p class="mu sm">${esc(t('sp_agreement'))}</p>`,
    () => submit('/api/v1/admin/specimen-requests', { reference: val('sp-r-ref'), authority: val('sp-r-auth'), ...(val('sp-r-contact') ? { authorityContact: val('sp-r-contact') } : {}), pathogen: val('sp-r-pathogen'),
      description: val('sp-r-desc'), receivedAt: new Date(val('sp-r-received')).toISOString(), ...(val('sp-r-note') ? { note: val('sp-r-note') } : {}) }, t('sp_req_saved')));
  }
  async function saveChoice(id) {
    const specimenIds = [...document.querySelectorAll(`input[data-req="${CSS.escape(id)}"]:checked`)].map(input => input.value);
    try { await apiRequest(`/api/v1/admin/specimen-requests/${encodeURIComponent(id)}/specimens`, 'POST', { specimenIds }); navigate(CP); }
    catch (error) { fail($(`sp-req-msg-${id}`), error); }
  }
  async function manifest(id) {
    try {
      const response = await fetch(`/api/v1/admin/specimen-requests/${encodeURIComponent(id)}/manifest`, { credentials: 'same-origin', headers: { 'X-HFA-Request': '1' } });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || response.statusText);
      saveBlob(await response.blob(), `hfa-specimen-description-${id.slice(0, 8)}.json`);
    } catch (error) { fail($(`sp-req-msg-${id}`), error); }
  }
  const handoverForm = id => modal(t('sp_handover'), field('sp-h-to', 'sp_handover_to', '<input class="fc" id="sp-h-to" maxlength="200" placeholder="Laboratoire national de santé publique — …">') + field('sp-h-ref', 'sp_handover_ref', '<input class="fc" id="sp-h-ref" maxlength="120">'),
    () => submit(`/api/v1/admin/specimen-requests/${encodeURIComponent(id)}/handover`, { handedOverTo: val('sp-h-to'), reference: val('sp-h-ref') }));
  const insufficientForm = id => modal(t('sp_insufficient'), field('sp-j', 'sp_joint', '<textarea class="fc" id="sp-j" rows="4" maxlength="2000"></textarea>'),
    () => submit(`/api/v1/admin/specimen-requests/${encodeURIComponent(id)}/insufficient`, { jointAssessment: val('sp-j') }));
  const closeForm = id => modal(t('sp_close'), field('sp-c', 'sp_close_note', '<textarea class="fc" id="sp-c" rows="3" maxlength="1000"></textarea>'),
    () => submit(`/api/v1/admin/specimen-requests/${encodeURIComponent(id)}/close`, { note: val('sp-c') }));
  const releaseForm = id => modal(t('sp_release'), field('sp-rel', 'sp_release_reason', '<textarea class="fc" id="sp-rel" rows="3" maxlength="500"></textarea>'),
    () => submit(`/api/v1/admin/specimens/${encodeURIComponent(id)}/release-hold`, { reason: val('sp-rel') }));

  // ───── Patients ─────
  async function renderPatient(pc) {
    $('tbt').textContent = t('sp_my_nav');
    pc.innerHTML = `<div class="page"><div class="ph"><h2>${esc(t('sp_my_nav'))}</h2><p>${esc(t('sp_my_intro'))}</p></div><div id="sp-mine"><div class="card"><p class="mu sm">…</p></div></div></div>`;
    if (!online()) return needsServer(pc);
    const box = $('sp-mine');
    try {
      const { specimens } = (await apiRequest('/api/v1/me/specimens')).data;
      if (!box.isConnected) return;
      box.innerHTML = `<div class="card">${specimens.length ? specimens.map(item => `<div class="ct-row"><div><strong>${esc(item.testType)}</strong> <code class="code-chip">${esc(item.code)}</code>
        <div class="mu sm">${esc(label('specimenType', item.specimenType))} · ${esc(item.laboratory)} · ${day(item.collectedAt)}</div>
        ${item.sharedWith ? `<div class="sm mt8">🏛️ ${esc(tf('sp_my_shared', { who: t('sp_a_' + item.sharedWith), date: String(item.sharedAt).slice(0, 10) }))}</div>` : ''}</div>
        <div class="ct-actions">${badge(t('sp_s_' + item.status), statusTone(item.status))} ${item.publicHealthHold && !item.sharedWith ? badge(t('sp_my_hold'), 'bwa') : ''}</div></div>`).join('') : `<p class="mu sm">${esc(t('sp_my_none'))}</p>`}</div>`;
    } catch (error) { fail(box, error); }
  }

  // ───── Navigation ─────
  const addNav = (role, item) => {
    const sections = NAV[role]; if (!Array.isArray(sections)) return;
    if (sections.some(section => section.items.some(entry => entry.id === item.id))) return;
    const target = role === 'patient' ? sections.find(section => section.items.some(entry => entry.id === 'privacy')) || sections[0]
      : role === 'admin' ? sections.find(section => section.items.some(entry => entry.id === 'safety')) || sections[0] : sections[0];
    target.items.push(item);
  };
  addNav('labtech', { id: 'specimens', l: () => t('sp_nav'), i: 'clip' });
  addNav('admin', { id: 'lab-public-health', l: () => t('sp_admin_nav'), i: 'pulse' });
  addNav('patient', { id: 'my-samples', l: () => t('sp_my_nav'), i: 'file' });
  const PAGES = { specimens: ['labtech', renderLab], 'lab-public-health': ['admin', renderAdmin], 'my-samples': ['patient', renderPatient] };

  window.HFASpecimens = {
    handles: (page, role) => !!PAGES[page] && PAGES[page][0] === role,
    renderPage: (page, pc) => PAGES[page][1](pc),
    registerForm, eventForm, history, paintAnalysis, download, requestForm, saveChoice, manifest, handoverForm, insufficientForm, closeForm, releaseForm
  };
})();
