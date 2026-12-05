// RADIO LEGACY — Cloudflare Pages Function (catch-all for /api/*)
// Faithful port of ~/workspace/radio-legacy-public/server.js (Node, data.json)
// to Cloudflare Pages Functions + one KV namespace (CHAT_KV).
//
// Differences from the original, by design:
//  - Storage is one KV key ("state") holding the whole db JSON
//    { messages, bans, sessions, kicked, lastPurgeDay }, instead of data.json.
//  - There is no long-running process: no setInterval. The midnight purge
//    (Europe/Prague) runs at the start of every API request instead.
//  - KV is eventually consistent and writes are not atomic: two writes that
//    arrive at the same instant can overwrite each other (last write wins).
//    For a small chat this is acceptable; see README.md "Limits".
//  - crypto.randomUUID() is the Workers global, same values as Node's.
//
// API shapes, status codes, error strings and ban rules are identical to
// the original, so public/index.html works unchanged.

const OWNER_NICK = 'sir-j'; // case-insensitive
const OWNER_EMAIL = 'SIR-J@EMAIL.CZ'; // case-insensitive — only this e-mail can sign in as SIR-J
const STREAM_URL = 'https://hello.citrus3.com:2020/9012/stream'; // official Radio Legacy stream (from the station's public page)
const NOWPLAYING_KEY = 'nowplaying';
// 2 minutes, not 20 s: a song lasts minutes, so caching the title longer
// is invisible to listeners but cuts KV writes ~6x. The old 20 s TTL
// wrote the now-playing key on nearly every poll while any tab was open
// (~180 writes/hour), and KV free tier allows only 1,000 writes/day —
// that burn is what pushed the account to 50% of its daily KV limit
// by the afternoon of 4 Dec 2026 (Cloudflare e-mail, reset 5 Dec 00:00 UTC).
const NOWPLAYING_TTL_MS = 120000;
const BAN_MODERATOR_MS = 24 * 60 * 60 * 1000;
const BAN_OWNER_MS = 72 * 60 * 60 * 1000;
const STATE_KEY = 'state';
const PRESENCE_KEY = 'presence'; // separate KV key: token -> lastSeen ms
const ONLINE_WINDOW_MS = 10 * 60 * 1000; // a session counts as online if seen in the last 10 minutes
const HEARTBEAT_MS = 5 * 60 * 1000; // a poll updates lastSeen at most once per 5 minutes (saves KV writes)
const SESSION_PRUNE_MS = 60 * 60 * 1000; // the daily purge drops sessions unseen for over an hour

// Presence lives in its own KV key on purpose: the heartbeat (a poll)
// must never rewrite the chat state. Before this, the heartbeat saved
// the whole state it had loaded — if that read was stale (KV propagates
// a clear with a delay), the save wrote the deleted messages back and
// the clear was undone on every device. Now a poll only ever writes
// the presence key, so a delete can never come back.
async function loadPresence(env) {
  try {
    const raw = await env.CHAT_KV.get(PRESENCE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (_) {
    return {};
  }
}

async function savePresence(env, presence) {
  const now = Date.now();
  for (const t of Object.keys(presence)) {
    if (!presence[t] || now - presence[t] > SESSION_PRUNE_MS) delete presence[t];
  }
  await env.CHAT_KV.put(PRESENCE_KEY, JSON.stringify(presence));
}

// Live visitor counts for the footer: listeners and moderators online
// right now, whether SIR-J is in the chat, and how many visits the chat
// has had in total since the counter started.
function computeStats(db, presence) {
  const now = Date.now();
  let listeners = 0, moderators = 0, ownerOnline = false;
  for (const s of db.sessions || []) {
    const last = presence ? presence[s.token] : 0;
    if (!last || now - last > ONLINE_WINDOW_MS) continue;
    if (s.role === 'listener') listeners++;
    else if (s.role === 'moderator') {
      moderators++;
      if (s.nick.toLowerCase() === OWNER_NICK) ownerOnline = true;
    }
  }
  return { listeners, moderators, ownerOnline, totalVisits: db.totalVisits || 0 };
}

function emptyDb() {
  return { messages: [], bans: [], sessions: [], kicked: {}, lastPurgeDay: null, totalVisits: 0 };
}

async function loadState(env) {
  try {
    const raw = await env.CHAT_KV.get(STATE_KEY);
    if (!raw) return emptyDb();
    const parsed = JSON.parse(raw);
    return Object.assign(emptyDb(), parsed);
  } catch (_) {
    return emptyDb();
  }
}

async function saveState(env, db) {
  await env.CHAT_KV.put(STATE_KEY, JSON.stringify(db));
}

function pragueDateString(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d); // YYYY-MM-DD
}

function midnightPurgeIfNeeded(db, presence, today) {
  if (db.lastPurgeDay !== today) {
    if (db.lastPurgeDay !== null && db.messages.length > 0) {
      db.messages = [];
    }
    // Drop sessions unseen for over an hour (their users are long gone).
    // Presence is the source of truth for "seen"; a session without a
    // fresh presence entry is dead.
    const now = Date.now();
    db.sessions = (db.sessions || []).filter((s) => {
      const last = presence ? presence[s.token] : 0;
      return last && now - last <= SESSION_PRUNE_MS;
    });
    for (const t of Object.keys(presence || {})) {
      if (!presence[t] || now - presence[t] > SESSION_PRUNE_MS) delete presence[t];
    }
    db.lastPurgeDay = today;
    return true; // caller must save
  }
  return false;
}

function isOwner(session) {
  return session && session.role === 'moderator' && session.nick.toLowerCase() === OWNER_NICK;
}
function isModerator(session) {
  return session && session.role === 'moderator';
}
function findBan(db, nick) {
  const now = Date.now();
  db.bans = db.bans.filter((b) => b.until > now);
  return db.bans.find((b) => b.name.toLowerCase() === String(nick).toLowerCase()) || null;
}
function getSession(db, token) {
  if (!token) return null;
  return db.sessions.find((s) => s.token === token) || null;
}
function kickedNotice(byOwner) {
  return byOwner
    ? { text: 'YOU HAVE JUST BEEN KICKED OUT OF THE CHAT BY THE OWNER OF THE RADIO FOR 72 HOURS!!!', color: 'red' }
    : { text: 'YOU HAVE JUST BEEN KICKED OUT OF THE CHAT BY A MODERATOR FOR 24 HOURS!', color: 'white' };
}
function publicSession(s) {
  if (!s) return null;
  return { nick: s.nick, role: s.role, email: s.email, color: s.color };
}
function publicMessages(db) {
  // Newest first. Stored whole; masking happens in the browser per viewer.
  return [...db.messages].reverse();
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    // Never cache API responses: a cached /api/state would show deleted
    // messages long after the chat was cleared on another device.
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

// Read the current song title from the stream's ICY metadata.
// Returns the StreamTitle string, or null when it cannot be read.
async function fetchStreamTitle() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(STREAM_URL, { headers: { 'Icy-MetaData': '1' }, signal: ctrl.signal });
    const metaint = parseInt(res.headers.get('icy-metaint') || '0', 10);
    if (!res.body || !metaint) return null;
    const reader = res.body.getReader();
    let buf = new Uint8Array(0);
    const need = metaint + 1;
    while (buf.length < need) {
      const { done, value } = await reader.read();
      if (done) break;
      const next = new Uint8Array(buf.length + value.length);
      next.set(buf);
      next.set(value, buf.length);
      buf = next;
    }
    await reader.cancel();
    const len = buf[metaint] * 16;
    if (!len) return null;
    const meta = new TextDecoder().decode(buf.subarray(metaint + 1, metaint + 1 + len));
    const m = meta.match(/StreamTitle='([^']*)'/);
    return m ? m[1].trim() : null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function readBody(request) {
  try {
    return await request.json();
  } catch (_) {
    return {};
  }
}

export async function onRequest(context) {
  const { request, env } = context;
  if (!env.CHAT_KV) {
    return json({ error: 'CHAT_KV binding is missing. Create the KV namespace and bind it as CHAT_KV.' }, 500);
  }

  const url = new URL(request.url);
  const method = request.method;
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]

  const db = await loadState(env);
  // Presence is loaded lazily, only by routes that need it (heartbeat,
  // stats, login/logout) and by the daily purge — so an ordinary poll
  // costs no extra KV read.
  let presence = null;
  const getPresence = async () => {
    if (!presence) presence = await loadPresence(env);
    return presence;
  };

  const today = pragueDateString();
  let dirty = false;
  if (db.lastPurgeDay !== today) {
    presence = await loadPresence(env);
    dirty = midnightPurgeIfNeeded(db, presence, today);
  }

  const save = async () => { await saveState(env, db); };
  // Persist a purge even if the route below turns out to be unknown.
  if (dirty) { await save(); await savePresence(env, presence); }

  // ---- now playing (song title from the stream's ICY metadata) ----
  if (method === 'GET' && url.pathname === '/api/nowplaying') {
    try {
      const cached = JSON.parse((await env.CHAT_KV.get(NOWPLAYING_KEY)) || 'null');
      if (cached && cached.title && Date.now() - cached.at < NOWPLAYING_TTL_MS) {
        return json({ title: cached.title, cached: true });
      }
    } catch (_) { /* fall through and fetch live */ }
    const title = await fetchStreamTitle();
    if (title) {
      try { await env.CHAT_KV.put(NOWPLAYING_KEY, JSON.stringify({ title, at: Date.now() })); } catch (_) { /* cache is best-effort */ }
    }
    return json({ title: title || null });
  }

  // ---- state (poll) ----
  // Note: this route never writes the chat state. The heartbeat below
  // writes only the presence key, so a poll can never bring back
  // messages deleted on another device.
  if (method === 'GET' && url.pathname === '/api/state') {
    const token = url.searchParams.get('token');
    const me = getSession(db, token);
    // Heartbeat: a poll refreshes the session's presence, at most once
    // per 5 minutes, so the visitor count stays live without a KV write
    // on every poll.
    if (me) {
      const p = await getPresence();
      const last = p[me.token] || 0;
      if (!last || Date.now() - last > HEARTBEAT_MS) {
        p[me.token] = Date.now();
        await savePresence(env, p);
      }
    }
    if (token && !me) {
      // Session gone: logged out, or just kicked/banned live.
      const notice = (db.kicked && db.kicked[token]) || null;
      if (notice) { delete db.kicked[token]; await save(); }
      return json({ me: null, messages: publicMessages(db), kicked: notice });
    }
    return json({ me: publicSession(me), messages: publicMessages(db) });
  }

  // ---- stats (visitor counts only, no messages) ----
  if (method === 'GET' && url.pathname === '/api/stats') {
    const p = await getPresence();
    return json({ stats: computeStats(db, p) });
  }

  // ---- login ----
  if (method === 'POST' && url.pathname === '/api/login') {
    const b = await readBody(request);
    const role = b.role === 'moderator' ? 'moderator' : 'listener';
    const nick = String(b.nick || '').trim();
    if (!nick) return json({ error: 'Name is required.' }, 400);
    const ban = findBan(db, nick);
    if (ban) {
      await save();
      return json({ error: 'banned', notice: kickedNotice(ban.byOwner), until: ban.until }, 403);
    }
    const email = role === 'moderator' ? String(b.email || '').trim() : '';
    // SIR-J's name is locked to his own e-mail: nobody can sign in as SIR-J
    // with a different e-mail, and nobody can take his name as a listener.
    if (nick.toLowerCase() === OWNER_NICK) {
      if (role === 'moderator' && email.toLowerCase() !== OWNER_EMAIL.toLowerCase()) {
        return json({ error: 'Wrong e-mail for SIR-J.' }, 403);
      }
      if (role === 'listener') {
        return json({ error: 'This name is reserved.' }, 403);
      }
    }
    let color;
    if (role === 'moderator') {
      color = nick.toLowerCase() === OWNER_NICK ? '#ff0000' : '#ffffff';
    } else {
      // Listeners can never pick SIR-J's red (old or new shade).
      color = String(b.color || '#ffff00');
      if (['#ff0000', '#ef4444', '#b45309', '#fb923c'].includes(color.toLowerCase())) color = '#ffff00';
    }
    const session = { token: crypto.randomUUID(), nick, role, email, color };
    db.sessions.push(session);
    db.totalVisits = (db.totalVisits || 0) + 1; // one visit per sign-in
    const p = await getPresence();
    p[session.token] = Date.now();
    await savePresence(env, p);
    await save();
    return json({ session: Object.assign({ token: session.token }, publicSession(session)) });
  }

  // ---- logout ----
  if (method === 'POST' && url.pathname === '/api/logout') {
    const b = await readBody(request);
    db.sessions = db.sessions.filter((s) => s.token !== b.token);
    const p = await getPresence();
    delete p[b.token];
    await savePresence(env, p);
    await save();
    return json({ ok: true });
  }

  // ---- change (moderator: e-mail only; listener: name only) ----
  if (method === 'POST' && url.pathname === '/api/change') {
    const b = await readBody(request);
    const me = getSession(db, b.token);
    if (!me) return json({ error: 'Not signed in.' }, 401);
    if (me.role === 'moderator') {
      const newEmail = String(b.email || '').trim();
      // SIR-J cannot change his e-mail away from his own.
      if (me.nick.toLowerCase() === OWNER_NICK && newEmail.toLowerCase() !== OWNER_EMAIL.toLowerCase()) {
        return json({ error: 'Wrong e-mail for SIR-J.' }, 403);
      }
      me.email = newEmail;
    } else {
      const newNick = String(b.nick || '').trim();
      if (!newNick) return json({ error: 'Name is required.' }, 400);
      if (newNick.toLowerCase() === OWNER_NICK) {
        return json({ error: 'This name is reserved.' }, 403);
      }
      const ban = findBan(db, newNick);
      if (ban) return json({ error: 'banned', notice: kickedNotice(ban.byOwner), until: ban.until }, 403);
      const oldNick = me.nick;
      me.nick = newNick;
      db.messages.forEach((m) => { if (m.nick === oldNick) m.nick = newNick; });
    }
    await save();
    return json({ session: publicSession(me) });
  }

  // ---- post a message (or a BAN command) ----
  if (method === 'POST' && url.pathname === '/api/messages') {
    const b = await readBody(request);
    const me = getSession(db, b.token);
    if (!me) return json({ error: 'Not signed in.' }, 401);
    const text = String(b.text || '').trim();
    if (!text) return json({ error: 'Message is empty.' }, 400);

    // BAN command: "ban <name>", any letter case, moderators only.
    const banMatch = text.match(/^ban\s+(.+)$/i);
    if (banMatch && isModerator(me)) {
      const target = banMatch[1].trim();
      const byOwner = isOwner(me);
      const hours = byOwner ? 72 : 24;
      const until = Date.now() + (byOwner ? BAN_OWNER_MS : BAN_MODERATOR_MS);
      db.bans = db.bans.filter((x) => x.name.toLowerCase() !== target.toLowerCase());
      db.bans.push({ name: target, until, byOwner });
      // Log the person out immediately (all their sessions) and remember
      // the notice so their next poll shows it.
      db.sessions.filter((s) => s.nick.toLowerCase() === target.toLowerCase())
        .forEach((s) => { db.kicked[s.token] = kickedNotice(byOwner); });
      db.sessions = db.sessions.filter((s) => s.nick.toLowerCase() !== target.toLowerCase());
      await save();
      return json({ banned: { name: target, hours, byOwner } });
    }

    let replyTo = null;
    if (b.replyToId) {
      const orig = db.messages.find((m) => m.id === b.replyToId);
      if (orig) replyTo = { nick: orig.nick, text: orig.text };
    }
    const msg = {
      id: crypto.randomUUID(),
      nick: me.nick,
      role: me.role,
      color: me.color,
      text,
      replyTo,
      ts: Date.now(),
    };
    db.messages.push(msg);
    await save();
    return json({ message: msg });
  }

  // ---- edit own message ----
  if (method === 'POST' && parts[0] === 'api' && parts[1] === 'messages' && parts[3] === 'edit') {
    const b = await readBody(request);
    const me = getSession(db, b.token);
    if (!me) return json({ error: 'Not signed in.' }, 401);
    const msg = db.messages.find((m) => m.id === parts[2]);
    if (!msg) return json({ error: 'Message not found.' }, 404);
    if (msg.nick !== me.nick) return json({ error: 'You can only edit your own messages.' }, 403);
    msg.text = String(b.text || '').trim();
    await save();
    return json({ message: msg });
  }

  // ---- delete own message ----
  if (method === 'POST' && parts[0] === 'api' && parts[1] === 'messages' && parts[3] === 'delete') {
    const b = await readBody(request);
    const me = getSession(db, b.token);
    if (!me) return json({ error: 'Not signed in.' }, 401);
    const idx = db.messages.findIndex((m) => m.id === parts[2]);
    if (idx === -1) return json({ error: 'Message not found.' }, 404);
    if (db.messages[idx].nick !== me.nick) return json({ error: 'You can only delete your own messages.' }, 403);
    db.messages.splice(idx, 1);
    await save();
    return json({ ok: true });
  }

  // ---- clear whole chat (SIR-J only) ----
  if (method === 'POST' && url.pathname === '/api/clear') {
    const b = await readBody(request);
    const me = getSession(db, b.token);
    if (!isOwner(me)) return json({ error: 'Only SIR-J can delete the whole chat.' }, 403);
    db.messages = [];
    await save();
    return json({ ok: true });
  }

  return json({ error: 'Unknown API route.' }, 404);
}
