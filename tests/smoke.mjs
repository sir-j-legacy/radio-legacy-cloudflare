// RADIO LEGACY — Cloudflare Pages smoke test (Node, no deploy, no wrangler)
// Imports functions/api/[[route]].js and drives it with an in-memory KV
// mock, through the same Request/Response API the Workers runtime uses.
// Run:  node tests/smoke.mjs        (Node 18+; tested on Node 24)
// Exit 0 = all checks passed.

import { onRequest } from '../functions/api/[[route]].js';

function makeKv() {
  const store = new Map();
  return {
    store,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, v); },
  };
}

async function call(env, method, path, body) {
  const url = 'https://radiochat.sir-j.shop' + path;
  const req = new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await onRequest({ request: req, env });
  return { status: res.status, body: await res.json() };
}

let n = 0;
function check(name, cond, extra = '') {
  n++;
  if (!cond) throw new Error(`FAIL #${n} ${name} ${extra}`);
  console.log(`ok #${n} ${name}`);
}

const env = { CHAT_KV: makeKv() };

// 1. Anonymous state: no session, empty chat
let r = await call(env, 'GET', '/api/state');
check('anonymous state returns me=null, empty messages', r.status === 200 && r.body.me === null && Array.isArray(r.body.messages) && r.body.messages.length === 0);

// 2. Login validation
r = await call(env, 'POST', '/api/login', { role: 'listener', nick: '' });
check('login without name -> 400', r.status === 400 && r.body.error === 'Name is required.');

// 3. Listener login: palette colour kept
r = await call(env, 'POST', '/api/login', { role: 'listener', nick: 'Aaron', color: '#38bdf8' });
check('listener login ok', r.status === 200 && r.body.session.token && r.body.session.color === '#38bdf8');
const listenerToken = r.body.session.token;

// 4. Moderator login: SIR-J is red, fixed
r = await call(env, 'POST', '/api/login', { role: 'moderator', nick: 'SIR-J', email: 'SIR-J@EMAIL.CZ' });
check('SIR-J login is red #ff0000', r.status === 200 && r.body.session.color === '#ff0000');
const ownerToken = r.body.session.token;

// 4b. Listener cannot take SIR-J's red (or the reddish brown / orange)
r = await call(env, 'POST', '/api/login', { role: 'listener', nick: 'Copycat', color: '#ff0000' });
check('listener asking for owner red gets yellow', r.status === 200 && r.body.session.color === '#ffff00');
r = await call(env, 'POST', '/api/login', { role: 'listener', nick: 'Copycat2', color: '#b45309' });
check('listener asking for reddish brown gets yellow', r.status === 200 && r.body.session.color === '#ffff00');
r = await call(env, 'POST', '/api/login', { role: 'listener', nick: 'Copycat3', color: '#fb923c' });
check('listener asking for reddish orange gets yellow', r.status === 200 && r.body.session.color === '#ffff00');

// 4c. SIR-J's name is locked to his own e-mail
r = await call(env, 'POST', '/api/login', { role: 'moderator', nick: 'SIR-J', email: 'someone@else.com' });
check('SIR-J login with wrong e-mail -> 403', r.status === 403 && !r.body.session);
r = await call(env, 'POST', '/api/login', { role: 'listener', nick: 'SIR-J', color: '#ffff00' });
check('listener cannot take the name SIR-J', r.status === 403 && !r.body.session);
r = await call(env, 'POST', '/api/change', { token: listenerToken, nick: 'sir-j' });
check('listener cannot rename to SIR-J', r.status === 403 && !r.body.session);

// 5. Other moderator: white, fixed
r = await call(env, 'POST', '/api/login', { role: 'moderator', nick: 'Mod', email: 'mod@example.com' });
check('other moderator is white #ffffff', r.status === 200 && r.body.session.color === '#ffffff');
const modToken = r.body.session.token;

// 6. Send a message, newest first
r = await call(env, 'POST', '/api/messages', { token: listenerToken, text: 'Hello radio' });
check('listener message posted', r.status === 200 && r.body.message && r.body.message.text === 'Hello radio');
const msgId = r.body.message.id;
r = await call(env, 'GET', '/api/state?token=' + encodeURIComponent(listenerToken));
check('state shows the message, me=Aaron', r.status === 200 && r.body.me.nick === 'Aaron' && r.body.messages.length === 1 && r.body.messages[0].text === 'Hello radio');

// 7. Non-moderator "ban x" is an ordinary message, not a ban
r = await call(env, 'POST', '/api/messages', { token: listenerToken, text: 'ban Mod' });
check('listener ban text is just a message', r.status === 200 && r.body.message && !r.body.banned);

// 8. Edit own message; cannot edit someone else's
r = await call(env, 'POST', `/api/messages/${msgId}/edit`, { token: listenerToken, text: 'Hello radio!' });
check('edit own message ok', r.status === 200 && r.body.message.text === 'Hello radio!');
r = await call(env, 'POST', `/api/messages/${msgId}/edit`, { token: modToken, text: 'hacked' });
check('edit someone else’s message -> 403', r.status === 403);

// 9. Reply attaches a quote
r = await call(env, 'POST', '/api/messages', { token: modToken, text: 'Welcome', replyToId: msgId });
check('reply carries replyTo', r.status === 200 && r.body.message.replyTo && r.body.message.replyTo.nick === 'Aaron');

// 10. Moderator ban: 24h, target is logged out and sees the white notice
r = await call(env, 'POST', '/api/messages', { token: modToken, text: 'BAN Aaron' });
check('moderator ban returns 24h', r.status === 200 && r.body.banned && r.body.banned.hours === 24 && r.body.banned.byOwner === false);
r = await call(env, 'GET', '/api/state?token=' + encodeURIComponent(listenerToken));
check('banned listener gets kicked notice (white)', r.status === 200 && r.body.me === null && r.body.kicked && r.body.kicked.color === 'white' && r.body.kicked.text.includes('24 HOURS!'));
// And a banned name cannot log in again under the same name
r = await call(env, 'POST', '/api/login', { role: 'listener', nick: 'Aaron', color: '#ffff00' });
check('banned name cannot log in -> 403 banned', r.status === 403 && r.body.error === 'banned' && r.body.notice.color === 'white');

// 11. SIR-J ban: 72h, red notice
r = await call(env, 'POST', '/api/login', { role: 'listener', nick: 'Troll', color: '#ffff00' });
const trollToken = r.body.session.token;
r = await call(env, 'POST', '/api/messages', { token: ownerToken, text: 'ban Troll' });
check('owner ban returns 72h', r.status === 200 && r.body.banned && r.body.banned.hours === 72 && r.body.banned.byOwner === true);
r = await call(env, 'GET', '/api/state?token=' + encodeURIComponent(trollToken));
check('owner-banned user gets red notice', r.status === 200 && r.body.kicked && r.body.kicked.color === 'red' && r.body.kicked.text.includes('72 HOURS!!!'));

// 12. Non-owner cannot clear; owner can
r = await call(env, 'POST', '/api/clear', { token: modToken });
check('non-owner clear -> 403', r.status === 403);
r = await call(env, 'POST', '/api/clear', { token: ownerToken });
check('owner clear ok', r.status === 200 && r.body.ok === true);
r = await call(env, 'GET', '/api/state?token=' + encodeURIComponent(ownerToken));
check('chat is empty after clear', r.status === 200 && r.body.messages.length === 0);

// 13. Logout drops the session
r = await call(env, 'POST', '/api/logout', { token: modToken });
check('logout ok', r.status === 200 && r.body.ok === true);
r = await call(env, 'GET', '/api/state?token=' + encodeURIComponent(modToken));
check('logged-out token has me=null', r.status === 200 && r.body.me === null);

// 14. Listener rename (change) renames their messages too
r = await call(env, 'POST', '/api/login', { role: 'listener', nick: 'OldName', color: '#4ade80' });
const renameToken = r.body.session.token;
await call(env, 'POST', '/api/messages', { token: renameToken, text: 'my msg' });
r = await call(env, 'POST', '/api/change', { token: renameToken, nick: 'NewName' });
check('listener rename ok', r.status === 200 && r.body.session.nick === 'NewName');
r = await call(env, 'GET', '/api/state?token=' + encodeURIComponent(renameToken));
check('renamed message shows new name', r.status === 200 && r.body.messages.length === 1 && r.body.messages[0].nick === 'NewName');

// 15. Unknown route -> 404, and unauthenticated post -> 401
r = await call(env, 'GET', '/api/nope');
check('unknown route -> 404', r.status === 404 && r.body.error === 'Unknown API route.');
r = await call(env, 'POST', '/api/messages', { token: 'nope', text: 'hi' });
check('post without session -> 401', r.status === 401);

// 16. Now playing: route responds with a title field (a string when the
// live stream is reachable, null when it is not)
r = await call(env, 'GET', '/api/nowplaying');
check('nowplaying returns title field', r.status === 200 && ('title' in r.body));
r = await call(env, 'GET', '/api/nowplaying');
check('nowplaying second call still returns title field', r.status === 200 && ('title' in r.body));

// 17. Stats: /api/stats reports listeners, moderators, whether SIR-J is
// online, and the total visit count (one per sign-in). /api/state no
// longer carries stats — the footer reads them from /api/stats.
// A fresh env, so the counts start at zero.
const env2 = { CHAT_KV: makeKv() };
r = await call(env2, 'GET', '/api/stats');
check('stats starts at zero listeners, zero moderators, owner offline', r.status === 200 && r.body.stats.listeners === 0 && r.body.stats.moderators === 0 && r.body.stats.ownerOnline === false && r.body.stats.totalVisits === 0);
r = await call(env2, 'POST', '/api/login', { role: 'listener', nick: 'StatsFan', color: '#38bdf8' });
const statsToken = r.body.session.token;
r = await call(env2, 'GET', '/api/stats');
check('stats counts the listener and the visit', r.status === 200 && r.body.stats.listeners === 1 && r.body.stats.totalVisits === 1);
r = await call(env2, 'GET', '/api/state?token=' + encodeURIComponent(statsToken));
check('state returns the session and messages but no stats', r.status === 200 && r.body.me && r.body.me.nick === 'StatsFan' && !('stats' in r.body));
r = await call(env2, 'POST', '/api/login', { role: 'moderator', nick: 'SIR-J', email: 'SIR-J@EMAIL.CZ' });
check('owner login ok for stats', r.status === 200 && r.body.session);
const statsOwnerToken = r.body.session.token;
r = await call(env2, 'GET', '/api/stats');
check('stats counts the moderator and SIR-J online', r.status === 200 && r.body.stats.moderators === 1 && r.body.stats.ownerOnline === true && r.body.stats.totalVisits === 2);

// 18. Clear sync: a clear by the owner reaches every other device, and
// a poll from another session afterwards (even one whose presence is
// stale enough to trigger a heartbeat) never brings the messages back.
// Presence lives in its own KV key, so a poll only writes presence.
r = await call(env2, 'POST', '/api/messages', { token: statsToken, text: 'hello from StatsFan' });
check('message posted for clear-sync test', r.status === 200 && r.body.message);
r = await call(env2, 'POST', '/api/clear', { token: statsOwnerToken });
check('owner clear ok', r.status === 200 && r.body.ok === true);
r = await call(env2, 'GET', '/api/state?token=' + encodeURIComponent(statsToken));
check('other session sees the empty chat right after the clear', r.status === 200 && Array.isArray(r.body.messages) && r.body.messages.length === 0);
// Age the listener's presence entry so the next poll triggers a heartbeat.
const presRaw = env2.CHAT_KV.store.get('presence');
const pres = JSON.parse(presRaw);
pres[statsToken] = Date.now() - 10 * 60 * 1000;
env2.CHAT_KV.store.set('presence', JSON.stringify(pres));
r = await call(env2, 'GET', '/api/state?token=' + encodeURIComponent(statsToken));
check('heartbeat poll still sees the empty chat', r.status === 200 && Array.isArray(r.body.messages) && r.body.messages.length === 0);
r = await call(env2, 'GET', '/api/state?token=' + encodeURIComponent(statsOwnerToken));
check('chat stays empty after the heartbeat (no resurrection)', r.status === 200 && Array.isArray(r.body.messages) && r.body.messages.length === 0);
r = await call(env2, 'GET', '/api/stats');
check('stats still count both sessions after the clear', r.status === 200 && r.body.stats.listeners === 1 && r.body.stats.moderators === 1 && r.body.stats.ownerOnline === true);
// Logout drops the presence entry, so the counts drop too.
r = await call(env2, 'POST', '/api/logout', { token: statsOwnerToken });
check('owner logout ok', r.status === 200 && r.body.ok === true);
r = await call(env2, 'GET', '/api/stats');
check('stats drop the moderator after logout', r.status === 200 && r.body.stats.moderators === 0 && r.body.stats.ownerOnline === false && r.body.stats.listeners === 1);

// 19. Side visuals: every banner image referenced in index.html exists
// in public/ and every side-visual link is an https URL. (The page is
// served from public/, so a missing banner file would show a broken
// image on wide screens.)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const html = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'index.html'), 'utf8');
const bannerRefs = [...html.matchAll(/<img src="(banner-[a-z-]+\.svg)"/g)].map(m => m[1]);
check('index.html references at least 15 banners', bannerRefs.length >= 15, `found ${bannerRefs.length}`);
for (const f of bannerRefs) {
  check(`banner file exists: ${f}`, fs.existsSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', f)));
}
const sideLinks = [...html.matchAll(/<aside class="sidevisuals[\s\S]*?<\/aside>/g)].flatMap(m => [...m[0].matchAll(/href="(https:[^"]+)"/g)].map(x => x[1]));
check('every side-visual link is https', sideLinks.length === bannerRefs.length && sideLinks.every(u => u.startsWith('https://')), `found ${sideLinks.length} links`);

console.log(`\nAll ${n} smoke checks passed.`);
