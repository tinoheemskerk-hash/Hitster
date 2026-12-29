/*
 * Muziek voor het centrale scherm.
 * - 'spotify': Spotify Web Playback SDK (Spotify Premium nodig, aanmelden via PKCE zonder geheime sleutel).
 * - 'silent' : testmodus zonder geluid.
 */
const Music = (() => {
  const SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state';
  const LS = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* geen opslag */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* geen opslag */ } },
  };
  let mode = LS.get('hb.musicMode') || 'none'; // none | spotify | silent
  let player = null, deviceId = null, ready = false, statusText = '', listeners = [];
  const redirectUri = () => location.origin + location.pathname;
  const clientId = () => LS.get('hb.spotify.clientId') || '';

  const emit = () => listeners.forEach((fn) => fn(info()));
  const info = () => {
    if (mode === 'silent') return { kind: 'warn', text: 'Muziek: uit (testmodus)' };
    if (mode === 'spotify') {
      if (ready) return { kind: 'ok', text: 'Muziek: Spotify klaar' };
      return { kind: 'warn', text: 'Muziek: ' + (statusText || 'Spotify verbinden...') };
    }
    return { kind: '', text: 'Muziek: niet verbonden' };
  };

  // ----- PKCE -----
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~';
  const randomString = (n = 64) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) => chars[x % chars.length]).join('');
  const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const sha256 = (s) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));

  async function login(id) {
    if (!id) throw new Error('Vul eerst je Spotify Client ID in');
    LS.set('hb.spotify.clientId', id.trim());
    const verifier = randomString(64);
    LS.set('hb.spotify.verifier', verifier);
    LS.set('hb.musicMode', 'spotify');
    const params = new URLSearchParams({
      response_type: 'code', client_id: id.trim(), scope: SCOPES, redirect_uri: redirectUri(),
      code_challenge_method: 'S256', code_challenge: b64url(await sha256(verifier)),
    });
    location.href = 'https://accounts.spotify.com/authorize?' + params;
  }

  async function tokenRequest(body) {
    const r = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error_description || j.error || 'Spotify-aanmelding mislukt');
    const tok = LS.get('hb.spotify.token') || {};
    LS.set('hb.spotify.token', {
      access: j.access_token, refresh: j.refresh_token || tok.refresh, expires: Date.now() + (j.expires_in - 60) * 1000,
    });
  }

  async function handleRedirect() {
    const p = new URLSearchParams(location.search);
    if (!p.has('code') && !p.has('error')) return;
    history.replaceState({}, '', location.pathname);
    if (p.has('error')) { statusText = 'aanmelden geannuleerd'; return; }
    try {
      await tokenRequest({
        grant_type: 'authorization_code', code: p.get('code'), redirect_uri: redirectUri(),
        client_id: clientId(), code_verifier: LS.get('hb.spotify.verifier') || '',
      });
    } catch (e) { statusText = e.message; LS.del('hb.spotify.token'); }
  }

  async function ensureToken() {
    let tok = LS.get('hb.spotify.token');
    if (!tok) throw new Error('niet aangemeld');
    if (Date.now() > tok.expires) {
      await tokenRequest({ grant_type: 'refresh_token', refresh_token: tok.refresh, client_id: clientId() });
      tok = LS.get('hb.spotify.token');
    }
    return tok.access;
  }

  function loadSdk() {
    return new Promise((resolve, reject) => {
      if (window.Spotify) return resolve();
      window.onSpotifyWebPlaybackSDKReady = resolve;
      const s = document.createElement('script');
      s.src = 'https://sdk.scdn.co/spotify-player.js';
      s.onerror = () => reject(new Error('Spotify-speler kon niet laden (internet?)'));
      document.head.appendChild(s);
    });
  }

  async function initSpotify() {
    if (player || mode !== 'spotify' || !LS.get('hb.spotify.token')) return;
    statusText = 'speler starten...'; emit();
    try {
      await loadSdk();
      player = new window.Spotify.Player({
        name: 'Hitster Bingo', volume: 0.85,
        getOAuthToken: (cb) => ensureToken().then(cb).catch((e) => { statusText = e.message; emit(); }),
      });
      player.addListener('ready', ({ device_id }) => { deviceId = device_id; ready = true; statusText = ''; emit(); });
      player.addListener('not_ready', () => { ready = false; statusText = 'speler offline'; emit(); });
      player.addListener('initialization_error', (e) => { statusText = 'fout: ' + e.message; emit(); });
      player.addListener('authentication_error', () => { statusText = 'opnieuw aanmelden nodig'; LS.del('hb.spotify.token'); emit(); });
      player.addListener('account_error', () => { statusText = 'Spotify Premium nodig'; emit(); });
      player.addListener('playback_error', (e) => { statusText = 'afspeelfout: ' + e.message; emit(); });
      await player.connect();
    } catch (e) { statusText = e.message; emit(); }
  }

  const mainArtist = (a) => a.split(/ & | ft\.| feat\.|, /)[0].trim();

  async function resolveUri(song) {
    const key = 'hb.uri.' + song.title + '|' + song.artist;
    const cached = LS.get(key);
    if (cached) return cached;
    const token = await ensureToken();
    const queries = [
      `track:${song.title.replace(/^\.+/, '')} artist:${mainArtist(song.artist)}`,
      `${song.title.replace(/^\.+/, '')} ${mainArtist(song.artist)}`,
    ];
    for (const q of queries) {
      const r = await fetch('https://api.spotify.com/v1/search?type=track&limit=3&q=' + encodeURIComponent(q), { headers: { Authorization: 'Bearer ' + token } });
      if (!r.ok) continue;
      const j = await r.json();
      const hit = j.tracks && j.tracks.items && j.tracks.items[0];
      if (hit) { LS.set(key, hit.uri); return hit.uri; }
    }
    return null;
  }

  async function play(song) {
    if (mode !== 'spotify') return { ok: true, silent: true };
    if (!ready) return { ok: false, reason: 'Spotify is nog niet klaar' };
    try {
      const uri = await resolveUri(song);
      if (!uri) return { ok: false, notFound: true, reason: 'Niet gevonden op Spotify' };
      const token = await ensureToken();
      const put = () => fetch('https://api.spotify.com/v1/me/player/play?device_id=' + deviceId, {
        method: 'PUT', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ uris: [uri], position_ms: 0 }),
      });
      let r = await put();
      if (r.status === 404) { // speler nog niet actief: eerst activeren
        await fetch('https://api.spotify.com/v1/me/player', { method: 'PUT', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ device_ids: [deviceId], play: false }) });
        await new Promise((res) => setTimeout(res, 800));
        r = await put();
      }
      if (!r.ok) return { ok: false, reason: 'Afspelen mislukt (' + r.status + ')' };
      return { ok: true };
    } catch (e) { return { ok: false, reason: e.message }; }
  }

  function pause() { if (player && ready) player.pause().catch(() => {}); }
  function activate() { if (player) player.activateElement(); }

  return {
    redirectUri, clientId, info,
    get mode() { return mode; },
    onChange(fn) { listeners.push(fn); },
    async start() { await handleRedirect(); if (mode === 'spotify') await initSpotify(); emit(); },
    login,
    useSilent() { mode = 'silent'; LS.set('hb.musicMode', 'silent'); emit(); },
    reset() { mode = 'none'; LS.set('hb.musicMode', 'none'); LS.del('hb.spotify.token'); if (player) player.disconnect(); player = null; ready = false; emit(); },
    play, pause, activate, resume: initSpotify,
  };
})();
