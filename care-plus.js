// Care features found missing when HFA SilverStrong was compared with leading telehealth services:
// - doctors publish weekly consulting hours; patients book from real free slots (server: doctor-availability.js).
(function () {
  const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const SLOT_LENGTHS = [15, 20, 30, 45, 60];
  Object.assign(T.en, {
    dh_nav: 'My consulting hours', dh_title: 'Consulting hours', dh_intro: 'The hours you consult each week. Patients book online consultations only in free slots inside these hours, and two patients can never take the same time.',
    dh_slot_len: 'Length of one consultation slot', dh_minutes: '{n} minutes', dh_save: 'Save my hours', dh_saved: 'Saved. Patients now see your free slots.',
    dh_not_published: 'You have not published your consulting hours yet. Until you do, patients pick a date and time themselves and you may get bookings at awkward times.',
    dh_published: 'Published. Last changed on {date}.', dh_note: 'Note for patients (optional, e.g. "Friday afternoons for follow-ups only")',
    dh_not_working: 'Not consulting', dh_add: '+ Add hours', dh_remove: 'Remove', dh_copy: 'Copy Monday to Tuesday–Friday', dh_bad: '{day}: hours overlap or end before they start.',
    dh_day_mon: 'Monday', dh_day_tue: 'Tuesday', dh_day_wed: 'Wednesday', dh_day_thu: 'Thursday', dh_day_fri: 'Friday', dh_day_sat: 'Saturday', dh_day_sun: 'Sunday',
    dh_pick: 'Choose a free time', dh_loading: 'Loading the doctor’s free times…', dh_none: 'This doctor has no free time in the next 2 weeks. Choose another doctor or send a message.',
    dh_chosen: 'Chosen: {date} at {time} ({n} minutes)', dh_other_time: 'This doctor has not published consulting hours: choose a date and time below.'
  });
  Object.assign(T.fr, {
    dh_nav: 'Mes heures de consultation', dh_title: 'Heures de consultation', dh_intro: 'Les heures où vous consultez chaque semaine. Les patients réservent une consultation en ligne uniquement sur les créneaux libres de ces heures, et deux patients ne peuvent jamais prendre la même heure.',
    dh_slot_len: 'Durée d’un créneau de consultation', dh_minutes: '{n} minutes', dh_save: 'Enregistrer mes heures', dh_saved: 'Enregistré. Les patients voient maintenant vos créneaux libres.',
    dh_not_published: 'Vous n’avez pas encore publié vos heures de consultation. En attendant, les patients choisissent eux-mêmes une date et une heure et vous pourriez recevoir des réservations à des heures gênantes.',
    dh_published: 'Publié. Dernière modification le {date}.', dh_note: 'Note pour les patients (facultatif, ex. « vendredi après-midi : suivis uniquement »)',
    dh_not_working: 'Pas de consultation', dh_add: '+ Ajouter des heures', dh_remove: 'Retirer', dh_copy: 'Copier lundi sur mardi–vendredi', dh_bad: '{day} : des heures se chevauchent ou finissent avant de commencer.',
    dh_day_mon: 'Lundi', dh_day_tue: 'Mardi', dh_day_wed: 'Mercredi', dh_day_thu: 'Jeudi', dh_day_fri: 'Vendredi', dh_day_sat: 'Samedi', dh_day_sun: 'Dimanche',
    dh_pick: 'Choisissez une heure libre', dh_loading: 'Chargement des heures libres du médecin…', dh_none: 'Ce médecin n’a pas d’heure libre dans les 2 prochaines semaines. Choisissez un autre médecin ou envoyez un message.',
    dh_chosen: 'Choisi : {date} à {time} ({n} minutes)', dh_other_time: 'Ce médecin n’a pas publié ses heures de consultation : choisissez une date et une heure ci-dessous.'
  });
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const tf = (key, values) => t(key).replace(/\{(\w+)\}/g, (match, name) => name in values ? values[name] : match);
  const online = () => typeof ApiState !== 'undefined' && ApiState.enabled && ApiState.authenticated && !ApiState.offline;
  const fail = (box, error) => { if (box) box.innerHTML = `<div class="alt ae" role="alert">${esc(error.message)}</div>`; };
  const longDate = value => { const d = new Date(`${value}T12:00:00Z`); return d.toLocaleDateString(LANG === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }); };

  // ───── Menu ─────
  if (NAV.doctor?.[0] && !NAV.doctor[0].items.some(item => item.id === 'doctor-hours')) NAV.doctor[0].items.push({ id: 'doctor-hours', l: () => t('dh_nav'), i: 'cal' });
  const PAGES = { 'doctor-hours': ['doctor'] };
  const handles = (page, role) => !!PAGES[page]?.includes(role);
  const PAGE_RENDERERS = { 'doctor-hours': pc => renderHours(pc) };
  function renderPage(page, pc) {
    // Readings and medicine reminders also work offline (readings sync on reconnect); hours need the server.
    if (page === 'doctor-hours' && !online()) { pc.innerHTML = `<div class="page"><div class="card"><p class="mu">${esc(t('accounts_unavailable_body'))}</p></div></div>`; return; }
    PAGE_RENDERERS[page](pc);
  }

  // ───── Doctors: weekly consulting hours ─────
  let draft = null;
  async function renderHours(pc) {
    $('tbt').textContent = t('dh_title');
    pc.innerHTML = `<div class="page"><div class="ph"><h2>${esc(t('dh_title'))}</h2><p>${esc(t('dh_intro'))}</p></div><div id="dh-status"></div><div class="card" id="dh-box"><p class="mu sm">…</p></div></div>`;
    try {
      const a = (await apiRequest('/api/v1/doctor/availability')).data;
      draft = { slots: Object.fromEntries(DAYS.map(day => [day, (a.slots?.[day] || []).map(range => ({ ...range }))])), slotMinutes: a.slotMinutes || 30, note: a.note || '' };
      paintHours(a);
    } catch (error) { fail($('dh-box'), error); }
  }
  function paintHours(a, message = '') {
    const box = $('dh-box'), status = $('dh-status'); if (!box) return;
    status.innerHTML = `<div class="alt ${a.published ? 'ao' : 'ai'} mb18" role="status">${esc(a.published ? tf('dh_published', { date: String(a.updatedAt).slice(0, 10) }) : t('dh_not_published'))}</div>`;
    box.innerHTML = `<div class="fg"><label class="fl" for="dh-len">${esc(t('dh_slot_len'))}</label><select class="fc" id="dh-len" style="max-width:220px">${SLOT_LENGTHS.map(n => `<option value="${n}" ${n === draft.slotMinutes ? 'selected' : ''}>${esc(tf('dh_minutes', { n }))}</option>`).join('')}</select></div>
      ${DAYS.map(day => `<div style="display:flex;align-items:flex-start;flex-wrap:wrap;gap:8px;padding:10px 0;border-bottom:1px solid var(--bd)">
        <div class="bo sm" style="width:110px">${esc(t('dh_day_' + day))}</div>
        <div style="flex:1;min-width:220px">${draft.slots[day].length ? draft.slots[day].map((range, index) => `<div style="display:flex;gap:6px;align-items:center;margin-bottom:6px">
            <label class="sr-only" for="dh-s-${day}-${index}">${esc(t('dh_day_' + day))}</label><input class="fc" type="time" id="dh-s-${day}-${index}" data-day="${day}" data-index="${index}" data-edge="start" value="${esc(range.start)}" style="max-width:120px" required>
            <span class="mu sm">–</span>
            <label class="sr-only" for="dh-e-${day}-${index}">${esc(t('dh_day_' + day))}</label><input class="fc" type="time" id="dh-e-${day}-${index}" data-day="${day}" data-index="${index}" data-edge="end" value="${esc(range.end)}" style="max-width:120px" required>
            <button type="button" class="btn bgh bsm" data-novalidate data-remove="${day}:${index}" aria-label="${esc(t('dh_remove'))}">✕</button></div>`).join('') : `<span class="mu sm">${esc(t('dh_not_working'))}</span>`}
          <div><button type="button" class="btn bgh bsm" data-novalidate data-add="${day}">${esc(t('dh_add'))}</button></div></div></div>`).join('')}
      <div style="margin-top:10px"><button type="button" class="btn bs bsm" data-novalidate id="dh-copy">${esc(t('dh_copy'))}</button></div>
      <div class="fg mt18"><label class="fl" for="dh-note">${esc(t('dh_note'))}</label><input class="fc" id="dh-note" maxlength="300" value="${esc(draft.note)}"></div>
      <div id="dh-msg">${message}</div>
      <button type="button" class="btn bp" id="dh-save">${esc(t('dh_save'))}</button>`;
    const keep = () => { draft.note = $('dh-note').value; draft.slotMinutes = Number($('dh-len').value); };
    box.querySelectorAll('input[type=time]').forEach(input => input.addEventListener('change', () => { draft.slots[input.dataset.day][Number(input.dataset.index)][input.dataset.edge] = input.value; }));
    box.querySelectorAll('[data-add]').forEach(button => button.addEventListener('click', () => { keep(); const list = draft.slots[button.dataset.add], last = list.at(-1); list.push(last && last.end < '18:00' ? { start: last.end, end: '18:00' } : { start: '08:00', end: '12:00' }); paintHours(a); }));
    box.querySelectorAll('[data-remove]').forEach(button => button.addEventListener('click', () => { keep(); const [day, index] = button.dataset.remove.split(':'); draft.slots[day].splice(Number(index), 1); paintHours(a); }));
    $('dh-copy').addEventListener('click', () => { keep(); for (const day of ['tue', 'wed', 'thu', 'fri']) draft.slots[day] = draft.slots.mon.map(range => ({ ...range })); paintHours(a); });
    $('dh-save').addEventListener('click', async () => {
      keep();
      const bad = DAYS.find(day => [...draft.slots[day]].sort((x, y) => x.start.localeCompare(y.start)).some((range, index, all) => !range.start || !range.end || range.start >= range.end || (index && all[index - 1].end > range.start)));
      if (bad) { $('dh-msg').innerHTML = `<div class="alt ae" role="alert">${esc(tf('dh_bad', { day: t('dh_day_' + bad) }))}</div>`; return; }
      try {
        const saved = (await apiRequest('/api/v1/doctor/availability', 'PUT', { slots: draft.slots, slotMinutes: draft.slotMinutes, note: draft.note.trim() })).data;
        paintHours(saved, `<div class="alt ao" role="status">${esc(t('dh_saved'))}</div>`);
      } catch (error) { fail($('dh-msg'), error); }
    });
  }

  // ───── Patients: pick a free slot while booking ─────
  let slotRequest = 0;
  async function paintSlots(doctorId) {
    const box = document.getElementById('bk-slots'), manual = document.getElementById('bk-manual');
    if (!box) return;
    const showManual = show => { if (manual) manual.style.display = show ? '' : 'none'; };
    if (!doctorId || !online()) { box.innerHTML = ''; showManual(true); return; }
    const request = ++slotRequest;
    box.innerHTML = `<p class="mu sm">${esc(t('dh_loading'))}</p>`;
    try {
      const data = (await apiRequest(`/api/v1/doctors/${encodeURIComponent(doctorId)}/slots?days=14`)).data;
      if (request !== slotRequest || !document.getElementById('bk-slots')) return;
      if (!data.published) { box.innerHTML = `<p class="mu sm">${esc(t('dh_other_time'))}</p>`; showManual(true); return; }
      showManual(false);
      if (!data.days.length) { box.innerHTML = `<div class="alt ai">${esc(t('dh_none'))}</div>`; return; }
      box.innerHTML = `<div class="fg"><div class="fl">${esc(t('dh_pick'))}</div>${data.note ? `<p class="mu sm">${esc(data.note)}</p>` : ''}
        <div style="max-height:240px;overflow:auto;border:1px solid var(--bd);border-radius:var(--r);padding:8px">${data.days.map(day => `<div style="margin-bottom:8px"><div class="bo sm" style="margin-bottom:4px">${esc(longDate(day.date))}</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px">${day.times.map(time => `<button type="button" class="btn bs bsm" data-novalidate data-slot="${esc(day.date)}|${esc(time)}">${esc(time)}</button>`).join('')}</div></div>`).join('')}</div>
        <div id="bk-slot-chosen" class="sm mt8" role="status"></div></div>`;
      box.querySelectorAll('[data-slot]').forEach(button => button.addEventListener('click', () => {
        const [date, time] = button.dataset.slot.split('|');
        $('bk-d').value = date; $('bk-t2').value = time;
        const duration = $('bk-duration');
        if (duration) { if (![...duration.options].some(option => Number(option.value) === data.slotMinutes)) duration.insertAdjacentHTML('beforeend', `<option value="${data.slotMinutes}">${data.slotMinutes}</option>`); duration.value = String(data.slotMinutes); }
        box.querySelectorAll('[data-slot]').forEach(other => other.className = 'btn bs bsm');
        button.className = 'btn bp bsm';
        $('bk-slot-chosen').textContent = tf('dh_chosen', { date: longDate(date), time, n: data.slotMinutes });
      }));
    } catch (error) { if (request === slotRequest) { box.innerHTML = ''; showManual(true); } }
  }

  // ───── Home readings (patients record; their care team follows) ─────
  Object.assign(T.en, {
    vr_nav: 'My home readings', vr_staff_nav: 'Home readings', vr_title: 'Home readings',
    vr_intro: 'Record blood pressure, pulse, temperature, oxygen, blood sugar or weight taken at home. Your doctor and nurse see every reading, and dangerous values alert them at once.',
    vr_add: 'Add a reading', vr_when: 'When was it taken?', vr_bp: 'Blood pressure (mmHg)', vr_sys: 'Top number', vr_dia: 'Bottom number', vr_pulse: 'Pulse (beats/min)',
    vr_temp: 'Temperature (°C)', vr_spo2: 'Oxygen (SpO₂ %)', vr_glucose: 'Blood sugar (mmol/L)', vr_glucose_hint: 'If your meter shows mg/dL, divide by 18 (e.g. 108 mg/dL = 6.0 mmol/L).',
    vr_weight: 'Weight (kg)', vr_save: 'Save reading', vr_saved: 'Reading saved and shared with your care team.', vr_need_one: 'Enter at least one value.',
    vr_danger: 'Some values are in the danger range: {signs}. Your care team has been alerted. If you feel very unwell, press SOS or call the emergency number now.',
    vr_none: 'No readings yet.', vr_history: 'All readings', vr_trends: 'Trends', vr_need_two: 'Trends appear after two readings.',
    vr_systolic: 'Top (systolic)', vr_diastolic: 'Bottom (diastolic)', vr_alert: 'Danger range', vr_patient: 'Patient', vr_latest: 'Latest reading', vr_view: 'View readings',
    vr_staff_intro: 'Home readings from your patients. Patients with a danger reading in the last 7 days come first.', vr_staff_none: 'None of your patients has recorded a home reading yet.',
    vr_recent_danger: 'Danger reading in the last 7 days'
  });
  Object.assign(T.fr, {
    vr_nav: 'Mes mesures à domicile', vr_staff_nav: 'Mesures à domicile', vr_title: 'Mesures à domicile',
    vr_intro: 'Enregistrez la tension, le pouls, la température, l’oxygène, la glycémie ou le poids mesurés à domicile. Votre médecin et votre infirmier(e) voient chaque mesure, et les valeurs dangereuses les alertent aussitôt.',
    vr_add: 'Ajouter une mesure', vr_when: 'Quand a-t-elle été prise ?', vr_bp: 'Tension artérielle (mmHg)', vr_sys: 'Chiffre du haut', vr_dia: 'Chiffre du bas', vr_pulse: 'Pouls (battements/min)',
    vr_temp: 'Température (°C)', vr_spo2: 'Oxygène (SpO₂ %)', vr_glucose: 'Glycémie (mmol/L)', vr_glucose_hint: 'Si votre lecteur affiche des mg/dL, divisez par 18 (ex. 108 mg/dL = 6,0 mmol/L).',
    vr_weight: 'Poids (kg)', vr_save: 'Enregistrer la mesure', vr_saved: 'Mesure enregistrée et partagée avec votre équipe de soins.', vr_need_one: 'Saisissez au moins une valeur.',
    vr_danger: 'Certaines valeurs sont dans la zone de danger : {signs}. Votre équipe de soins a été alertée. Si vous vous sentez très mal, appuyez sur SOS ou appelez le numéro d’urgence maintenant.',
    vr_none: 'Aucune mesure pour le moment.', vr_history: 'Toutes les mesures', vr_trends: 'Évolution', vr_need_two: 'L’évolution s’affiche après deux mesures.',
    vr_systolic: 'Haut (systolique)', vr_diastolic: 'Bas (diastolique)', vr_alert: 'Zone de danger', vr_patient: 'Patient', vr_latest: 'Dernière mesure', vr_view: 'Voir les mesures',
    vr_staff_intro: 'Mesures à domicile de vos patients. Les patients avec une mesure dangereuse ces 7 derniers jours apparaissent en premier.', vr_staff_none: 'Aucun de vos patients n’a encore enregistré de mesure à domicile.',
    vr_recent_danger: 'Mesure dangereuse ces 7 derniers jours'
  });
  // Same thresholds as the server (backend/vital-alerts.js), so advice shows at once, before the sync.
  const DANGER_RULES = [
    [v => v.systolic >= 180 || v.diastolic >= 120, { en: 'very high blood pressure', fr: 'tension très élevée' }],
    [v => v.systolic < 90, { en: 'low blood pressure', fr: 'tension basse' }],
    [v => v.pulse > 130 || v.pulse < 40, { en: 'pulse outside the safe range', fr: 'pouls hors de la zone sûre' }],
    [v => v.temperatureC >= 39.5, { en: 'high fever', fr: 'forte fièvre' }],
    [v => v.temperatureC < 35, { en: 'low body temperature', fr: 'température basse' }],
    [v => v.spo2 !== undefined && v.spo2 < 92, { en: 'low oxygen', fr: 'oxygène bas' }],
    [v => v.glucoseMmol !== undefined && (v.glucoseMmol < 3 || v.glucoseMmol > 20), { en: 'blood sugar dangerously low or high', fr: 'glycémie dangereusement basse ou élevée' }]
  ];
  const dangersOf = v => DANGER_RULES.filter(([test]) => { try { return !!test(v); } catch { return false; } }).map(([, label]) => label[LANG] || label.en);
  const FIELDS = [['systolic', 'vr-sys'], ['diastolic', 'vr-dia'], ['pulse', 'vr-pulse'], ['temperatureC', 'vr-temp'], ['spo2', 'vr-spo2'], ['glucoseMmol', 'vr-glu'], ['weightKg', 'vr-wt']];
  const readingsOf = patientId => (DB.vitalReadings || []).filter(item => item.patientId === patientId).sort((a, b) => String(b.takenAt).localeCompare(String(a.takenAt)));
  // Readings are stored in UTC; show them in the device's local time, as they were entered.
  const localIso = value => { const d = new Date(value); return Number.isNaN(d.getTime()) ? String(value || '') : new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString(); };
  const when = value => localIso(value).replace('T', ' ').slice(0, 16);
  const isDanger = item => (Array.isArray(item.dangers) ? item.dangers.length : dangersOf(item).length) > 0;
  const summary = item => [item.systolic !== undefined ? `${item.systolic}/${item.diastolic} mmHg` : '', item.pulse !== undefined ? `${item.pulse} /min` : '', item.temperatureC !== undefined ? `${item.temperatureC} °C` : '', item.spo2 !== undefined ? `SpO₂ ${item.spo2}%` : '', item.glucoseMmol !== undefined ? `${item.glucoseMmol} mmol/L` : '', item.weightKg !== undefined ? `${item.weightKg} kg` : ''].filter(Boolean).join(' · ');

  // Line charts: one measure per chart (one axis), thin 2 px lines, 8 px markers with a surface ring, light grid,
  // a legend and end labels for two series, native hover titles, and the full table below as the text view.
  if (!document.getElementById('vr-style')) document.head.insertAdjacentHTML('beforeend', `<style id="vr-style">
    .vr-chart{--vr-s1:#257de0;--vr-s2:#f47230;--vr-grid:#e5e7eb;--vr-surface:var(--sf,#fff)}
    :root[data-theme="dark"] .vr-chart{--vr-s1:#338ced;--vr-s2:#e76624;--vr-grid:#374151}
    .vr-chart svg{width:100%;height:auto;display:block;overflow:visible}
    .vr-chart text{fill:var(--t3,#666);font-size:11px;font-family:inherit}
    .vr-chart .vr-end{fill:var(--t1,#191919);font-size:11px;font-weight:600}
    .vr-legend{display:flex;gap:14px;font-size:.78rem;color:var(--t2);margin:2px 0 4px}
    .vr-key{display:inline-block;width:14px;height:2px;vertical-align:middle;margin-right:6px;border-radius:2px}
    .vr-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}
  </style>`);
  function lineChart(title, unit, points, series) {
    // points: oldest first [{ at, values:{key:number} }]; series: [{ key, label, color }]
    const W = 320, H = 150, L = 34, R = series.length > 1 ? 44 : 14, TOP = 10, B = 24;
    const all = points.flatMap(point => series.map(s => point.values[s.key]).filter(value => value !== undefined));
    let low = Math.min(...all), high = Math.max(...all);
    if (low === high) { low -= 1; high += 1; }
    const pad = (high - low) * 0.15; low -= pad; high += pad;
    const x = index => L + (points.length === 1 ? (W - L - R) / 2 : index * (W - L - R) / (points.length - 1));
    const y = value => TOP + (high - value) * (H - TOP - B) / (high - low);
    const precision = high - low > 20 ? 1 : 10; // whole numbers for blood pressure and pulse, one decimal otherwise
    const ticks = [low + pad, (low + high) / 2, high - pad].map(value => Math.round(value * precision) / precision);
    const grid = ticks.map(value => `<line x1="${L}" x2="${W - R}" y1="${y(value)}" y2="${y(value)}" stroke="var(--vr-grid)" stroke-width="1"/><text x="${L - 6}" y="${y(value) + 4}" text-anchor="end">${value}</text>`).join('');
    const dates = [0, points.length - 1].filter((value, index, list) => list.indexOf(value) === index).map(index => `<text x="${x(index)}" y="${H - 6}" text-anchor="${index ? 'end' : 'start'}">${esc(localIso(points[index].at).slice(5, 10))}</text>`).join('');
    const lines = series.map(s => {
      const pts = points.map((point, index) => point.values[s.key] === undefined ? null : [x(index), y(point.values[s.key]), point]).filter(Boolean);
      if (!pts.length) return '';
      const last = pts.at(-1);
      return `<polyline fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${pts.map(([px, py]) => `${px},${py}`).join(' ')}"/>
        ${pts.map(([px, py, point]) => `<g><title>${esc(`${s.label}: ${point.values[s.key]} ${unit} — ${when(point.at)}`)}</title><circle cx="${px}" cy="${py}" r="9" fill="transparent"/><circle cx="${px}" cy="${py}" r="4" fill="${s.color}" stroke="var(--vr-surface)" stroke-width="2"/></g>`).join('')}
        ${series.length > 1 ? `<text class="vr-end" x="${last[0] + 8}" y="${last[1] + 4}">${esc(last[2].values[s.key])}</text>` : ''}`;
    }).join('');
    return `<div class="card vr-chart"><div class="ct" style="font-size:.88rem">${esc(title)}</div>
      ${series.length > 1 ? `<div class="vr-legend">${series.map(s => `<span><span class="vr-key" style="background:${s.color}"></span>${esc(s.label)}</span>`).join('')}</div>` : ''}
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">${grid}${dates}${lines}</svg></div>`;
  }
  function charts(readings) {
    const oldest = [...readings].reverse();
    const of = keys => oldest.filter(item => keys.some(key => item[key] !== undefined)).map(item => ({ at: item.takenAt, values: Object.fromEntries(keys.filter(key => item[key] !== undefined).map(key => [key, Number(item[key])])) }));
    const parts = [];
    const bp = of(['systolic', 'diastolic']);
    if (bp.length >= 2) parts.push(lineChart(t('vr_bp'), 'mmHg', bp, [{ key: 'systolic', label: t('vr_systolic'), color: 'var(--vr-s1)' }, { key: 'diastolic', label: t('vr_diastolic'), color: 'var(--vr-s2)' }]));
    for (const [key, label, unit] of [['glucoseMmol', 'vr_glucose', 'mmol/L'], ['weightKg', 'vr_weight', 'kg'], ['pulse', 'vr_pulse', '/min'], ['spo2', 'vr_spo2', '%'], ['temperatureC', 'vr_temp', '°C']]) {
      const series = of([key]);
      if (series.length >= 2) parts.push(lineChart(t(label), unit, series, [{ key, label: t(label), color: 'var(--vr-s1)' }]));
    }
    return parts.length ? `<div class="vr-grid">${parts.join('')}</div>` : `<p class="mu sm">${esc(t('vr_need_two'))}</p>`;
  }
  const historyTable = readings => readings.length ? `<div class="tw"><table><thead><tr><th>${esc(t('activity_when'))}</th><th>${esc(t('vr_title'))}</th><th></th></tr></thead><tbody>${readings.map(item => `<tr>
      <td class="mu sm" style="white-space:nowrap">${esc(when(item.takenAt))}</td><td class="sm">${esc(summary(item))}</td>
      <td>${isDanger(item) ? `<span class="badge bda">⚠ ${esc(t('vr_alert'))}</span>` : ''}</td></tr>`).join('')}</tbody></table></div>` : `<p class="mu sm">${esc(t('vr_none'))}</p>`;

  function renderMyReadings(pc, message = '') {
    $('tbt').textContent = t('vr_title');
    const readings = readingsOf(CU.id);
    const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    const num = (id, label, attrs) => `<div class="fg"><label class="fl" for="${id}">${esc(label)}</label><input class="fc" id="${id}" type="number" inputmode="decimal" ${attrs}></div>`;
    pc.innerHTML = `<div class="page"><div class="ph"><h2>${esc(t('vr_title'))}</h2><p>${esc(t('vr_intro'))}</p></div>
      <div class="card mb18"><div class="ct mb12">${esc(t('vr_add'))}</div>
        <div class="fg"><label class="fl" for="vr-at">${esc(t('vr_when'))}</label><input class="fc" id="vr-at" type="datetime-local" value="${local}" max="${local}" style="max-width:260px"></div>
        <div class="fl">${esc(t('vr_bp'))}</div>
        <div class="fr">${num('vr-sys', t('vr_sys'), 'min="50" max="260" step="1" placeholder="120"')}${num('vr-dia', t('vr_dia'), 'min="30" max="160" step="1" placeholder="80"')}</div>
        <div class="fr">${num('vr-pulse', t('vr_pulse'), 'min="20" max="250" step="1"')}${num('vr-temp', t('vr_temp'), 'min="30" max="45" step="0.1"')}</div>
        <div class="fr">${num('vr-spo2', t('vr_spo2'), 'min="50" max="100" step="1"')}${num('vr-wt', t('vr_weight'), 'min="0.5" max="400" step="0.1"')}</div>
        ${num('vr-glu', t('vr_glucose'), 'min="1" max="40" step="0.1"')}<p class="mu sm" style="margin-top:-6px">${esc(t('vr_glucose_hint'))}</p>
        <div id="vr-msg" role="status">${message}</div>
        <button type="button" class="btn bp" id="vr-save">${esc(t('vr_save'))}</button></div>
      <div class="card mb18"><div class="ct mb12">${esc(t('vr_trends'))}</div>${charts(readings)}</div>
      <div class="card"><div class="ct mb12">${esc(t('vr_history'))}</div>${historyTable(readings)}</div></div>`;
    $('vr-save').addEventListener('click', () => {
      const values = {};
      for (const [key, id] of FIELDS) { const raw = $(id).value.trim().replace(',', '.'); if (raw !== '') values[key] = Number(raw); }
      if (!Object.keys(values).length) { $('vr-msg').innerHTML = `<div class="alt ae">${esc(t('vr_need_one'))}</div>`; return; }
      const takenAt = $('vr-at').value ? new Date($('vr-at').value).toISOString() : new Date().toISOString();
      const record = { id: `vr${Date.now()}${Math.random().toString(36).slice(2, 6)}`, patientId: CU.id, takenAt, ...values };
      (DB.vitalReadings = DB.vitalReadings || []).unshift(record);
      if (typeof log === 'function') log('ADD_HOME_READING', 'Medical Records');
      const signs = dangersOf(values);
      renderMyReadings(pc, signs.length ? `<div class="alt ae" role="alert">⚠ ${esc(tf('vr_danger', { signs: signs.join(', ') }))}</div>` : `<div class="alt ao">${esc(t('vr_saved'))}</div>`);
    });
  }

  function renderStaffReadings(pc) {
    $('tbt').textContent = t('vr_staff_nav');
    const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
    const byPatient = new Map();
    for (const item of DB.vitalReadings || []) { if (!byPatient.has(item.patientId)) byPatient.set(item.patientId, []); byPatient.get(item.patientId).push(item); }
    const rows = [...byPatient.entries()].map(([id, list]) => { list.sort((a, b) => String(b.takenAt).localeCompare(String(a.takenAt))); return { id, patient: G(id), list, recentDanger: list.some(item => item.takenAt >= weekAgo && isDanger(item)) }; })
      .sort((a, b) => (b.recentDanger - a.recentDanger) || String(b.list[0].takenAt).localeCompare(String(a.list[0].takenAt)));
    pc.innerHTML = `<div class="page"><div class="ph"><h2>${esc(t('vr_staff_nav'))}</h2><p>${esc(t('vr_staff_intro'))}</p></div>
      <div class="card">${rows.length ? `<div class="tw"><table><thead><tr><th>${esc(t('vr_patient'))}</th><th>${esc(t('vr_latest'))}</th><th></th><th></th></tr></thead><tbody>${rows.map(row => `<tr>
        <td><div class="bo sm">${esc(row.patient?.name || '—')}</div><code class="code-chip">${esc(row.patient?.hfaId || '')}</code></td>
        <td class="sm">${esc(summary(row.list[0]))}<div class="mu sm">${esc(when(row.list[0].takenAt))}</div></td>
        <td>${row.recentDanger ? `<span class="badge bda">⚠ ${esc(t('vr_recent_danger'))}</span>` : ''}</td>
        <td><button type="button" class="btn bs bsm" data-novalidate onclick="HFACarePlus.showReadings('${esc(row.id)}')">${esc(t('vr_view'))}</button></td></tr>`).join('')}</tbody></table></div>` : `<p class="mu sm">${esc(t('vr_staff_none'))}</p>`}</div></div>`;
  }
  function showReadings(patientId) {
    const readings = readingsOf(patientId), patient = G(patientId);
    openMo(`<div class="mh"><div class="mt2">${esc(t('vr_title'))} — ${esc(patient?.name || '')}</div><button class="mc" onclick="closeMo()">${IC.x}</button></div>${charts(readings)}<div class="mt18">${historyTable(readings)}</div>`);
    $('mbox').classList.add('mo-wide');
  }

  // ───── Medicine reminders (patients) ─────
  // Dose times and "taken" ticks stay on this device and hold only prescription ids and times — never medicine
  // names (those come from the encrypted prescription records). Alerts show while the app is open or installed.
  Object.assign(T.en, {
    mr_nav: 'Medicine reminders', mr_title: 'Medicine reminders',
    mr_intro: 'Choose when to take each prescribed medicine. HFA reminds you at those times while the app is open or installed on this phone, and you tick each dose when taken.',
    mr_none: 'You have no current prescriptions. Medicines your doctor prescribes appear here.', mr_on: 'Remind me', mr_times: 'Times', mr_add_time: '+ Add a time',
    mr_save: 'Save reminders', mr_saved: 'Saved on this device.', mr_today: 'Today', mr_taken: 'Taken', mr_mark: 'Mark as taken', mr_due: 'Due now', mr_later: 'Later today', mr_missed: 'Not ticked',
    mr_nothing_today: 'No doses planned today. Turn on reminders for a medicine below.', mr_allow: 'Allow alerts on this device', mr_allowed: 'Alerts are on for this device.',
    mr_blocked: 'Alerts are blocked in this browser’s settings; reminders still show inside the app.', mr_alert: 'Time to take {drug} {dose}', mr_banner: 'Medicine due now: {list}',
    mr_device_note: 'Reminders are kept on this device only. Set them again on another phone.'
  });
  Object.assign(T.fr, {
    mr_nav: 'Rappels de médicaments', mr_title: 'Rappels de médicaments',
    mr_intro: 'Choisissez quand prendre chaque médicament prescrit. HFA vous le rappelle à ces heures lorsque l’application est ouverte ou installée sur ce téléphone, et vous cochez chaque prise.',
    mr_none: 'Vous n’avez pas d’ordonnance en cours. Les médicaments prescrits par votre médecin apparaissent ici.', mr_on: 'Me le rappeler', mr_times: 'Heures', mr_add_time: '+ Ajouter une heure',
    mr_save: 'Enregistrer les rappels', mr_saved: 'Enregistré sur cet appareil.', mr_today: 'Aujourd’hui', mr_taken: 'Pris', mr_mark: 'Marquer comme pris', mr_due: 'À prendre maintenant', mr_later: 'Plus tard', mr_missed: 'Non coché',
    mr_nothing_today: 'Aucune prise prévue aujourd’hui. Activez les rappels pour un médicament ci-dessous.', mr_allow: 'Autoriser les alertes sur cet appareil', mr_allowed: 'Les alertes sont activées sur cet appareil.',
    mr_blocked: 'Les alertes sont bloquées dans les réglages du navigateur ; les rappels s’affichent quand même dans l’application.', mr_alert: 'Il est l’heure de prendre {drug} {dose}', mr_banner: 'Médicament à prendre maintenant : {list}',
    mr_device_note: 'Les rappels sont gardés sur cet appareil uniquement. Configurez-les à nouveau sur un autre téléphone.'
  });
  const storeKey = () => `hfa-med-reminders-${CU?.id || ''}`;
  const readStore = () => { try { return JSON.parse(localStorage.getItem(storeKey()) || '{}'); } catch { return {}; } };
  const writeStore = value => { try { localStorage.setItem(storeKey(), JSON.stringify(value)); } catch {} };
  const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const nowTime = () => new Date().toTimeString().slice(0, 5);
  // Current medicines: the patient's prescriptions that were not cancelled, written in the last 120 days.
  const currentMedicines = () => (DB.prescriptions || [])
    .filter(rx => rx.patientId === CU?.id && rx.status !== 'cancelled' && Date.now() - Date.parse(rx.createdAt || 0) < 120 * 86400000)
    .flatMap(rx => (rx.items || []).map((item, index) => ({ key: `${rx.id}:${index}`, drug: item.drug, dose: item.dose, frequency: item.frequency, duration: item.duration })));
  // "3 times a day" / "3 fois par jour" → suggested times.
  function suggestedTimes(frequency) {
    const n = Number((String(frequency || '').match(/(\d+)\s*(x|times|fois)/i) || [])[1]) || (/twice|deux fois/i.test(frequency) ? 2 : /once|une fois/i.test(frequency) ? 1 : 1);
    return { 1: ['08:00'], 2: ['08:00', '20:00'], 3: ['08:00', '14:00', '20:00'], 4: ['07:00', '12:00', '17:00', '22:00'] }[Math.min(Math.max(n, 1), 4)];
  }
  function todaysDoses() {
    const saved = readStore(), taken = saved.taken?.[today()] || {};
    return currentMedicines().filter(medicine => saved.plans?.[medicine.key]?.on).flatMap(medicine => saved.plans[medicine.key].times.map(time => ({ ...medicine, time, doseKey: `${medicine.key}@${time}`, taken: !!taken[`${medicine.key}@${time}`] })))
      .sort((a, b) => a.time.localeCompare(b.time));
  }
  function markTaken(doseKey) {
    const saved = readStore(); saved.taken = saved.taken || {};
    for (const day of Object.keys(saved.taken)) if (day < new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10)) delete saved.taken[day]; // keep one week
    (saved.taken[today()] = saved.taken[today()] || {})[doseKey] = new Date().toISOString();
    writeStore(saved);
    if (CP === 'med-reminders') renderMedReminders($('pgc')); else document.getElementById('mr-banner')?.remove();
  }
  function permissionNote() {
    if (!('Notification' in window)) return '';
    if (Notification.permission === 'granted') return `<p class="mu sm">🔔 ${esc(t('mr_allowed'))}</p>`;
    if (Notification.permission === 'denied') return `<p class="mu sm">${esc(t('mr_blocked'))}</p>`;
    return `<button type="button" class="btn bs bsm" data-novalidate onclick="HFACarePlus.allowAlerts()">🔔 ${esc(t('mr_allow'))}</button>`;
  }
  async function allowAlerts() { try { await Notification.requestPermission(); } catch {} if (CP === 'med-reminders') renderMedReminders($('pgc')); }
  let planDraft = null;
  function renderMedReminders(pc, message = '') {
    $('tbt').textContent = t('mr_title');
    const medicines = currentMedicines(), saved = readStore(), now = nowTime();
    planDraft = Object.fromEntries(medicines.map(medicine => [medicine.key, saved.plans?.[medicine.key] ? { ...saved.plans[medicine.key], times: [...saved.plans[medicine.key].times] } : { on: false, times: suggestedTimes(medicine.frequency) }]));
    const doses = todaysDoses();
    pc.innerHTML = `<div class="page"><div class="ph"><h2>${esc(t('mr_title'))}</h2><p>${esc(t('mr_intro'))}</p></div>
      <div class="card mb18"><div class="ch"><div class="ct">${esc(t('mr_today'))}</div>${permissionNote()}</div>
        ${doses.length ? doses.map(dose => `<div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--bd)">
          <code class="code-chip">${esc(dose.time)}</code><div style="flex:1"><div class="bo sm">${esc(dose.drug)} ${esc(dose.dose)}</div><div class="mu sm">${esc(dose.frequency)}</div></div>
          ${dose.taken ? `<span class="badge bsu">✓ ${esc(t('mr_taken'))}</span>` : `<span class="badge ${dose.time <= now ? 'bwa' : 'bin'}">${esc(dose.time <= now ? t('mr_due') : t('mr_later'))}</span><button type="button" class="btn bp bsm" data-novalidate onclick="HFACarePlus.markTaken('${esc(dose.doseKey)}')">${esc(t('mr_mark'))}</button>`}</div>`).join('') : `<p class="mu sm">${esc(t('mr_nothing_today'))}</p>`}</div>
      <div class="card"><div class="ct mb12">${esc(t('mr_nav'))}</div>
        ${medicines.length ? medicines.map(medicine => `<div style="padding:10px 0;border-bottom:1px solid var(--bd)">
          <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-mr-on="${esc(medicine.key)}" ${planDraft[medicine.key].on ? 'checked' : ''}><span><strong>${esc(medicine.drug)} ${esc(medicine.dose)}</strong> <span class="mu sm">· ${esc(medicine.frequency)} · ${esc(medicine.duration)}</span></span></label>
          <div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0 0 26px"><span class="mu sm">${esc(t('mr_times'))}:</span>
            ${planDraft[medicine.key].times.map((time, index) => `<input class="fc" type="time" value="${esc(time)}" data-mr-time="${esc(medicine.key)}" data-index="${index}" style="max-width:120px" aria-label="${esc(t('mr_times'))}">`).join('')}
            <button type="button" class="btn bgh bsm" data-novalidate data-mr-add="${esc(medicine.key)}">${esc(t('mr_add_time'))}</button></div></div>`).join('')
          + `<div id="mr-msg" role="status">${message}</div><button type="button" class="btn bp mt8" id="mr-save">${esc(t('mr_save'))}</button><p class="mu sm mt8">${esc(t('mr_device_note'))}</p>`
          : `<p class="mu sm">${esc(t('mr_none'))}</p>`}</div></div>`;
    pc.querySelectorAll('[data-mr-on]').forEach(box => box.addEventListener('change', () => { planDraft[box.dataset.mrOn].on = box.checked; }));
    pc.querySelectorAll('[data-mr-time]').forEach(input => input.addEventListener('change', () => { planDraft[input.dataset.mrTime].times[Number(input.dataset.index)] = input.value; }));
    pc.querySelectorAll('[data-mr-add]').forEach(button => button.addEventListener('click', () => { const plan = planDraft[button.dataset.mrAdd]; if (plan.times.length < 6) plan.times.push('12:00'); save(false); renderMedReminders(pc); }));
    const save = (announce = true) => {
      const value = readStore();
      value.plans = Object.fromEntries(Object.entries(planDraft).map(([key, plan]) => [key, { on: plan.on, times: [...new Set(plan.times.filter(time => /^\d{2}:\d{2}$/.test(time)))].sort() }]));
      writeStore(value);
      if (announce) renderMedReminders(pc, `<div class="alt ao">${esc(t('mr_saved'))}</div>`);
    };
    $('mr-save')?.addEventListener('click', () => save(true));
  }
  // Every 30 s while the app is open: alert doses that became due in the last 10 minutes (once each).
  const alerted = new Set();
  function checkDoses() {
    if (CU?.role !== 'patient') return;
    const now = nowTime(), tenAgo = new Date(Date.now() - 10 * 60000).toTimeString().slice(0, 5);
    const due = todaysDoses().filter(dose => !dose.taken && dose.time <= now && (tenAgo <= now ? dose.time >= tenAgo : true));
    for (const dose of due) {
      const id = `${today()}|${dose.doseKey}`;
      if (alerted.has(id)) continue;
      alerted.add(id);
      const text = tf('mr_alert', { drug: dose.drug, dose: dose.dose });
      if ('Notification' in window && Notification.permission === 'granted') {
        navigator.serviceWorker?.getRegistration?.().then(registration => registration ? registration.showNotification('HFA SilverStrong', { body: text, tag: id, icon: 'assets/icon-192.png' }) : new Notification('HFA SilverStrong', { body: text })).catch(() => {});
      }
    }
    if (due.length && !document.getElementById('mr-banner') && CP !== 'med-reminders') {
      const host = $('pgc')?.querySelector('.page') || $('pgc');
      host?.insertAdjacentHTML('afterbegin', `<div class="alt ai mb18" id="mr-banner" role="status" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span style="flex:1">💊 ${esc(tf('mr_banner', { list: due.map(dose => `${dose.drug} (${dose.time})`).join(', ') }))}</span><button type="button" class="btn bp bsm" data-novalidate onclick="navigate('med-reminders')">${esc(t('mr_title'))}</button></div>`);
    }
  }
  setInterval(checkDoses, 30000);

  // ───── Payments & receipts (patients) ─────
  Object.assign(T.en, {
    pay_nav: 'Payments & receipts', pay_title: 'Payments & receipts', pay_intro: 'Every Mobile Money payment you started in HFA SilverStrong, with a receipt for each successful one.',
    pay_none: 'No payments yet.', pay_date: 'Date', pay_for: 'For', pay_amount: 'Amount', pay_status: 'Status', pay_receipt: 'Receipt',
    pay_p_subscription: 'Monthly plan', pay_p_consultation_fee: 'Consultation fee', pay_p_nurse_home_visit: 'Nurse home visit', pay_p_appointment_reschedule: 'Appointment change fee',
    pay_s_successful: 'Paid', pay_s_pending: 'Waiting for approval on your phone', pay_s_failed: 'Failed', pay_s_expired: 'Expired', pay_s_cancelled: 'Cancelled',
    pay_receipt_title: 'Payment receipt', pay_receipt_no: 'Receipt number', pay_paid_to: 'Paid to', pay_payer: 'Paid by', pay_method: 'Method', pay_mtn: 'MTN Mobile Money', pay_orange: 'Orange Money',
    pay_mtn_ref: 'Operator transaction ID', pay_print: 'Print or save as PDF', pay_footer: 'Healthy Future Africa · Chenfor Junction, Mile 1, Limbe, Cameroon · healthyfutureafrica@gmail.com',
    pay_help: 'A problem with a payment? Open Help & support and choose "Payments & plans".'
  });
  Object.assign(T.fr, {
    pay_nav: 'Paiements et reçus', pay_title: 'Paiements et reçus', pay_intro: 'Chaque paiement Mobile Money lancé dans HFA SilverStrong, avec un reçu pour chaque paiement réussi.',
    pay_none: 'Aucun paiement pour le moment.', pay_date: 'Date', pay_for: 'Objet', pay_amount: 'Montant', pay_status: 'Statut', pay_receipt: 'Reçu',
    pay_p_subscription: 'Forfait mensuel', pay_p_consultation_fee: 'Frais de consultation', pay_p_nurse_home_visit: 'Visite infirmière à domicile', pay_p_appointment_reschedule: 'Frais de changement de rendez-vous',
    pay_s_successful: 'Payé', pay_s_pending: 'En attente d’approbation sur votre téléphone', pay_s_failed: 'Échoué', pay_s_expired: 'Expiré', pay_s_cancelled: 'Annulé',
    pay_receipt_title: 'Reçu de paiement', pay_receipt_no: 'Numéro de reçu', pay_paid_to: 'Payé à', pay_payer: 'Payé par', pay_method: 'Moyen', pay_mtn: 'MTN Mobile Money', pay_orange: 'Orange Money',
    pay_mtn_ref: 'Référence de transaction de l’opérateur', pay_print: 'Imprimer ou enregistrer en PDF', pay_footer: 'Healthy Future Africa · Chenfor Junction, Mile 1, Limbe, Cameroun · healthyfutureafrica@gmail.com',
    pay_help: 'Un problème de paiement ? Ouvrez Aide & support et choisissez « Paiements & forfaits ».'
  });
  let paymentsCache = [];
  const payAmount = p => `${Number(p.amount).toLocaleString(LANG === 'fr' ? 'fr-FR' : 'en-US')} ${esc(p.currency)}`;
  const payFor = p => { const key = 'pay_p_' + p.purpose; const label = t(key) !== key ? t(key) : p.purpose; const target = p.targetId && G(p.targetId); return target ? `${label} — ${target.name}` : p.purpose === 'subscription' && typeof getTierName === 'function' ? `${label} — ${getTierName(p.targetId)}` : label; };
  const payStatus = p => { const key = 'pay_s_' + p.status; return t(key) !== key ? t(key) : p.status; };
  async function renderPayments(pc) {
    $('tbt').textContent = t('pay_title');
    pc.innerHTML = `<div class="page"><div class="ph"><h2>${esc(t('pay_title'))}</h2><p>${esc(t('pay_intro'))}</p></div><div class="card" id="pay-box"><p class="mu sm">…</p></div><p class="mu sm mt8">${esc(t('pay_help'))}</p></div>`;
    if (!online()) { $('pay-box').innerHTML = `<p class="mu sm">${esc(t('accounts_unavailable_body'))}</p>`; return; }
    try {
      paymentsCache = (await apiRequest('/api/v1/payments')).data.payments || [];
      const box = $('pay-box'); if (!box) return;
      box.innerHTML = paymentsCache.length ? `<div class="tw"><table><thead><tr><th>${esc(t('pay_date'))}</th><th>${esc(t('pay_for'))}</th><th>${esc(t('pay_amount'))}</th><th>${esc(t('pay_status'))}</th><th>${esc(t('pay_receipt'))}</th></tr></thead><tbody>${paymentsCache.map(p => `<tr>
        <td class="mu sm" style="white-space:nowrap">${esc(when(p.completedAt || p.createdAt))}</td><td class="sm">${esc(payFor(p))}</td><td class="sm bo" style="white-space:nowrap">${payAmount(p)}</td>
        <td><span class="badge ${p.status === 'successful' ? 'bsu' : p.status === 'pending' ? 'bwa' : 'bda'}">${esc(payStatus(p))}</span></td>
        <td>${p.status === 'successful' ? `<button type="button" class="btn bs bsm" data-novalidate onclick="HFACarePlus.showReceipt('${esc(p.id)}')">${esc(t('pay_receipt'))}</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : `<p class="mu sm">${esc(t('pay_none'))}</p>`;
    } catch (error) { fail($('pay-box'), error); }
  }
  function showReceipt(id) {
    const p = paymentsCache.find(item => item.id === id); if (!p) return;
    const row = (label, value) => `<tr><th style="text-align:left;padding:6px 12px 6px 0;font-weight:600;white-space:nowrap">${esc(label)}</th><td style="padding:6px 0">${value}</td></tr>`;
    openMo(`<div class="mh"><div class="mt2">${esc(t('pay_receipt_title'))}</div><button class="mc pc-noprint" onclick="closeMo()">${IC.x}</button></div>
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px"><img src="assets/hfa-logo.svg" alt="" style="height:38px"><div><div class="bo">HFA SilverStrong</div><div class="mu sm">Healthy Future Africa</div></div></div>
      <table style="width:100%;border-collapse:collapse;font-size:.88rem">
        ${row(t('pay_receipt_no'), `<code>${esc(p.id)}</code>`)}${row(t('pay_date'), esc(when(p.completedAt || p.createdAt)))}
        ${row(t('pay_payer'), `${esc(CU.name)} · <code>${esc(CU.hfaId || '')}</code>`)}${row(t('pay_for'), esc(payFor(p)))}
        ${row(t('pay_amount'), `<strong>${payAmount(p)}</strong>`)}${row(t('pay_method'), esc(t(p.provider === 'orange_money' ? 'pay_orange' : 'pay_mtn')))}
        ${p.financialTransactionId ? row(t('pay_mtn_ref'), `<code>${esc(p.financialTransactionId)}</code>`) : ''}${row(t('pay_status'), esc(payStatus(p)))}
      </table><p class="mu sm mt18">${esc(t('pay_footer'))}</p>
      <div class="mf pc-noprint"><button class="btn bs" onclick="closeMo()">${esc(t('close'))}</button><button class="btn bp" data-novalidate id="pay-print">${esc(t('pay_print'))}</button></div>`);
    $('pay-print').addEventListener('click', () => {
      document.body.classList.add('pc-printing');
      window.addEventListener('afterprint', () => document.body.classList.remove('pc-printing'), { once: true });
      window.print();
    });
  }

  // ───── Family accounts (guardians manage family members' care) ─────
  Object.assign(T.en, {
    fam_nav: 'My family', fam_title: 'My family', fam_intro: 'Add your children, an elderly parent or other relatives (up to {max}) and manage their care from your account: book consultations, keep their health records and follow their treatment. They are covered by your plan and need no phone or password of their own.',
    fam_add: 'Add a family member', fam_name: 'Full name', fam_relationship: 'Relationship', fam_dob: 'Date of birth', fam_gender: 'Sex', fam_save: 'Add to my family', fam_added: '{name} was added to your family.',
    fam_r_child: 'Child', fam_r_parent: 'Parent', fam_r_spouse: 'Spouse or partner', fam_r_sibling: 'Brother or sister', fam_r_grandparent: 'Grandparent', fam_r_other: 'Other relative',
    fam_g_female: 'Female', fam_g_male: 'Male', fam_g_other: 'Other', fam_choose: 'Choose…', fam_none: 'No family members yet.', fam_age: '{n} years', fam_age_months: '{n} months',
    fam_manage: 'Manage care', fam_remove: 'Remove', fam_remove_confirm: 'Remove {name} from your family? Their account closes; their health records are kept as the law requires.',
    fam_profile_due: 'Health profile to complete', fam_full: 'Your family already has {max} members.',
    fam_banner: 'You are managing care for {name} ({relationship}). Everything you do here is for them and is recorded under your name.', fam_return: 'Return to my account',
    fam_switching: 'Opening {name}’s care…'
  });
  Object.assign(T.fr, {
    fam_nav: 'Ma famille', fam_title: 'Ma famille', fam_intro: 'Ajoutez vos enfants, un parent âgé ou d’autres proches (jusqu’à {max}) et gérez leurs soins depuis votre compte : réservez des consultations, gardez leur dossier de santé et suivez leur traitement. Ils sont couverts par votre forfait et n’ont besoin ni de téléphone ni de mot de passe.',
    fam_add: 'Ajouter un membre de la famille', fam_name: 'Nom complet', fam_relationship: 'Lien de parenté', fam_dob: 'Date de naissance', fam_gender: 'Sexe', fam_save: 'Ajouter à ma famille', fam_added: '{name} a été ajouté(e) à votre famille.',
    fam_r_child: 'Enfant', fam_r_parent: 'Parent', fam_r_spouse: 'Conjoint(e)', fam_r_sibling: 'Frère ou sœur', fam_r_grandparent: 'Grand-parent', fam_r_other: 'Autre proche',
    fam_g_female: 'Féminin', fam_g_male: 'Masculin', fam_g_other: 'Autre', fam_choose: 'Choisir…', fam_none: 'Aucun membre de la famille pour le moment.', fam_age: '{n} ans', fam_age_months: '{n} mois',
    fam_manage: 'Gérer ses soins', fam_remove: 'Retirer', fam_remove_confirm: 'Retirer {name} de votre famille ? Son compte est fermé ; son dossier de santé est conservé comme la loi l’exige.',
    fam_profile_due: 'Profil de santé à compléter', fam_full: 'Votre famille compte déjà {max} membres.',
    fam_banner: 'Vous gérez les soins de {name} ({relationship}). Tout ce que vous faites ici est pour cette personne et est enregistré à votre nom.', fam_return: 'Revenir à mon compte',
    fam_switching: 'Ouverture des soins de {name}…'
  });
  const RELATIONSHIPS = ['child', 'parent', 'spouse', 'sibling', 'grandparent', 'other'];
  const ageOf = dob => { const birth = new Date(`${dob}T00:00:00Z`), now = new Date(); let months = (now.getUTCFullYear() - birth.getUTCFullYear()) * 12 + now.getUTCMonth() - birth.getUTCMonth() - (now.getUTCDate() < birth.getUTCDate() ? 1 : 0); return months < 24 ? tf('fam_age_months', { n: Math.max(months, 0) }) : tf('fam_age', { n: Math.floor(months / 12) }); };
  async function renderFamily(pc, message = '') {
    $('tbt').textContent = t('fam_title');
    pc.innerHTML = `<div class="page"><div class="ph"><h2>${esc(t('fam_title'))}</h2><p>${esc(tf('fam_intro', { max: 4 }))}</p></div><div id="fam-msg" role="status">${message}</div><div class="card mb18" id="fam-list"><p class="mu sm">…</p></div><div class="card" id="fam-add"></div></div>`;
    if (!online()) { $('fam-list').innerHTML = `<p class="mu sm">${esc(t('accounts_unavailable_body'))}</p>`; return; }
    let data;
    try { data = (await apiRequest('/api/v1/family')).data; } catch (error) { fail($('fam-list'), error); return; }
    if (!$('fam-list')) return;
    $('fam-list').innerHTML = data.members.length ? data.members.map(member => `<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 0;border-bottom:1px solid var(--bd)">
        <div class="av" style="width:38px;height:38px">${esc((member.name.match(/\b\p{L}/gu) || []).slice(0, 2).join('').toUpperCase())}</div>
        <div style="flex:1;min-width:180px"><div class="bo">${esc(member.name)}</div><div class="mu sm">${esc(t('fam_r_' + member.relationship))} · ${esc(ageOf(member.dateOfBirth))} · <code class="code-chip">${esc(member.hfaId)}</code></div>
          ${member.onboardingRequired ? `<span class="badge bwa" style="margin-top:4px">${esc(t('fam_profile_due'))}</span>` : ''}</div>
        <button type="button" class="btn bp bsm" data-novalidate onclick="HFACarePlus.manageFamily('${esc(member.id)}','${esc(member.name).replace(/'/g, '&#39;')}')">${esc(t('fam_manage'))}</button>
        <button type="button" class="btn bgh bsm" data-novalidate onclick="HFACarePlus.removeFamily('${esc(member.id)}','${esc(member.name).replace(/'/g, '&#39;')}')">${esc(t('fam_remove'))}</button></div>`).join('')
      : `<p class="mu sm">${esc(t('fam_none'))}</p>`;
    const today = new Date().toISOString().slice(0, 10);
    $('fam-add').innerHTML = data.members.length >= data.max ? `<p class="mu sm">${esc(tf('fam_full', { max: data.max }))}</p>` : `<div class="ct mb12">${esc(t('fam_add'))}</div>
      <div class="fg"><label class="fl" for="fam-name">${esc(t('fam_name'))}</label><input class="fc" id="fam-name" data-v="name" maxlength="120" required></div>
      <div class="fr"><div class="fg"><label class="fl" for="fam-rel">${esc(t('fam_relationship'))}</label><select class="fc" id="fam-rel" required><option value="">${esc(t('fam_choose'))}</option>${RELATIONSHIPS.map(value => `<option value="${value}">${esc(t('fam_r_' + value))}</option>`).join('')}</select></div>
        <div class="fg"><label class="fl" for="fam-dob">${esc(t('fam_dob'))}</label><input class="fc" id="fam-dob" type="date" max="${today}" min="1900-01-01" required></div></div>
      <div class="fg"><label class="fl" for="fam-gender">${esc(t('fam_gender'))}</label><select class="fc" id="fam-gender" style="max-width:220px"><option value="">${esc(t('fam_choose'))}</option>${['female', 'male', 'other'].map(value => `<option value="${value}">${esc(t('fam_g_' + value))}</option>`).join('')}</select></div>
      <div id="fam-add-msg"></div><button type="button" class="btn bp" id="fam-save">${esc(t('fam_save'))}</button>`;
    $('fam-save')?.addEventListener('click', async () => {
      const body = { name: $('fam-name').value.trim(), relationship: $('fam-rel').value, dateOfBirth: $('fam-dob').value, ...($('fam-gender').value ? { gender: $('fam-gender').value } : {}) };
      if (!body.name || !body.relationship || !body.dateOfBirth) return;
      try {
        const member = (await apiRequest('/api/v1/family', 'POST', body)).data.member;
        if (typeof log === 'function') log('ADD_FAMILY_MEMBER', 'Family');
        renderFamily(pc, `<div class="alt ao mb18">${esc(tf('fam_added', { name: member.name }))}</div>`);
      } catch (error) { fail($('fam-add-msg'), error); }
    });
  }
  // Switch the whole app to a family member (or back), then reload their records.
  async function switchTo(request) {
    const data = await apiRequest(request.path, 'POST', {});
    installBackendSession(data);
    if (window.HFAClinicalSync?.restart) await window.HFAClinicalSync.restart().catch(() => {});
    CP = 'dashboard'; goApp();
  }
  async function manageFamily(id, name) {
    const msg = $('fam-msg'); if (msg) msg.innerHTML = `<div class="alt ai mb18">${esc(tf('fam_switching', { name }))}</div>`;
    try { await switchTo({ path: `/api/v1/family/${encodeURIComponent(id)}/switch` }); } catch (error) { fail(msg, error); }
  }
  async function returnToGuardian() {
    try { await switchTo({ path: '/api/v1/family/return' }); }
    catch (error) { alert(error.message); window.HFA_GUARDIAN = null; doLogout(); }
  }
  async function removeFamily(id, name) {
    if (!window.confirm(tf('fam_remove_confirm', { name }))) return;
    try { await apiRequest(`/api/v1/family/${encodeURIComponent(id)}`, 'DELETE'); renderFamily($('pgc')); } catch (error) { fail($('fam-msg'), error); }
  }
  // While a guardian manages a family member: a banner on every page, and family management hidden.
  const originalRenderPage = window.renderPage;
  if (typeof originalRenderPage === 'function') window.renderPage = (...args) => {
    const result = originalRenderPage(...args);
    if (window.HFA_GUARDIAN && CU && !document.getElementById('fam-banner')) {
      const host = $('pgc')?.querySelector('.page') || $('pgc');
      host?.insertAdjacentHTML('afterbegin', `<div class="alt ai mb18" id="fam-banner" role="status" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span style="flex:1">👪 ${esc(tf('fam_banner', { name: CU.name, relationship: t('fam_r_' + (CU.relationship || 'other')) }))}</span><button type="button" class="btn bp bsm" data-novalidate onclick="HFACarePlus.returnToGuardian()">${esc(t('fam_return'))}</button></div>`);
    }
    return result;
  };
  const originalBuildSidebar = window.buildSidebar;
  if (typeof originalBuildSidebar === 'function') window.buildSidebar = (...args) => {
    const result = originalBuildSidebar(...args);
    if (window.HFA_GUARDIAN || CU?.guardianId) document.getElementById('ni-my-family')?.remove();
    return result;
  };

  // Menus and pages
  const addNav = (role, item) => { const section = NAV[role]?.[0]; if (section && !section.items.some(entry => entry.id === item.id)) section.items.push(item); };
  addNav('patient', { id: 'my-readings', l: () => t('vr_nav'), i: 'heart' });
  addNav('doctor', { id: 'home-readings', l: () => t('vr_staff_nav'), i: 'heart' });
  addNav('nurse', { id: 'home-readings', l: () => t('vr_staff_nav'), i: 'heart' });
  addNav('patient', { id: 'med-reminders', l: () => t('mr_nav'), i: 'clip' });
  addNav('patient', { id: 'my-payments', l: () => t('pay_nav'), i: 'file' });
  addNav('patient', { id: 'my-family', l: () => t('fam_nav'), i: 'user' });
  PAGES['my-family'] = ['patient'];
  PAGE_RENDERERS['my-family'] = pc => renderFamily(pc);
  PAGES['my-payments'] = ['patient'];
  PAGE_RENDERERS['my-payments'] = pc => renderPayments(pc);
  PAGES['med-reminders'] = ['patient'];
  PAGE_RENDERERS['med-reminders'] = pc => renderMedReminders(pc);
  PAGES['my-readings'] = ['patient'];
  PAGES['home-readings'] = ['doctor', 'nurse'];
  PAGE_RENDERERS['my-readings'] = pc => renderMyReadings(pc);
  PAGE_RENDERERS['home-readings'] = renderStaffReadings;

  window.HFACarePlus = { handles, renderPage, paintSlots, showReadings, markTaken, allowAlerts, checkDoses, showReceipt, manageFamily, returnToGuardian, removeFamily };
})();
