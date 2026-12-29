'use strict';
/*
 * Hitster Bingo: spelserver (zonder externe pakketten).
 * - Beheert kamers met een join-code, teams, tijdlijnen, bingokaarten en het draairad.
 * - Het centrale scherm (host) en de telefoons (spelers) krijgen live updates via Server-Sent Events.
 * - Alle spelregels staan hier; de schermen tonen alleen de toestand.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const TURN_SECONDS = Number(process.env.TURN_SECONDS) || 30;
const SPIN_MS = Number(process.env.SPIN_MS) || 6000;
const BONUS_SECONDS = Number(process.env.BONUS_SECONDS) || 45;
const WIN_CARDS = 10; // kaarten op de tijdlijn om te winnen
const GRID = 4; // bingokaart 4x4
const MAX_TEAMS = 8;
const ROOM_TTL = 6 * 3600 * 1000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const SONGS = JSON.parse(fs.readFileSync(path.join(__dirname, 'songs.json'), 'utf8')).map((s, i) => ({ id: i, ...s }));

const COLORS = ['#ff4d6d', '#4dabf7', '#ffd43b', '#51cf66', '#b197fc', '#ff922b', '#22d3ee', '#f783ac'];

// Vakjes op het draairad
const SEG_COLORS = ['#7c3aed', '#db2777', '#0891b2', '#ea580c', '#16a34a', '#2563eb', '#c026d3', '#ca8a04', '#e11d48', '#0f766e', '#4f46e5', '#be123c', '#0d9488', '#b45309'];
const SEGMENTS = [
  { id: 'd60', label: "Jaren '60", kind: 'decade', value: '60s' },
  { id: 'd70', label: "Jaren '70", kind: 'decade', value: '70s' },
  { id: 'd80', label: "Jaren '80", kind: 'decade', value: '80s' },
  { id: 'd90', label: "Jaren '90", kind: 'decade', value: '90s' },
  { id: 'd00', label: "Jaren '00", kind: 'decade', value: '00s' },
  { id: 'd10', label: "Jaren '10", kind: 'decade', value: '10s' },
  { id: 'd20', label: "Jaren '20", kind: 'decade', value: '20s' },
  { id: 'nl', label: 'Nederlands', kind: 'lang', value: 'Nederlands' },
  { id: 'g-rock', label: 'Rock', kind: 'genre', value: 'Rock' },
  { id: 'g-pop', label: 'Pop', kind: 'genre', value: 'Pop' },
  { id: 'g-soul', label: 'Soul & R&B', kind: 'genre', value: 'Soul & R&B' },
  { id: 'g-dance', label: 'Dance & Hiphop', kind: 'genre', value: 'Dance & Hiphop' },
  { id: 'opdracht', label: 'Opdracht', kind: 'opdracht' },
  { id: 'bonus', label: 'Bonus', kind: 'bonus' },
].map((s, i) => ({ ...s, color: SEG_COLORS[i % SEG_COLORS.length] }));

const ASSIGNMENTS = ['Raad ook de artiest', 'Raad ook de titel', 'Zing het refrein mee'];

const wordCount = (t) => t.replace(/[^\p{L}\p{N}' ]/gu, ' ').split(/\s+/).filter(Boolean).length;
const dec = (d, label) => ({ id: 'dec' + d, label, test: (s) => s.decade === d });

// Vakjes die op een bingokaart kunnen staan
const CRITERIA = [
  dec('60s', "Jaren '60"), dec('70s', "Jaren '70"), dec('80s', "Jaren '80"), dec('90s', "Jaren '90"),
  dec('00s', "Jaren '00"), dec('10s', "Jaren '10"), dec('20s', "Jaren '20"),
  { id: 'nl', label: 'Nederlandstalig', test: (s) => s.lang === 'Nederlands' },
  { id: 'grock', label: 'Genre: Rock', test: (s) => s.genre === 'Rock' },
  { id: 'gpop', label: 'Genre: Pop', test: (s) => s.genre === 'Pop' },
  { id: 'gsoul', label: 'Genre: Soul & R&B', test: (s) => s.genre === 'Soul & R&B' },
  { id: 'gdance', label: 'Genre: Dance & Hiphop', test: (s) => s.genre === 'Dance & Hiphop' },
  { id: 'glev', label: 'Genre: Levenslied', test: (s) => s.genre === 'Levenslied & Feest' },
  { id: 'en', label: 'Engelstalig', test: (s) => s.lang === 'Engels' },
  { id: 'v75', label: 'Voor 1975', test: (s) => s.year < 1975 },
  { id: 'v90', label: 'Voor 1990', test: (s) => s.year < 1990 },
  { id: 'n95', label: 'Na 1995', test: (s) => s.year > 1995 },
  { id: 'n10', label: 'Na 2010', test: (s) => s.year > 2010 },
  { id: 'w1', label: 'Titel van 1 woord', test: (s) => wordCount(s.title) === 1 },
  { id: 'w2', label: 'Titel van 2 woorden', test: (s) => wordCount(s.title) === 2 },
  { id: 'w3', label: 'Titel van 3 woorden', test: (s) => wordCount(s.title) === 3 },
  { id: 'w4', label: 'Titel van 4+ woorden', test: (s) => wordCount(s.title) >= 4 },
  { id: 'duet', label: "Artiest met '&' of 'ft.'", test: (s) => /&|ft\./.test(s.artist) },
  { id: 'j05', label: 'Jaar eindigt op 0 of 5', test: (s) => s.year % 5 === 0 },
  { id: 'even', label: 'Even jaartal', test: (s) => s.year % 2 === 0 },
  { id: 'oneven', label: 'Oneven jaartal', test: (s) => s.year % 2 === 1 },
];
const CRIT_BY_ID = Object.fromEntries(CRITERIA.map((c) => [c.id, c]));

// ---------- hulpfuncties ----------
const rooms = new Map();
const uid = () => crypto.randomBytes(8).toString('hex');
const randInt = (n) => crypto.randomInt(n);
const shuffle = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
class GameError extends Error {
  constructor(msg, status = 400) { super(msg); this.status = status; }
}
const fail = (msg, status) => { throw new GameError(msg, status); };

function genCode() {
  const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do { c = Array.from({ length: 4 }, () => L[randInt(L.length)]).join(''); } while (rooms.has(c));
  return c;
}

function createRoom() {
  const room = {
    code: genCode(), hostToken: uid(), phase: 'lobby', players: new Map(), order: [],
    used: new Set(), turn: null, turnCount: 0, lastPlayerId: null, winner: null, winnerReason: null,
    clients: new Set(), timer: null, touched: Date.now(),
  };
  rooms.set(room.code, room);
  return room;
}

function clearTimer(room) { if (room.timer) { clearTimeout(room.timer); room.timer = null; } }

function addPlayer(room, rawName) {
  if (room.phase !== 'lobby') fail('Het spel is al begonnen');
  if (room.order.length >= MAX_TEAMS) fail('Er zijn al ' + MAX_TEAMS + ' teams');
  let name = String(rawName || '').replace(/\s+/g, ' ').trim().slice(0, 20);
  if (!name) fail('Vul een teamnaam in');
  const taken = new Set([...room.players.values()].map((p) => p.name.toLowerCase()));
  let unique = name, n = 2;
  while (taken.has(unique.toLowerCase())) unique = `${name} ${n++}`;
  const used = new Set([...room.players.values()].map((p) => p.color));
  const color = COLORS.find((c) => !used.has(c)) || COLORS[0];
  const p = { id: uid(), token: uid(), name: unique, color, timeline: [], card: [], marks: new Set(), jokers: 0, turns: 0 };
  room.players.set(p.id, p);
  room.order.push(p.id);
  return p;
}

function resetGameState(room) {
  clearTimer(room);
  room.used = new Set(); room.turn = null; room.turnCount = 0; room.lastPlayerId = null;
  room.winner = null; room.winnerReason = null;
  for (const p of room.players.values()) { p.timeline = []; p.card = []; p.marks = new Set(); p.jokers = 0; p.turns = 0; }
}

function freshSong(room, filter) {
  let pool = SONGS.filter((s) => !room.used.has(s.id));
  if (!pool.length) { // alles gespeeld: alleen kaarten op tijdlijnen blijven 'gebruikt'
    room.used = new Set([...room.players.values()].flatMap((p) => p.timeline));
    pool = SONGS.filter((s) => !room.used.has(s.id));
  }
  let sel = filter ? pool.filter(filter) : pool;
  if (!sel.length) sel = pool;
  const song = sel[randInt(sel.length)];
  room.used.add(song.id);
  return song;
}

function songFilter(seg) {
  if (seg.kind === 'decade') return (s) => s.decade === seg.value;
  if (seg.kind === 'lang') return (s) => s.lang === seg.value;
  if (seg.kind === 'genre') return (s) => s.genre === seg.value;
  return null;
}

function insertSorted(timeline, songId) {
  const y = SONGS[songId].year;
  let i = 0;
  while (i < timeline.length && SONGS[timeline[i]].year <= y) i++;
  timeline.splice(i, 0, songId);
}

function startGame(room) {
  if (room.phase !== 'lobby') fail('Het spel is al begonnen');
  if (room.order.length < 2) fail('Er zijn minstens 2 teams nodig');
  resetGameState(room);
  for (const id of room.order) {
    const p = room.players.get(id);
    p.card = shuffle(CRITERIA.map((c) => c.id)).slice(0, GRID * GRID);
    p.timeline = [freshSong(room).id]; // startkaart met zichtbaar jaartal
  }
  room.phase = 'spin';
}

function pickTeam(room) {
  const list = room.order.map((id) => room.players.get(id));
  const min = Math.min(...list.map((p) => p.turns));
  let cands = list.filter((p) => p.turns === min);
  if (cands.length > 1) cands = cands.filter((p) => p.id !== room.lastPlayerId) || cands;
  return cands[randInt(cands.length)];
}

function doSpin(room) {
  if (room.phase !== 'spin') fail('Het rad kan nu niet draaien');
  const pl = pickTeam(room);
  const segIndex = randInt(SEGMENTS.length);
  const seg = SEGMENTS[segIndex];
  room.turnCount += 1; pl.turns += 1; room.lastPlayerId = pl.id;
  const now = Date.now();
  room.turn = {
    n: room.turnCount, playerId: pl.id, segIndex, category: seg.kind, label: seg.label,
    songId: null, assignment: null, placement: null, correct: null, judged: null, marked: false,
    deadline: null, spinStartedAt: now, spinEndsAt: now + SPIN_MS, bonusResult: null, timedOut: false,
  };
  room.phase = 'spinning';
  clearTimer(room);
  room.timer = setTimeout(() => safe(room, afterSpin), SPIN_MS);
}

function afterSpin(room) {
  const t = room.turn;
  if (!t || room.phase !== 'spinning') return;
  if (t.category === 'bonus') {
    room.phase = 'bonus';
    t.deadline = Date.now() + BONUS_SECONDS * 1000;
    room.timer = setTimeout(() => safe(room, bonusTimeout), BONUS_SECONDS * 1000);
  } else {
    startListening(room, SEGMENTS[t.segIndex]);
  }
}

function startListening(room, seg) {
  const t = room.turn;
  t.songId = freshSong(room, songFilter(seg)).id;
  if (t.category === 'opdracht' && !t.assignment) t.assignment = ASSIGNMENTS[randInt(ASSIGNMENTS.length)];
  room.phase = 'listen';
  t.deadline = Date.now() + TURN_SECONDS * 1000;
  clearTimer(room);
  room.timer = setTimeout(() => safe(room, listenTimeout), TURN_SECONDS * 1000);
}

function isCorrectPlacement(timeline, index, year) {
  const before = index > 0 ? SONGS[timeline[index - 1]].year : -Infinity;
  const after = index < timeline.length ? SONGS[timeline[index]].year : Infinity;
  return before <= year && year <= after;
}

function listenTimeout(room) {
  if (room.phase !== 'listen') return;
  room.turn.timedOut = true; room.turn.correct = false;
  room.phase = 'reveal';
}

function place(room, pid, index) {
  const t = room.turn;
  if (room.phase !== 'listen' || !t || t.playerId !== pid) fail('Je bent nu niet aan de beurt');
  const p = room.players.get(pid);
  if (!Number.isInteger(index) || index < 0 || index > p.timeline.length) fail('Ongeldige plek');
  clearTimer(room);
  t.placement = index;
  t.correct = isCorrectPlacement(p.timeline, index, SONGS[t.songId].year);
  if (t.correct) {
    p.timeline.splice(index, 0, t.songId);
    if (p.timeline.length >= WIN_CARDS) finish(room, pid, 'tijdlijn');
  }
  if (room.phase !== 'finished') room.phase = 'reveal';
}

function forceReveal(room) {
  if (room.phase !== 'listen') fail('Er is nu geen nummer om te tonen');
  clearTimer(room);
  listenTimeout(room);
}

function bonusOptions(room, pid) {
  return room.order.filter((id) => id !== pid && room.players.get(id).timeline.length >= 2);
}

function bonus(room, pid, choice, targetId) {
  const t = room.turn;
  if (room.phase !== 'bonus' || !t || t.playerId !== pid) fail('Je bent nu niet aan de beurt');
  const p = room.players.get(pid);
  clearTimer(room);
  if (choice === 'steal') {
    if (!bonusOptions(room, pid).includes(targetId)) fail('Kies een team met minstens 2 kaarten');
    const target = room.players.get(targetId);
    const [card] = target.timeline.splice(randInt(target.timeline.length), 1);
    insertSorted(p.timeline, card);
    t.bonusResult = { type: 'steal', from: targetId, songId: card };
    if (p.timeline.length >= WIN_CARDS) finish(room, pid, 'tijdlijn');
  } else if (choice === 'joker') {
    p.jokers += 1;
    t.bonusResult = { type: 'joker' };
  } else fail('Onbekende keuze');
  if (room.phase !== 'finished') room.phase = 'reveal';
}

function bonusTimeout(room) {
  if (room.phase !== 'bonus') return;
  const p = room.players.get(room.turn.playerId);
  p.jokers += 1;
  room.turn.bonusResult = { type: 'joker', auto: true };
  room.phase = 'reveal';
}

function markSquare(room, pid, square, viaJoker) {
  const p = room.players.get(pid);
  if (!Number.isInteger(square) || square < 0 || square >= p.card.length) fail('Ongeldig vakje');
  if (p.marks.has(square)) fail('Dit vakje is al afgevinkt');
  if (viaJoker) {
    if (p.jokers < 1) fail('Je hebt geen joker');
    if (!['spin', 'reveal', 'bonus', 'spinning', 'listen'].includes(room.phase)) fail('Dit kan nu niet');
    p.jokers -= 1;
  } else {
    const t = room.turn;
    if (room.phase !== 'reveal' || !t || t.playerId !== pid || !t.correct || t.marked) fail('Je kunt nu geen vakje afvinken');
    if (!CRIT_BY_ID[p.card[square]].test(SONGS[t.songId])) fail('Dit nummer past niet bij dit vakje');
    t.marked = true;
  }
  p.marks.add(square);
  if (hasBingo(p)) finish(room, pid, 'bingo');
}

function lines() {
  const L = [];
  for (let r = 0; r < GRID; r++) L.push([...Array(GRID).keys()].map((c) => r * GRID + c));
  for (let c = 0; c < GRID; c++) L.push([...Array(GRID).keys()].map((r) => r * GRID + c));
  L.push([...Array(GRID).keys()].map((i) => i * GRID + i));
  L.push([...Array(GRID).keys()].map((i) => i * GRID + (GRID - 1 - i)));
  return L;
}
const LINES = lines();
const hasBingo = (p) => LINES.some((l) => l.every((i) => p.marks.has(i)));

function markable(room, p) {
  const t = room.turn;
  if (room.phase !== 'reveal' || !t || t.playerId !== p.id || !t.correct || t.marked || t.songId == null) return [];
  const song = SONGS[t.songId];
  return p.card.map((cid, i) => (!p.marks.has(i) && CRIT_BY_ID[cid].test(song) ? i : -1)).filter((i) => i >= 0);
}

function finish(room, pid, reason) {
  clearTimer(room);
  room.phase = 'finished'; room.winner = pid; room.winnerReason = reason;
}

function judge(room, ok) {
  const t = room.turn;
  if (room.phase !== 'reveal' || !t || t.category !== 'opdracht' || t.judged !== null) fail('Er is niets te beoordelen');
  t.judged = !!ok;
  if (ok) room.players.get(t.playerId).jokers += 1;
}

function next(room) {
  const t = room.turn;
  if (room.phase !== 'reveal') fail('Nog niet klaar met deze beurt');
  if (t && t.category === 'opdracht' && t.judged === null) fail('Beoordeel eerst de opdracht');
  room.turn = null;
  room.phase = 'spin';
}

function resong(room) {
  if (room.phase !== 'listen') fail('Er is nu geen nummer om te vervangen');
  startListening(room, SEGMENTS[room.turn.segIndex]);
}

// ---------- toestand voor schermen ----------
const songPublic = (s) => ({ id: s.id, title: s.title, artist: s.artist, year: s.year, decade: s.decade, lang: s.lang, genre: s.genre });

function viewFor(room, role, pid) {
  const t = room.turn;
  const revealed = ['reveal', 'finished'].includes(room.phase);
  const me = role === 'player' ? room.players.get(pid) : null;
  const cardOf = (p) => p.card.map((cid, i) => ({ label: CRIT_BY_ID[cid].label, marked: p.marks.has(i) }));
  const view = {
    code: room.code, phase: room.phase, now: Date.now(),
    config: { turnSeconds: TURN_SECONDS, winCards: WIN_CARDS, grid: GRID },
    segments: SEGMENTS.map(({ id, label, color, kind }) => ({ id, label, color, kind })),
    players: room.order.map((id) => {
      const p = room.players.get(id);
      return {
        id: p.id, name: p.name, color: p.color, jokers: p.jokers,
        timeline: p.timeline.map((sid) => songPublic(SONGS[sid])),
        card: cardOf(p), markedCount: p.marks.size,
      };
    }),
    turn: t && {
      n: t.n, playerId: t.playerId, segIndex: t.segIndex, category: t.category, label: t.label,
      assignment: t.assignment, deadline: t.deadline, spinStartedAt: t.spinStartedAt, spinEndsAt: t.spinEndsAt,
      placement: t.placement, correct: t.correct, judged: t.judged, marked: t.marked, timedOut: t.timedOut,
      song: revealed && t.songId != null ? songPublic(SONGS[t.songId]) : null,
      markable: room.phase === 'reveal' ? markable(room, room.players.get(t.playerId)) : [],
      bonusOptions: room.phase === 'bonus' ? bonusOptions(room, t.playerId) : [],
      bonusResult: t.bonusResult,
    },
    winner: room.winner, winnerReason: room.winnerReason,
    hostSong: role === 'host' && t && t.songId != null && ['listen', 'reveal'].includes(room.phase) ? songPublic(SONGS[t.songId]) : null,
    me: me && { id: me.id, jokers: me.jokers },
  };
  return view;
}

function send(client, room) {
  try {
    client.res.write(`event: state\ndata: ${JSON.stringify(viewFor(room, client.role, client.pid))}\n\n`);
  } catch { /* verbinding weg */ }
}
function broadcast(room) {
  room.touched = Date.now();
  for (const c of room.clients) send(c, room);
}
function safe(room, fn) {
  try { fn(room); } catch (e) { console.error(e); }
  broadcast(room);
}

// ---------- acties ----------
function handleAction(room, body) {
  const { role, type } = body;
  if (role === 'host') {
    if (body.token !== room.hostToken) fail('Geen toegang', 403);
    switch (type) {
      case 'start': startGame(room); break;
      case 'spin': doSpin(room); break;
      case 'reveal': forceReveal(room); break;
      case 'resong': resong(room); break;
      case 'judge': judge(room, body.ok); break;
      case 'skipBonus': if (room.phase !== 'bonus') fail('Geen bonus actief'); clearTimer(room); bonusTimeout(room); break;
      case 'next': next(room); break;
      case 'restart': resetGameState(room); room.phase = 'lobby'; break;
      case 'kick':
        if (room.phase !== 'lobby') fail('Alleen in de lobby');
        room.players.delete(body.pid); room.order = room.order.filter((i) => i !== body.pid);
        break;
      default: fail('Onbekende actie');
    }
    return;
  }
  const p = room.players.get(body.pid);
  if (role !== 'player' || !p || p.token !== body.token) fail('Geen toegang', 403);
  switch (type) {
    case 'place': place(room, p.id, body.index); break;
    case 'mark': markSquare(room, p.id, body.square, false); break;
    case 'joker': markSquare(room, p.id, body.square, true); break;
    case 'bonus': bonus(room, p.id, body.choice, body.target); break;
    default: fail('Onbekende actie');
  }
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function json(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 20000) { reject(new GameError('Te groot', 413)); req.destroy(); } });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new GameError('Ongeldige invoer')); } });
    req.on('error', reject);
  });
}
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/host.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Niet gevonden'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean);
  try {
    if (parts[0] !== 'api') return serveStatic(req, res, url.pathname);

    if (req.method === 'POST' && parts.length === 2 && parts[1] === 'rooms') {
      const room = createRoom();
      return json(res, 200, { code: room.code, token: room.hostToken });
    }
    const code = (parts[2] || '').toUpperCase();
    const room = rooms.get(code);
    if (parts[1] !== 'rooms' || !room) return json(res, 404, { error: 'Deze code bestaat niet (meer)' });
    const sub = parts[3];

    if (req.method === 'GET' && !sub) return json(res, 200, { exists: true, phase: room.phase, teams: room.order.length });

    if (req.method === 'POST' && sub === 'join') {
      const body = await readBody(req);
      if (body.pid && room.players.get(body.pid)?.token === body.token) { // opnieuw verbinden
        return json(res, 200, { pid: body.pid, token: body.token });
      }
      const p = addPlayer(room, body.name);
      broadcast(room);
      return json(res, 200, { pid: p.id, token: p.token, name: p.name, color: p.color });
    }

    if (req.method === 'POST' && sub === 'action') {
      const body = await readBody(req);
      handleAction(room, body);
      broadcast(room);
      return json(res, 200, { ok: true });
    }

    if (req.method === 'GET' && (sub === 'events' || sub === 'state')) {
      const role = url.searchParams.get('role');
      const token = url.searchParams.get('token');
      const pid = url.searchParams.get('pid');
      if (role === 'host' ? token !== room.hostToken : room.players.get(pid)?.token !== token) {
        return json(res, 403, { error: 'Geen toegang' });
      }
      if (sub === 'state') return json(res, 200, viewFor(room, role, pid));
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 2000\n\n');
      const client = { res, role, pid };
      room.clients.add(client);
      send(client, room);
      req.on('close', () => room.clients.delete(client));
      return undefined;
    }
    return json(res, 404, { error: 'Niet gevonden' });
  } catch (e) {
    if (e instanceof GameError) return json(res, e.status, { error: e.message });
    console.error(e);
    return json(res, 500, { error: 'Er ging iets mis op de server' });
  }
});

setInterval(() => { // hartslag voor open verbindingen
  for (const room of rooms.values()) for (const c of room.clients) { try { c.res.write(':\n\n'); } catch { /* weg */ } }
}, 15000).unref();
setInterval(() => { // oude kamers opruimen
  const now = Date.now();
  for (const [code, room] of rooms) if (now - room.touched > ROOM_TTL && room.clients.size === 0) { clearTimer(room); rooms.delete(code); }
}, 600000).unref();

if (require.main === module) {
  server.listen(PORT, () => console.log(`Hitster Bingo draait op http://127.0.0.1:${PORT}  (${SONGS.length} nummers)`));
}
module.exports = { server, SONGS, SEGMENTS, CRITERIA };
