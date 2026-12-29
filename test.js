// End-to-end simulatie: node test.js
process.env.PORT = '3917'; process.env.SPIN_MS = '200'; process.env.TURN_SECONDS = '2'; process.env.BONUS_SECONDS = '2';
const { server } = require('./server.js');
const B = 'http://127.0.0.1:3917';
const post = async (p, b) => { const r = await fetch(B + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }); const j = await r.json(); if (!r.ok) throw new Error(p + ': ' + j.error); return j; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0; const ok = (c, m) => { if (!c) { fails++; console.log('FOUT:', m); } };
(async () => {
  await new Promise((r) => server.listen(3917, r));
  const room = await post('/api/rooms'); const A = `/api/rooms/${room.code}`;
  const host = (type, x = {}) => post(A + '/action', { role: 'host', token: room.token, type, ...x });
  const hostState = async () => (await fetch(`${B}${A}/state?role=host&token=${room.token}`)).json();
  const pls = [await post(A + '/join', { name: 'Rood' }), await post(A + '/join', { name: 'Blauw' })];
  const act = (p, type, x = {}) => post(A + '/action', { role: 'player', pid: p.pid, token: p.token, type, ...x });
  const home = await (await fetch(B + '/')).text(); ok(home.includes('host.js'), 'host.html niet geserveerd');
  for (const f of ['host.js', 'spotify.js', 'style.css']) ok((await fetch(`${B}/${f}`)).ok, f + ' ontbreekt');
  try { await host('start'); } catch (e) { ok(false, 'start: ' + e.message); }
  let s = await hostState(); ok(s.phase === 'spin', 'fase na start: ' + s.phase);
  const seen = new Set(); let turns = 0;
  while (s.phase !== 'finished' && turns < 200) {
    if (s.phase === 'spin') { await host('spin'); await sleep(300); s = await hostState(); seen.add(s.turn.category); }
    if (s.phase === 'spinning') { await sleep(300); s = await hostState(); }
    const pl = s.players.find((p) => p.id === s.turn.playerId); const pc = pls.find((p) => p.pid === pl.id);
    if (s.phase === 'listen') {
      ok(s.hostSong && s.hostSong.year, 'hostSong ontbreekt');
      const pv = await (await fetch(`${B}${A}/state?role=player&pid=${pc.pid}&token=${pc.token}`)).json();
      ok(pv.hostSong === null && pv.turn.song === null, 'LEK: nummer zichtbaar voor speler tijdens luisteren');
      const y = s.hostSong.year; let idx = pl.timeline.findIndex((c) => c.year > y); if (idx < 0) idx = pl.timeline.length;
      if (turns % 4 === 3) await sleep(2300); else await act(pc, 'place', { index: idx });
      s = await hostState();
      if (s.phase === 'listen') { await host('reveal'); s = await hostState(); }
    }
    if (s.phase === 'bonus') { await act(pc, 'bonus', { choice: 'joker' }); s = await hostState(); if (s.phase === 'bonus') { await host('skipBonus'); s = await hostState(); } }
    if (s.phase === 'reveal') {
      if (s.turn.category === 'opdracht' && s.turn.judged === null) { await host('judge', { ok: true }); s = await hostState(); }
      if (s.turn.correct && !s.turn.marked && s.turn.markable.length) { await act(pc, 'mark', { square: s.turn.markable[0] }); s = await hostState(); }
      const pl2 = s.players.find((p) => p.id === pc.pid);
      if (pl2.jokers > 0) { const i = pl2.card.findIndex((c) => !c.marked); if (i >= 0) { await act(pc, 'joker', { square: i }); s = await hostState(); } }
      if (s.phase === 'reveal') { await host('next'); s = await hostState(); }
      turns++;
    }
  }
  ok(s.phase === 'finished', 'spel eindigde niet na ' + turns + ' beurten');
  ok(!!s.winner, 'geen winnaar');
  console.log(`beurten: ${turns}, winnaar: ${s.winner && s.players.find((p) => p.id === s.winner).name} (${s.winnerReason}), categorieën gezien: ${[...seen].join(',')}`);
  await host('restart'); s = await hostState(); ok(s.phase === 'lobby', 'restart');
  console.log(fails ? `${fails} fout(en)` : 'ALLES OK');
  server.close(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('CRASH', e); process.exit(1); });
