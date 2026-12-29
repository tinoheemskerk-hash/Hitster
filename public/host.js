/* Centraal scherm (tv of tablet) van Hitster Bingo. */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LS = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* geen opslag */ } },
  };

  let room = LS.get('hb.room'); // { code, token }
  let state = null, es = null, offset = 0;
  let gameBuilt = false, lastSig = '', lastSpinN = 0, playedKey = '', resongCount = 0, showCheat = false;
  let wheel = null, tickerTimer = null, newestCard = null;

  const serverNow = () => Date.now() + offset;
  const playerOf = (id) => state.players.find((p) => p.id === id);

  async function api(path, body) {
    const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Er ging iets mis');
    return j;
  }
  function toast(msg, ms = 3500) {
    const el = document.createElement('div');
    el.className = 'toast'; el.textContent = msg; document.body.appendChild(el);
    setTimeout(() => el.remove(), ms);
  }
  async function act(type, extra = {}) {
    try { await api(`/api/rooms/${room.code}/action`, { role: 'host', token: room.token, type, ...extra }); } catch (e) { toast(e.message); }
  }

  // ---------- verbinding ----------
  async function ensureRoom() {
    if (room) {
      try { await api(`/api/rooms/${room.code}`); return; } catch { room = null; }
    }
    room = await api('/api/rooms', {});
    LS.set('hb.room', room);
  }
  function connect() {
    if (es) es.close();
    es = new EventSource(`/api/rooms/${room.code}/events?role=host&token=${room.token}`);
    es.addEventListener('state', (e) => {
      state = JSON.parse(e.data);
      offset = state.now - Date.now();
      render();
    });
    es.onerror = () => { /* EventSource probeert zelf opnieuw */ };
  }

  // ---------- weergave ----------
  function render() {
    renderHeader();
    if (state.phase === 'lobby') { gameBuilt = false; lastSig = ''; renderLobby(); }
    else if (state.phase === 'finished' && !(state.turn)) renderWinner();
    else { buildGame(); renderGame(); }
    renderControls();
    handleAudio();
  }

  function joinUrl() { return location.origin; }
  function renderHeader() {
    $('#joinInfo').innerHTML = `Ga op je telefoon naar <b>${esc(location.host)}/play.html</b><br>Code <span class="code">${state.code}</span>`;
  }
  Music.onChange((i) => {
    const el = $('#musicStatus'); el.textContent = i.text; el.className = i.kind;
    if (state && state.phase === 'lobby') renderLobby(true);
  });

  // ----- lobby -----
  function renderLobby(soft) {
    const main = $('#main');
    if (soft && $('#cid') && document.activeElement === $('#cid')) return; // niet storen tijdens typen
    const mi = Music.info();
    const players = state.players;
    main.innerHTML = `
      <div class="lobby">
        <div>
          <div class="bigcode">
            <div class="label">Ga naar <b>${esc(location.host)}/play.html</b> en vul deze code in</div>
            <div class="code">${state.code}</div>
          </div>
          <div class="setup" id="setup"></div>
        </div>
        <div class="teams">
          <h2>Teams (${players.length}/8)</h2>
          <div class="teamlist">
            ${players.length ? players.map((p) => `<div class="teamchip" style="--c:${p.color}"><span>${esc(p.name)}</span><button class="x" data-kick="${p.id}" title="Verwijderen">✕</button></div>`).join('') : '<div class="empty">Wachten op teams…</div>'}
          </div>
        </div>
      </div>`;
    main.querySelectorAll('[data-kick]').forEach((b) => b.addEventListener('click', () => act('kick', { pid: b.dataset.kick })));
    renderSetup(mi);
  }

  function renderSetup(mi) {
    const el = $('#setup');
    if (!el) return;
    if (Music.mode === 'spotify' && mi.kind === 'ok') {
      el.innerHTML = `<h2>Muziek</h2><div>Spotify is verbonden. De muziek speelt op dit apparaat.</div><div class="row"><button class="btn" id="musReset">Andere muziekinstelling</button></div>`;
    } else if (Music.mode === 'silent') {
      el.innerHTML = `<h2>Muziek</h2><div>Testmodus: er is geen geluid. Druk tijdens het spel op de toets <b>S</b> om het nummer te zien.</div><div class="row"><button class="btn" id="musReset">Toch Spotify gebruiken</button></div>`;
    } else if (Music.mode === 'spotify') {
      el.innerHTML = `<h2>Muziek</h2><div>${esc(mi.text)}</div><div class="row"><button class="btn" id="musLogin">Opnieuw aanmelden bij Spotify</button><button class="btn" id="musReset">Andere instelling</button></div>`;
    } else {
      el.innerHTML = `
        <h2>Muziek instellen</h2>
        <label for="cid">Spotify Client ID</label>
        <input id="cid" value="${esc(Music.clientId())}" placeholder="plak hier je Client ID" autocomplete="off">
        <div class="row"><button class="btn" id="musLogin">Verbind Spotify</button><button class="btn" id="musSilent">Zonder muziek testen</button></div>
        <p class="hint">Maak gratis een app op developer.spotify.com/dashboard en zet bij <i>Redirect URIs</i> exact:<br><code>${esc(Music.redirectUri())}</code><br>Kies bij de API's <i>Web Playback SDK</i>. De host heeft Spotify Premium nodig.</p>`;
    }
    const login = $('#musLogin'); if (login) login.addEventListener('click', async () => {
      const input = $('#cid'); const id = input ? input.value : Music.clientId();
      try { Music.activate(); await Music.login(id); } catch (e) { toast(e.message); }
    });
    const sil = $('#musSilent'); if (sil) sil.addEventListener('click', () => { Music.useSilent(); renderLobby(); });
    const rst = $('#musReset'); if (rst) rst.addEventListener('click', () => { Music.reset(); renderLobby(); });
  }

  // ----- winnaar -----
  function renderWinner() {
    const w = playerOf(state.winner);
    $('#main').innerHTML = `<div class="winner" style="--c:${w ? w.color : '#fff'}"><div class="trophy">🏆</div><h1>${w ? esc(w.name) : 'Winnaar'}</h1><p>${state.winnerReason === 'bingo' ? 'heeft bingo!' : 'heeft de tijdlijn vol!'}</p></div>`;
  }

  // ----- spel -----
  function buildGame() {
    if (gameBuilt) return;
    gameBuilt = true; lastSig = '';
    $('#main').innerHTML = `
      <div class="game">
        <div class="stage">
          <div class="top-stage">
            <div class="wheelbox"><div class="pointer"></div><canvas id="wheel"></canvas></div>
            <div class="status" id="status"></div>
          </div>
          <div class="panel"><h3 id="tlTitle">Tijdlijn</h3><div class="timeline" id="timeline"></div></div>
          <div class="panel"><h3 id="cardTitle">Bingokaart</h3><div class="card" id="bigcard"></div></div>
        </div>
        <div class="sidebar" id="sidebar"></div>
      </div>`;
    wheel = createWheel($('#wheel'));
    wheel.setSegments(state.segments);
  }

  function renderGame() {
    wheel.setSegments(state.segments);
    const t = state.turn;
    // draairad starten of positie herstellen
    if (t && t.n !== lastSpinN) {
      lastSpinN = t.n;
      if (state.phase === 'spinning') wheel.spinTo(t.segIndex, Math.max(500, t.spinEndsAt - serverNow()));
      else wheel.snapTo(t.segIndex);
    }
    renderSidebar();
    renderStatus();
    renderTimelineAndCard();
    if (state.phase === 'finished') showFinishedBanner();
  }

  function renderSidebar() {
    const activeId = state.turn && state.phase !== 'finished' ? state.turn.playerId : null;
    $('#sidebar').innerHTML = state.players.map((p) => `
      <div class="team ${p.id === activeId ? 'active' : ''}" style="--c:${p.color}">
        <div class="name">${esc(p.name)}</div>
        <div class="mini">${p.card.map((c) => `<i class="${c.marked ? 'on' : ''}"></i>`).join('')}</div>
        <div class="meta"><b>${p.timeline.length}</b>/${state.config.winCards} kaarten · <b>${p.markedCount}</b>/16 vakjes${p.jokers ? ` · ★${p.jokers}` : ''}</div>
      </div>`).join('');
  }

  function sigOf() {
    const t = state.turn;
    return [state.phase, t && t.n, t && t.placement, t && t.correct, t && t.judged, t && t.marked, state.hostSong && state.hostSong.id, t && t.bonusResult && JSON.stringify(t.bonusResult)].join('|');
  }

  function renderStatus() {
    clearInterval(tickerTimer);
    const el = $('#status');
    const t = state.turn;
    const p = t ? playerOf(t.playerId) : null;
    el.style.setProperty('--c', p ? p.color : 'var(--line)');
    const ph = state.phase;

    if (ph === 'spin') {
      const last = null;
      el.innerHTML = `<div class="kicker">Klaar voor de volgende beurt</div><div class="headline">Draai het rad!</div><div class="sub">Het rad bepaalt welk team aan de beurt is en welke categorie het wordt.</div>`;
    } else if (ph === 'spinning') {
      const names = state.players.map((x) => x.name);
      el.innerHTML = `<div class="kicker">Het rad draait…</div><div class="headline" id="ticker">…</div><div class="sub" id="tickerSub"> </div>`;
      const tk = $('#ticker'); let i = 0;
      tickerTimer = setInterval(() => {
        if (serverNow() >= t.spinEndsAt - 150) { tk.textContent = p.name; $('#tickerSub').textContent = t.label; clearInterval(tickerTimer); return; }
        tk.textContent = names[i++ % names.length];
      }, 90);
    } else if (ph === 'listen') {
      el.innerHTML = `
        <div class="kicker">${esc(t.label)}</div>
        <div class="row-flex"><div class="disc" style="--c:${p.color}"></div>
          <div><div class="headline">${esc(p.name)}</div><div class="sub">Luister en zet het nummer op je tijdlijn (op je telefoon)</div></div></div>
        ${t.assignment ? `<div class="answer">🎯 Opdracht: ${esc(t.assignment)}</div>` : ''}
        <div class="timer-num" id="timerNum">${state.config.turnSeconds}</div><div class="timer"><i id="timerBar"></i></div>`;
      startCountdown(t.deadline);
    } else if (ph === 'bonus') {
      el.innerHTML = `<div class="kicker">Bonus</div><div class="headline">${esc(p.name)}</div><div class="sub">Kies op je telefoon: steel een kaart van een ander team of pak een gratis joker.</div><div class="timer-num" id="timerNum"></div><div class="timer"><i id="timerBar"></i></div>`;
      startCountdown(t.deadline, 45);
    } else if (ph === 'reveal' || ph === 'finished') {
      if (t.category === 'bonus') {
        const r = t.bonusResult || {};
        let txt = 'Gratis joker ★ — vink een willekeurig vakje af.';
        if (r.type === 'steal') { const from = playerOf(r.from); txt = `${esc(p.name)} steelt een kaart van ${from ? esc(from.name) : 'een ander team'}!`; }
        el.innerHTML = `<div class="kicker">Bonus</div><div class="headline">${esc(p.name)}</div><div class="answer">${txt}</div>`;
      } else {
        const s = t.song;
        const verdict = t.correct ? '<span class="verdict ok">Goed geplaatst! ✓</span>' : `<span class="verdict no">${t.timedOut ? 'Te laat!' : 'Helaas, fout'} ✗</span>`;
        let extra = '';
        if (t.correct && !t.marked) extra = '<div class="sub">Vink op je telefoon een vakje af dat bij dit nummer past.</div>';
        else if (t.marked) extra = '<div class="sub">Vakje afgevinkt ✓</div>';
        if (t.category === 'opdracht') extra += t.judged === null ? `<div class="answer">🎯 ${esc(t.assignment)}: gelukt?</div>` : `<div class="sub">Opdracht ${t.judged ? 'gelukt: joker ★ erbij!' : 'niet gelukt'}</div>`;
        el.innerHTML = `<div class="kicker">${esc(p.name)}</div>${verdict}
          <div class="answer">${esc(s.title)}<br><span style="color:var(--muted);font-weight:600">${esc(s.artist)}</span><span class="yr">${s.year}</span></div>${extra}`;
      }
    }
  }

  function startCountdown(deadline, total) {
    const tot = (total || state.config.turnSeconds) * 1000;
    const num = $('#timerNum'), bar = $('#timerBar');
    const upd = () => {
      const left = Math.max(0, deadline - serverNow());
      if (num) num.textContent = Math.ceil(left / 1000);
      if (bar) bar.style.transform = `scaleX(${Math.min(1, left / tot)})`;
    };
    upd();
    clearInterval(tickerTimer);
    tickerTimer = setInterval(upd, 200);
  }

  function renderTimelineAndCard() {
    const t = state.turn;
    const p = t && state.phase !== 'spin' ? playerOf(t.playerId) : null;
    const show = p || state.players[0];
    const tl = $('#timeline'), card = $('#bigcard');
    $('#tlTitle').textContent = `Tijdlijn van ${show.name}`;
    $('#cardTitle').textContent = `Bingokaart van ${show.name}`;
    const fresh = t && t.correct && state.phase !== 'listen' && t.song ? t.song.id : null;
    tl.style.setProperty('--c', show.color);
    tl.innerHTML = show.timeline.map((s) => `<div class="tcard ${s.id === fresh ? 'new' : ''}" style="--c:${show.color}"><div class="y">${s.year}</div><div class="t">${esc(s.title)}</div><div class="a">${esc(s.artist)}</div></div>`).join('');
    const hints = t && t.markable && p && p.id === show.id ? t.markable : [];
    card.style.setProperty('--g', state.config.grid);
    card.innerHTML = show.card.map((c, i) => `<div class="sq ${c.marked ? 'on' : ''} ${hints.includes(i) ? 'hint' : ''}" style="--c:${show.color}">${esc(c.label)}</div>`).join('');
  }

  function showFinishedBanner() {
    const w = playerOf(state.winner);
    const el = $('#status');
    el.style.setProperty('--c', w ? w.color : 'var(--line)');
    el.innerHTML = `<div class="kicker">Spel afgelopen</div><div class="headline">🏆 ${w ? esc(w.name) : ''}</div><div class="sub">${state.winnerReason === 'bingo' ? 'heeft bingo!' : 'heeft de tijdlijn vol!'}</div>`;
  }

  // ----- bediening -----
  function renderControls() {
    const c = $('#controls');
    const ph = state.phase, t = state.turn;
    const btn = (id, label, cls = '', dis = false) => `<button class="btn ${cls}" id="${id}" ${dis ? 'disabled' : ''}>${label}</button>`;
    let html = '';
    if (ph === 'lobby') html = btn('b-start', 'Start het spel', 'primary', state.players.length < 2) + (state.players.length < 2 ? '<span class="note">Minstens 2 teams nodig</span>' : '');
    else if (ph === 'spin') html = btn('b-spin', 'Draai het rad ⟳', 'primary');
    else if (ph === 'spinning') html = '<span class="note">Het rad draait…</span>';
    else if (ph === 'listen') html = btn('b-reveal', 'Toon antwoord', 'primary') + btn('b-resong', 'Ander nummer');
    else if (ph === 'bonus') html = '<span class="note">Wachten op de keuze van het team…</span>' + btn('b-skipbonus', 'Joker geven en doorgaan');
    else if (ph === 'reveal') {
      if (t && t.category === 'opdracht' && t.judged === null) html = btn('b-judge-ok', 'Opdracht gelukt ✓', 'good') + btn('b-judge-no', 'Niet gelukt ✗', 'bad');
      else html = btn('b-next', 'Volgende beurt →', 'primary');
    } else if (ph === 'finished') html = btn('b-restart', 'Nieuw spel', 'primary');
    c.innerHTML = html;
    const on = (id, fn) => { const el = $('#' + id); if (el) el.addEventListener('click', fn); };
    on('b-start', () => { Music.activate(); act('start'); });
    on('b-spin', () => { Music.pause(); act('spin'); });
    on('b-reveal', () => act('reveal'));
    on('b-resong', () => { resongCount = 0; act('resong'); });
    on('b-skipbonus', () => act('skipBonus'));
    on('b-judge-ok', () => act('judge', { ok: true }));
    on('b-judge-no', () => act('judge', { ok: false }));
    on('b-next', () => act('next'));
    on('b-restart', () => act('restart'));
  }

  document.addEventListener('keydown', (e) => {
    if (!state || e.target.tagName === 'INPUT') return;
    if (e.code === 'Space') {
      e.preventDefault();
      const primary = $('#controls .btn.primary:not(:disabled)') || $('#controls .btn.good');
      if (primary) primary.click();
    } else if (e.key.toLowerCase() === 's') { showCheat = !showCheat; updateCheat(); }
  });

  function updateCheat() {
    let el = $('#cheat');
    if (!showCheat || !state || !state.hostSong) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'cheat'; el.className = 'cheat'; document.body.appendChild(el); }
    el.textContent = `${state.hostSong.title} — ${state.hostSong.artist} (${state.hostSong.year})`;
  }

  // ----- muziek -----
  async function handleAudio() {
    updateCheat();
    const ph = state.phase;
    if (!['listen', 'reveal'].includes(ph)) { if (ph !== 'spinning') Music.pause(); return; }
    const s = state.hostSong;
    if (!s || !state.turn) return;
    const key = state.turn.n + ':' + s.id;
    if (key === playedKey) return;
    playedKey = key;
    if (ph !== 'listen') return; // niet midden in een onthulling beginnen
    const res = await Music.play(s);
    if (!res.ok) {
      toast(res.reason + (res.notFound ? ' — ander nummer wordt gekozen' : ''), 4000);
      if (res.notFound && resongCount < 3) { resongCount += 1; act('resong'); }
    } else resongCount = 0;
  }

  // ---------- draairad ----------
  function createWheel(canvas) {
    const ctx = canvas.getContext('2d');
    let segs = [], rot = 0, anim = null, size = 0;
    const TWO = Math.PI * 2;
    function fit() {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth || 360;
      if (size !== w * dpr) { size = w * dpr; canvas.width = size; canvas.height = size; }
    }
    function draw() {
      fit();
      const r = size / 2, arc = TWO / (segs.length || 1);
      ctx.clearRect(0, 0, size, size);
      ctx.save(); ctx.translate(r, r);
      segs.forEach((s, i) => {
        const a0 = rot + i * arc, a1 = a0 + arc;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, r - 6, a0, a1); ctx.closePath();
        ctx.fillStyle = s.color; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.stroke();
        ctx.save(); ctx.rotate(a0 + arc / 2); ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fff'; let fs = Math.round(size / 17); const maxW = r - size * 0.07 - size * 0.1; ctx.font = `800 ${fs}px "Segoe UI", system-ui, sans-serif`; const tw = ctx.measureText(s.label).width; if (tw > maxW) { fs = Math.floor(fs * maxW / tw); ctx.font = `800 ${fs}px "Segoe UI", system-ui, sans-serif`; }
        ctx.shadowColor = 'rgba(0,0,0,.4)'; ctx.shadowBlur = 4;
        ctx.fillText(s.label, r - size * 0.07, 0); ctx.restore();
      });
      ctx.beginPath(); ctx.arc(0, 0, size * 0.07, 0, TWO); ctx.fillStyle = '#12082b'; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.restore();
    }
    const target = (i) => -Math.PI / 2 - (i + 0.5) * (TWO / segs.length);
    function frame(ts) {
      if (!anim) return;
      const k = Math.min(1, (ts - anim.t0) / anim.dur);
      const e = 1 - Math.pow(1 - k, 3);
      rot = anim.from + (anim.to - anim.from) * e;
      draw();
      if (k < 1) requestAnimationFrame(frame); else { anim = null; }
    }
    window.addEventListener('resize', draw);
    return {
      setSegments(s) { if (JSON.stringify(s) !== JSON.stringify(segs)) { segs = s; draw(); } else if (!anim) draw(); },
      snapTo(i) { anim = null; rot = target(i); draw(); },
      spinTo(i, dur) {
        const from = ((rot % TWO) + TWO) % TWO;
        let delta = (((target(i) - from) % TWO) + TWO) % TWO;
        delta += TWO * 5;
        anim = { from, to: from + delta, t0: performance.now(), dur };
        requestAnimationFrame(frame);
      },
    };
  }

  // ---------- start ----------
  (async function init() {
    await Music.start();
    $('#main').innerHTML = '<div class="empty" style="max-width:30rem;margin:3rem auto;text-align:center">Spel wordt voorbereid…</div>';
    try { await ensureRoom(); } catch (e) { $('#main').innerHTML = `<div class="empty">Kan geen spel starten: ${esc(e.message)}</div>`; return; }
    connect();
  })();
})();
