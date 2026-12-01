// Real voice and video consultations inside the existing call screens (#vc video, #voc voice).
// WebRTC connects the two devices directly and encrypted; the HFA server only relays the connection messages for
// the booked appointment (backend/calls.js). Audio first and low-resolution video (320×240, 15 fps, ~250 kbit/s)
// so calls hold up on 3G; if the camera is refused the call continues with audio.
// How the connection is set up, so both can join in any order, reload, or lose the network and still meet:
// - The clinician always makes the offers; the patient answers.
// - Every connection attempt has its own id ("g"), and each message says which attempt it is for ("to"). Messages
//   left over from an earlier attempt are ignored instead of breaking the new one.
// - Messages are sent one after another, in order; connection details that arrive early wait until they can be used.
// - When the connection drops (common on mobile networks), it is restarted automatically after a few seconds.
(function () {
  const FAST_POLL_MS = 1000, SLOW_POLL_MS = 3000, VIDEO_MAX_BITRATE = 250000, RESTART_AFTER_MS = 5000;

  Object.assign(T.en, {
    call_connecting: 'Connecting…', call_waiting: 'Waiting for {name} to join', call_connected: 'Connected', call_reconnecting: 'Connection lost. Reconnecting…',
    call_left: '{name} has left the call', call_no_mic: 'Microphone access is needed for a consultation. Allow it in your browser and try again.',
    call_no_camera: 'Camera unavailable: continuing with audio only.', call_unsupported: 'This browser cannot make calls. Use a recent Chrome, Firefox, Safari or Edge.',
    call_not_allowed: 'You can join this call only during the booked appointment time.'
  });
  Object.assign(T.fr, {
    call_connecting: 'Connexion…', call_waiting: 'En attente de {name}', call_connected: 'Connecté', call_reconnecting: 'Connexion perdue. Reconnexion…',
    call_left: '{name} a quitté l’appel', call_no_mic: 'L’accès au micro est nécessaire pour une consultation. Autorisez-le dans votre navigateur et réessayez.',
    call_no_camera: 'Caméra indisponible : l’appel continue en audio.', call_unsupported: 'Ce navigateur ne peut pas passer d’appels. Utilisez un Chrome, Firefox, Safari ou Edge récent.',
    call_not_allowed: 'Vous pouvez rejoindre cet appel uniquement pendant l’heure du rendez-vous.'
  });

  let call = null;
  const fmt = (key, values = {}) => Object.entries(values).reduce((text, [name, value]) => text.replace(`{${name}}`, value), t(key));
  const newId = () => Math.random().toString(36).slice(2, 10);
  const plain = description => ({ type: description.type, sdp: description.sdp });

  // Real media elements inside the existing screens.
  function mount() {
    if (document.getElementById('vc-remote')) return;
    document.querySelector('#vc .vca')?.insertAdjacentHTML('afterbegin', '<video id="vc-remote" class="hid" autoplay playsinline style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000"></video>');
    document.querySelector('#vc .vcs')?.insertAdjacentHTML('afterbegin', '<video id="vc-local" class="hid" autoplay playsinline muted style="width:100%;height:100%;object-fit:cover;border-radius:inherit"></video>');
    document.querySelector('#vc .vcr')?.insertAdjacentHTML('beforeend', '<div class="vct" id="vc-state" role="status" aria-live="polite"></div>');
    document.querySelector('#voc')?.insertAdjacentHTML('beforeend', '<audio id="vo-remote" autoplay></audio>');
    const vca = document.querySelector('#vc .vca'); if (vca && getComputedStyle(vca).position === 'static') vca.style.position = 'relative';
    const vcr = document.querySelector('#vc .vcr'); if (vcr) { vcr.style.position = 'relative'; vcr.style.zIndex = '1'; }
  }

  function status(key, values) {
    if (!call) return;
    const text = fmt(key, values);
    const video = document.getElementById('vc-state'), voice = document.getElementById('vo-status');
    if (call.mode === 'video' && video) video.textContent = text;
    if (call.mode === 'voice' && voice) voice.textContent = text;
  }

  /** Sends one message, after the ones before it (order matters), tagged with this attempt and the other side's. */
  function send(type, payload) {
    const current = call;
    if (!current) return Promise.resolve();
    const body = { to: current.peerId, type, data: { g: current.gen, to: current.peerGen || null, ...(payload === undefined ? {} : { d: payload }) } };
    current.chain = current.chain
      .then(() => apiRequest(`/api/v1/calls/${encodeURIComponent(current.appointmentId)}/signals`, 'POST', body, 15000))
      .catch(error => { if (error.status === 403 && call === current) { status('call_not_allowed'); stop(false); } });
    return current.chain;
  }

  async function start(appointmentId, mode, peerId) {
    stop(false);
    mount();
    const peer = G(peerId);
    call = { appointmentId, mode, peerId, peerName: peer?.name || '', after: 0, polite: CU.role === 'patient', stopped: false, connected: false,
      gen: newId(), peerGen: null, chain: Promise.resolve(), pending: [], early: {}, restartTimer: null };
    const current = call;
    status('call_connecting');
    if (!window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) { status('call_unsupported'); return; }
    current.iceServers = [{ urls: ['stun:stun.l.google.com:19302'] }];
    try { current.iceServers = (await apiRequest('/api/v1/calls/ice')).data.iceServers; } catch (error) { /* keep the public STUN server */ }
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    try {
      current.local = await navigator.mediaDevices.getUserMedia({ audio, video: mode === 'video' ? { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 15, max: 15 }, facingMode: 'user' } : false });
    } catch (error) {
      if (mode !== 'video') { status('call_no_mic'); return; }
      try { current.local = await navigator.mediaDevices.getUserMedia({ audio }); status('call_no_camera'); }
      catch (audioError) { status('call_no_mic'); return; }
    }
    if (call !== current || current.stopped) { current.local?.getTracks().forEach(track => track.stop()); return; }
    const localVideo = document.getElementById('vc-local');
    if (localVideo && current.local.getVideoTracks().length) { localVideo.srcObject = current.local; localVideo.classList.remove('hid'); }
    connect();
    send('hello');
    if (!current.polite) offer(false);
    if (!current.connected) status('call_waiting', { name: current.peerName });
    poll();
  }

  /** A new connection for the current call (at the start, and when the other side starts again). */
  function connect() {
    const current = call;
    if (current.restartTimer) clearTimeout(current.restartTimer);
    current.pc?.close();
    const pc = current.pc = new RTCPeerConnection({ iceServers: current.iceServers });
    current.pending = []; current.connected = false;
    current.local.getTracks().forEach(track => pc.addTrack(track, current.local));
    pc.ontrack = event => {
      if (current.pc !== pc) return;
      const stream = event.streams[0];
      if (current.mode === 'video') { const remote = document.getElementById('vc-remote'); remote.srcObject = stream; if (stream.getVideoTracks().length) remote.classList.remove('hid'); }
      const audioOut = document.getElementById('vo-remote'); if (current.mode === 'voice' && audioOut) audioOut.srcObject = stream;
    };
    pc.onicecandidate = event => { if (event.candidate && call === current && current.pc === pc) send('candidate', event.candidate.toJSON()); };
    pc.onconnectionstatechange = () => {
      if (call !== current || current.pc !== pc) return;
      if (current.restartTimer) { clearTimeout(current.restartTimer); current.restartTimer = null; }
      if (pc.connectionState === 'connected') {
        current.connected = true; status('call_connected');
        for (const sender of pc.getSenders()) if (sender.track?.kind === 'video') {
          const parameters = sender.getParameters(); parameters.encodings = parameters.encodings?.length ? parameters.encodings : [{}];
          parameters.encodings[0].maxBitrate = VIDEO_MAX_BITRATE; sender.setParameters(parameters).catch(() => {});
        }
      } else if (['disconnected', 'failed'].includes(pc.connectionState)) {
        status('call_reconnecting');
        // Phones drop and switch networks: if the link does not come back by itself, restart it, and keep trying.
        const retry = delay => {
          current.restartTimer = setTimeout(() => {
            if (call !== current || current.pc !== pc || pc.connectionState === 'connected') return;
            if (current.polite) send('hello'); // the patient asks the clinician to reconnect
            else offer(true);
            retry(2 * RESTART_AFTER_MS);
          }, delay);
        };
        retry(pc.connectionState === 'failed' ? 0 : RESTART_AFTER_MS);
      }
    };
  }

  /** The clinician's offer: a new one, or the one still waiting for an answer, sent again. */
  async function offer(restart) {
    const current = call, pc = current?.pc;
    if (!pc || current.polite) return;
    try {
      if (pc.signalingState !== 'have-local-offer') await pc.setLocalDescription(restart ? await pc.createOffer({ iceRestart: true }) : undefined);
      if (call === current && current.pc === pc) await send('offer', plain(pc.localDescription));
    } catch (error) { /* the next hello or restart tries again */ }
  }

  /** Starts using the other side's attempt `gen`, with any connection details that arrived for it early. */
  function adopt(gen) {
    if (call.peerGen === gen) return;
    call.peerGen = gen;
    call.pending.push(...(call.early[gen] || []));
    call.early = {};
  }

  async function addPending(pc) {
    const list = call.pending; call.pending = [];
    for (const candidate of list) { try { await pc.addIceCandidate(candidate); } catch (error) { /* outdated detail */ } }
  }

  async function handle(signal) {
    const message = signal.data && typeof signal.data === 'object' ? signal.data : {};
    if (!call?.pc || !message.g) return;
    if (message.to && message.to !== call.gen) return; // meant for an earlier attempt of ours
    const { type } = signal, data = message.d;

    if (type === 'hello') {
      if (call.polite) return; // the clinician's offer follows
      if (call.peerGen && message.g !== call.peerGen) { // the patient started again: start a new connection for them
        call.gen = newId(); connect(); adopt(message.g); await offer(false); return;
      }
      adopt(message.g);
      await offer(!!call.pc.remoteDescription && call.pc.signalingState === 'stable'); // first offer, or a restart the patient asked for
      return;
    }
    if (type === 'bye') { if (message.g === call.peerGen) { status('call_left', { name: call.peerName }); call.connected = false; } return; }
    if (type === 'candidate') {
      if (message.g !== call.peerGen) { (call.early[message.g] = call.early[message.g] || []).push(data); return; }
      if (!call.pc.remoteDescription) { call.pending.push(data); return; }
      try { await call.pc.addIceCandidate(data); } catch (error) { /* outdated detail */ }
      return;
    }
    if (type === 'offer' && call.polite) {
      if (message.g !== call.peerGen) { if (call.peerGen || call.pc.remoteDescription) connect(); adopt(message.g); } // the clinician started again
      else if (call.pc.remoteDescription?.sdp === data?.sdp) return; // the same offer, sent again
      const pc = call.pc;
      try {
        await pc.setRemoteDescription(data);
        await addPending(pc);
        await pc.setLocalDescription();
        await send('answer', plain(pc.localDescription));
      } catch (error) { /* the next offer recovers */ }
      return;
    }
    if (type === 'answer' && !call.polite) {
      const pc = call.pc;
      if (pc.signalingState !== 'have-local-offer') return; // already answered
      adopt(message.g);
      try { await pc.setRemoteDescription(data); await addPending(pc); } catch (error) { /* a restart recovers */ }
    }
  }

  async function poll() {
    const current = call;
    while (current === call && !current.stopped) {
      try {
        const { signals } = (await apiRequest(`/api/v1/calls/${encodeURIComponent(current.appointmentId)}/signals?after=${current.after}`)).data;
        for (const signal of signals) { current.after = Math.max(current.after, signal.seq); if (signal.from === current.peerId && current === call) await handle(signal); }
      } catch (error) { if (error.status === 403) { status('call_not_allowed'); stop(false); return; } }
      await new Promise(resolve => setTimeout(resolve, current.connected ? SLOW_POLL_MS : FAST_POLL_MS));
    }
  }

  function stop(sayBye = true) {
    if (!call) return;
    const ending = call;
    if (sayBye) send('bye');
    ending.stopped = true;
    if (ending.restartTimer) clearTimeout(ending.restartTimer);
    ending.pc?.close();
    ending.local?.getTracks().forEach(track => track.stop());
    for (const id of ['vc-remote', 'vc-local']) { const element = document.getElementById(id); if (element) { element.srcObject = null; element.classList.add('hid'); } }
    const audioOut = document.getElementById('vo-remote'); if (audioOut) audioOut.srcObject = null;
    const state = document.getElementById('vc-state'); if (state) state.textContent = '';
    call = null;
  }

  const setMic = on => call?.local?.getAudioTracks().forEach(track => { track.enabled = on; });
  const setCamera = on => call?.local?.getVideoTracks().forEach(track => { track.enabled = on; });
  const setSpeaker = on => { const audioOut = document.getElementById('vo-remote'); if (audioOut) audioOut.muted = !on; const remote = document.getElementById('vc-remote'); if (remote) remote.muted = !on; };

  // Connect the existing screens to real media: the screens keep their look, the buttons now act on the call.
  const wrap = (name, after) => { const original = window[name]; if (typeof original === 'function') window[name] = (...args) => { const result = original(...args); after(...args); return result; }; };
  wrap('startVC', (contactId, appointmentId) => { if (!document.getElementById('vc')?.classList.contains('hid')) start(appointmentId, 'video', contactId); });
  wrap('startVoiceCall', (contactId, appointmentId) => { if (!document.getElementById('voc')?.classList.contains('hid')) start(appointmentId, 'voice', contactId); });
  wrap('endCall', () => stop(true));
  wrap('endVoiceCall', () => stop(true));
  wrap('togMute', () => setMic(!MUT));
  wrap('togVid', () => setCamera(!VIDOFF));
  wrap('togVoiceMute', () => setMic(!VOICE_MUT));
  wrap('togSpeaker', () => setSpeaker(VOICE_SPK));
  window.addEventListener('pagehide', () => stop(true));

  window.HFACall = { start, stop, active: () => !!call };
})();
