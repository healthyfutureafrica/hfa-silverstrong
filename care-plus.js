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
  function renderPage(page, pc) {
    if (!online()) { pc.innerHTML = `<div class="page"><div class="card"><p class="mu">${esc(t('accounts_unavailable_body'))}</p></div></div>`; return; }
    ({ 'doctor-hours': renderHours })[page](pc);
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

  window.HFACarePlus = { handles, renderPage, paintSlots };
})();
