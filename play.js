/* Team-app (smartphone) van Hitster Bingo. */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get() { try { return JSON.parse(localStorage.getItem('hb.player')); } catch { return null; } },
    set(v) { try { localStorage.setItem('hb.player', JSON.stringify(v)); } catch { /* geen opslag */ } },
    clear() { try { localStorage.removeItem('hb.player'); } catch { /* */ } },
  };
  let me = store.get(); // { code, pid, token }
  let state = null, es = null, offset = 0, tab = 'tl', timer = null, busy = false, jokerMode = false, lastKey = '';
  const app = $('#app');

  async function api(path, body) {
    const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'Er ging iets mis'); e.status = r.status; throw e; }
    return j;
  }
  function toast(msg) {
    const el = document.createElement('div'); el.className = 'toast'; el.textContent = msg; document.body.appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }
  async function act(type, extra = {}) {
    if (busy) return; busy = true;
    try { await api(`/api/rooms/${me.code}/action`, { role: 'player', pid: me.pid, token: me.token, type, ...extra }); }
    catch (e) { toast(e.message); } finally { busy = false; }
  }
  const serverNow = () => Date.now() + offset;

  // ---------- aanmelden ----------
  function renderJoin(err = '') {
    clearInterval(timer);
    const params = new URLSearchParams(location.search);
    $('#who').textContent = '';
    app.innerHTML = `
      <div class="panel stack center">
        <h1>Doe mee!</h1>
        <div class="muted">Vul de code van het grote scherm in</div>
        <input id="code" class="code" maxlength="4" autocomplete="off" autocapitalize="characters" placeholder="CODE" value="${esc((params.get('code') || '').toUpperCase())}">
        <input id="name" maxlength="20" autocomplete="off" placeholder="Jullie teamnaam">
        <div class="err" id="err">${esc(err)}</div>
        <button class="btn primary" id="go">Meedoen</button>
      </div>`;
    const go = async () => {
      const code = $('#code').value.trim().toUpperCase(), name = $('#name').value.trim();
      if (code.length !== 4) return ($('#err').textContent = 'De code heeft 4 letters');
      if (!name) return ($('#err').textContent = 'Kies een teamnaam');
      try {
        const j = await api(`/api/rooms/${code}/join`, { name });
        me = { code, pid: j.pid, token: j.token }; store.set(me); connect();
      } catch (e) { $('#err').textContent = e.message; }
    };
    $('#go').addEventListener('click', go);
    app.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
  }

  // ---------- verbinding ----------
  function connect() {
    if (es) es.close();
    es = new EventSource(`/api/rooms/${me.code}/events?role=player&pid=${me.pid}&token=${me.token}`);
    es.addEventListener('state', (e) => { state = JSON.parse(e.data); offset = state.now - Date.now(); render(); });
    es.onerror = async () => {
      // 403/404 geeft een error zonder details; check of de kamer en ons team nog bestaan
      try {
        const r = await fetch(`/api/rooms/${me.code}/state?role=player&pid=${me.pid}&token=${me.token}`);
        if (r.status === 403 || r.status === 404) { es.close(); store.clear(); me = null; renderJoin(r.status === 404 ? 'Dit spel bestaat niet meer' : 'Je team is verwijderd, meld je opnieuw aan'); }
      } catch { /* offline: EventSource probeert opnieuw */ }
    };
  }

  // ---------- spel ----------
  const myPlayer = () => state.players.find((p) => p.id === me.pid);
  function render() {
    const mp = myPlayer();
    if (!mp) { store.clear(); me = null; return renderJoin('Je team is verwijderd, meld je opnieuw aan'); }
    document.documentElement.style.setProperty('--c', mp.color);
    $('#who').textContent = mp.name;
    const t = state.turn, ph = state.phase;
    const mine = t && t.playerId === me.pid && ph !== 'lobby';
    const active = t ? state.players.find((p) => p.id === t.playerId) : null;
    let top = '';
    clearInterval(timer);

    if (ph === 'lobby') {
      top = `<div class="panel center stack"><div class="big">Je doet mee! 🎉</div><div class="muted">Wacht tot het spel gestart wordt.<br>${state.players.length} team${state.players.length === 1 ? '' : 's'} in de lobby.</div></div>`;
    } else if (ph === 'spin' || ph === 'spinning') {
      top = `<div class="panel center stack"><div class="kicker">${ph === 'spin' ? 'Volgende beurt' : 'Het rad draait…'}</div><div class="big">Kijk naar het grote scherm 📺</div></div>`;
    } else if (ph === 'listen' && mine) {
      top = `<div class="panel stack"><div class="kicker">Jullie beurt · ${esc(t.label)}</div>
        <div class="center"><div class="tnum" id="tnum"></div></div><div class="timer"><i id="tbar"></i></div>
        ${t.assignment ? `<div class="answer center">🎯 ${esc(t.assignment)}</div>` : ''}
        <div class="muted center">Luister goed en tik op de plek in jullie tijdlijn waar dit nummer hoort.</div></div>`;
    } else if (ph === 'listen') {
      top = `<div class="panel center stack"><div class="kicker">${esc(t.label)}</div><div class="big">${esc(active.name)} is aan de beurt</div><div class="muted">Luister mee! Gokken mag stiekem 😉</div><div class="timer"><i id="tbar"></i></div></div>`;
    } else if (ph === 'bonus' && mine) {
      const opts = t.bonusOptions || [];
      top = `<div class="panel stack"><div class="kicker">Bonus!</div><div class="big">Kies wat je doet</div>
        <button class="btn joker" data-bonus="joker">★ Pak een gratis joker</button>
        ${opts.length ? `<div class="muted">Of steel een willekeurige kaart van:</div>` + opts.map((id) => { const o = state.players.find((p) => p.id === id); return `<button class="btn" data-bonus="steal" data-target="${id}" style="border-left:8px solid ${o.color}">${esc(o.name)} (${o.timeline.length} kaarten)</button>`; }).join('') : '<div class="muted">Geen team heeft genoeg kaarten om te stelen.</div>'}
        <div class="timer"><i id="tbar"></i></div></div>`;
    } else if (ph === 'bonus') {
      top = `<div class="panel center stack"><div class="kicker">Bonus</div><div class="big">${esc(active.name)} kiest…</div></div>`;
    } else if (ph === 'reveal' || ph === 'finished') {
      top = revealPanel(t, mine, active, ph);
    }

    const showTabs = ph !== 'lobby';
    const body = !showTabs ? '' : tabsHtml(mp, mine && ph === 'listen');
    const key = [ph, t && t.n].join('|');
    const keep = key === lastKey ? window.scrollY : 0; lastKey = key;
    app.innerHTML = top + body;
    window.scrollTo(0, keep);
    wire(mp, t, mine);
    if (ph === 'listen' || ph === 'bonus') countdown(t.deadline, ph === 'bonus' ? 45 : state.config.turnSeconds);
  }

  function revealPanel(t, mine, active, ph) {
    if (ph === 'finished') {
      const w = state.players.find((p) => p.id === state.winner);
      const won = state.winner === me.pid;
      return `<div class="panel center stack"><div style="font-size:3.5rem">${won ? '🏆' : '🎵'}</div><div class="big">${won ? 'Jullie winnen!' : esc(w ? w.name : '') + ' wint!'}</div><div class="muted">${state.winnerReason === 'bingo' ? 'met een bingo' : 'met een volle tijdlijn'}</div></div>`;
    }
    if (t.category === 'bonus') {
      const r = t.bonusResult || {};
      let txt = 'Een gratis joker ★';
      if (r.type === 'steal') { const f = state.players.find((p) => p.id === r.from); txt = `Kaart gestolen van ${f ? esc(f.name) : 'een ander team'}!`; }
      return `<div class="panel center stack"><div class="kicker">Bonus · ${esc(active.name)}</div><div class="answer">${txt}</div></div>`;
    }
    const s = t.song;
    const verdict = t.correct ? '<div class="verdict ok">Goed! ✓</div>' : `<div class="verdict no">${t.timedOut ? 'Te laat' : 'Fout'} ✗</div>`;
    let extra = '';
    if (mine && t.correct && !t.marked) {
      extra = t.markable.length ? '<div class="answer center">Tik een gloeiend vakje op jullie kaart aan 👇</div>' : '<div class="muted center">Geen vakje op jullie kaart past bij dit nummer.</div>';
    }
    if (t.category === 'opdracht') extra += t.judged === null ? `<div class="muted center">🎯 ${esc(t.assignment)}: de host beoordeelt…</div>` : `<div class="center">${t.judged ? 'Opdracht gelukt: joker erbij ★' : 'Opdracht niet gelukt'}</div>`;
    return `<div class="panel center stack"><div class="kicker">${esc(active.name)}${mine ? ' (jullie)' : ''}</div>${verdict}
      <div class="answer">${esc(s.title)}<br><span class="muted">${esc(s.artist)} · ${s.year}</span></div>${extra}</div>`;
  }

  function tabsHtml(mp, placing) {
    const t = state.turn;
    const jok = mp.jokers > 0;
    const tabsBar = `<div class="tabs"><button data-tab="tl" class="${tab === 'tl' ? 'on' : ''}">Tijdlijn (${mp.timeline.length}/${state.config.winCards})</button><button data-tab="card" class="${tab === 'card' ? 'on' : ''}">Kaart (${mp.markedCount}/16)${jok ? ` ★${mp.jokers}` : ''}</button></div>`;
    let content;
    if (placing || (tab === 'tl' && !placing)) {
      if (placing) tab = 'tl';
    }
    if (tab === 'tl' || placing) {
      const parts = [];
      const slot = (i) => placing ? `<button class="slot" data-slot="${i}">+ Hier plaatsen</button>` : '';
      parts.push(slot(0));
      mp.timeline.forEach((s, i) => { parts.push(`<div class="tcard"><span class="y">${s.year}</span><span class="t">${esc(s.title)}<span class="a">${esc(s.artist)}</span></span></div>`); parts.push(slot(i + 1)); });
      content = `<div class="panel"><div class="tl">${parts.join('')}</div></div>`;
    } else {
      const mine = t && t.playerId === me.pid && state.phase === 'reveal';
      const hints = mine ? t.markable : [];
      content = `<div class="panel stack">
        ${jok ? `<button class="btn joker" id="jokerBtn">${jokerMode ? 'Tik nu een vakje aan (joker)…' : `★ Gebruik een joker (${mp.jokers})`}</button>` : ''}
        <div class="card">${mp.card.map((c, i) => `<button class="sq ${c.marked ? 'on' : ''} ${hints.includes(i) ? 'hint' : ''} ${jokerMode && !c.marked ? 'jok' : ''}" data-sq="${i}">${esc(c.label)}</button>`).join('')}</div></div>`;
    }
    return tabsBar + content;
  }

  function wire(mp, t, mine) {
    app.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; jokerMode = false; render(); }));
    app.querySelectorAll('[data-slot]').forEach((b) => b.addEventListener('click', () => { b.classList.add('pick'); act('place', { index: Number(b.dataset.slot) }); }));
    app.querySelectorAll('[data-bonus]').forEach((b) => b.addEventListener('click', () => act('bonus', { choice: b.dataset.bonus, target: b.dataset.target })));
    const jb = $('#jokerBtn'); if (jb) jb.addEventListener('click', () => { jokerMode = !jokerMode; render(); });
    app.querySelectorAll('[data-sq]').forEach((b) => b.addEventListener('click', async () => {
      const i = Number(b.dataset.sq);
      if (mp.card[i].marked) return;
      if (jokerMode) { jokerMode = false; await act('joker', { square: i }); render(); }
      else if (b.classList.contains('hint')) act('mark', { square: i });
      else toast('Dit nummer past niet bij dit vakje');
    }));
    // tijdens je eigen beurt automatisch naar de kaart zodra je mag afvinken
    if (mine && state.phase === 'reveal' && t.correct && !t.marked && t.markable.length && tab !== 'card') { tab = 'card'; render(); }
  }

  function countdown(deadline, total) {
    const num = $('#tnum'), bar = $('#tbar');
    const upd = () => {
      const left = Math.max(0, deadline - serverNow());
      if (num) num.textContent = Math.ceil(left / 1000);
      if (bar) bar.style.transform = `scaleX(${Math.min(1, left / (total * 1000))})`;
    };
    upd(); timer = setInterval(upd, 200);
  }

  // ---------- start ----------
  (async function init() {
    if (me) {
      try { await api(`/api/rooms/${me.code}`); connect(); return; } catch { store.clear(); me = null; }
    }
    renderJoin();
  })();
})();
