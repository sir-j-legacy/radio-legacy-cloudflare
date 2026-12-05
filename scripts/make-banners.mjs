// Generate banner visuals (SVG images) for the wide-screen side columns
// of radiochat.sir-j.shop. Each banner is a standalone image that links
// to SIR-J on that platform — NOT a link list in a panel (the user
// explicitly rejected panels: "NE PANELY S ODKAZY. VIZUALY S ODKAZY").
// The platform logos are inlined (SVG used as <img> cannot load
// external files), so the banners are fully self-contained.
// Run: node scripts/make-banners.mjs  (writes public/banner-*.svg)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(dir, '..', 'public');

const LOGO_SIZE = 66; // px, inside a 640x160 banner
const LOGO_X = 38, LOGO_Y = 47;

function extractLogo(file) {
  const svg = fs.readFileSync(path.join(pub, file), 'utf8');
  const vb = svg.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number); // [minX, minY, w, h]
  const style = svg.match(/<style>[\s\S]*?<\/style>/)?.[0] || '';
  let inner = svg
    .replace(/<svg[^>]*>/, '')
    .replace(/<\/svg>\s*$/, '')
    .replace(/<style>[\s\S]*?<\/style>/, '')
    .replace(/<title>[^<]*<\/title>/, '')
    .trim();
  return { vb, style, inner };
}

function logoGroup(file) {
  const { vb, style, inner } = extractLogo(file);
  const [minX, minY, w] = vb;
  const s = LOGO_SIZE / w;
  const transform = `translate(${LOGO_X},${LOGO_Y}) scale(${s}) translate(${-minX},${-minY})`;
  // simple-icons paths carry no fill of their own (fill lives on the
  // outer <svg>), so set white on the group; Anghami brings its own
  // colours via its <style> block.
  const isSimple = file !== 'anghami.svg';
  return `${style}<g transform="${transform}"${isSimple ? ' fill="#ffffff"' : ''}>${inner}</g>`;
}

function shopMark() {
  return `<rect x="${LOGO_X}" y="${LOGO_Y}" width="${LOGO_SIZE}" height="${LOGO_SIZE}" rx="12" fill="#ff0000"/>` +
    `<text x="${LOGO_X + LOGO_SIZE / 2}" y="${LOGO_Y + 43}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="26" font-weight="700" fill="#ffffff">S-J</text>`;
}

// Monogram mark for platforms whose official logo SVG is not in
// public/ yet (same idea as the shop's S-J square). The banner text
// next to it always names the platform, so the mark is only a visual
// cue, not the identity. Replace with the real logo when available.
// Bandzone brand colour is not verified, so it uses neutral silver.
function markMark(text, bg, fontSize = 26) {
  return `<rect x="${LOGO_X}" y="${LOGO_Y}" width="${LOGO_SIZE}" height="${LOGO_SIZE}" rx="12" fill="${bg}"/>` +
    `<text x="${LOGO_X + LOGO_SIZE / 2}" y="${LOGO_Y + 43}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="${fontSize}" font-weight="700" fill="#ffffff">${text}</text>`;
}

const banners = [
  // Added 5 Dec 2026, verified live 5 Dec 2026 13:37 GMT on the artist
  // page: "Artist Playlists" holds exactly one playlist named after
  // SIR-J, "SIR-J Radio" https://open.spotify.com/playlist/37i9dQZF1E4vUUoK6tOJC6
  // ("With Alis-N-Vibs, Meya Moe, Buster Blanco and more"). The user asked
  // 4 Dec 2026 that the left column start at Spotify with the playlist,
  // so this banner goes first on the left, above the Spotify artist banner.
  { file: 'banner-spotify-playlist.svg', logo: 'spotify.svg', brand: '#1DB954', main: 'SIR-J Radio', sub: 'Spotify playlist' },
  { file: 'banner-spotify.svg', logo: 'spotify.svg', brand: '#1DB954', main: 'SIR-J', sub: 'Spotify' },
  { file: 'banner-applemusic.svg', logo: 'applemusic.svg', brand: '#fa57c1', main: 'SIR-J', sub: 'Apple Music' },
  { file: 'banner-youtube.svg', logo: 'youtube.svg', brand: '#ff0000', main: 'SIR-J', sub: 'YouTube' },
  { file: 'banner-anghami.svg', logo: 'anghami.svg', brand: '#7b2ff7', main: 'SIR-J', sub: 'Anghami' },
  { file: 'banner-instagram.svg', logo: 'instagram.svg', brand: '#E1306C', main: 'SIR-J', sub: 'Instagram' },
  { file: 'banner-facebook.svg', logo: 'facebook.svg', brand: '#1877F2', main: 'SIR-J', sub: 'Facebook' },
  { file: 'banner-shop.svg', logo: null, brand: '#ff0000', main: 'SIR-J.SHOP', sub: 'Official shop' },
  // Added 5 Dec 2026, from the user's own PLATFORMY list (27 Apr 2026
  // screenshot) and verified live 5 Dec 2026: TikTok @alordofrap
  // (SIR-J, 98 followers, 85 videos), Bandzone bandzone.cz/sir
  // (Sir-J, incl. EXIT / SIR-J SHIT), Telegram @alordofrap (SIR-J),
  // Twitch twitch.tv/arystokrattv (ArystokratTV, 20 followers,
  // Just Chatting; page itself does not say SIR-J, the link is the
  // user's own). Left column stays music-first, starting at Spotify.
  { file: 'banner-bandzone.svg', mark: ['BZ', '#9ca3af'], brand: '#9ca3af', main: 'SIR-J', sub: 'Bandzone' },
  { file: 'banner-tiktok.svg', mark: ['♪', '#FE2C55', 34], brand: '#FE2C55', main: 'SIR-J', sub: 'TikTok' },
  { file: 'banner-telegram.svg', mark: ['TG', '#229ED9'], brand: '#229ED9', main: 'SIR-J', sub: 'Telegram' },
  { file: 'banner-twitch.svg', mark: ['TW', '#9146FF'], brand: '#9146FF', main: 'ArystokratTV', sub: 'Twitch' },
  // Added 5 Dec 2026, from the user's own PLATFORMY list (27 Apr 2026
  // screenshot), all verified live 5 Dec 2026: X @witenigga (page title
  // "SIR-J (@WITENIGGA) / X"), LinkedIn linkedin.com/in/alordofrap
  // (profile title "S I R - J"), Pinterest pinterest.com/alordofrap
  // (profile "SIR-J OFFICIAL (ALORDOFRAP)"), Snapchat
  // snapchat.com/add/alordofrap (page shows SIR-J / alordofrap).
  // Logos are real Simple Icons SVGs (x/pinterest/snapchat from
  // cdn.simpleicons.org, linkedin from jsdelivr — cdn.simpleicons.org
  // returned 404 for it). X's accent bar is white: X brand is black,
  // invisible on the dark banner. All go in the RIGHT (social) column.
  // NOT added from the same list, on purpose: Deezer profile
  // 361409595 (404 on /cs, /us and /en), VK vk.com/sirjofficial
  // (bot challenge page, content unverifiable), KeepMeLive
  // keepme.live/u/arystokrat-tv (domain now serves a parked/ad page,
  // not his profile). WhatsApp numbers, Skype, PayPal, e-mail,
  // Discord and PenUp are private contacts, not public platforms.
  { file: 'banner-x.svg', logo: 'x.svg', brand: '#ffffff', main: 'SIR-J', sub: 'X (Twitter)' },
  { file: 'banner-linkedin.svg', logo: 'linkedin.svg', brand: '#0A66C2', main: 'SIR-J', sub: 'LinkedIn' },
  { file: 'banner-pinterest.svg', logo: 'pinterest.svg', brand: '#E60023', main: 'SIR-J', sub: 'Pinterest' },
  { file: 'banner-snapchat.svg', logo: 'snapchat.svg', brand: '#FFFC00', main: 'SIR-J', sub: 'Snapchat' },
];

for (const b of banners) {
  const art = b.logo ? logoGroup(b.logo) : b.mark ? markMark(...b.mark) : shopMark();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="160" viewBox="0 0 640 160">\n` +
    `  <defs><clipPath id="r"><rect width="640" height="160" rx="14"/></clipPath></defs>\n` +
    `  <g clip-path="url(#r)">\n` +
    `    <rect width="640" height="160" fill="#1a1a1a"/>\n` +
    `    <rect width="8" height="160" fill="${b.brand}"/>\n` +
    `    ${art}\n` +
    `    <text x="130" y="72" font-family="Arial, Helvetica, sans-serif" font-size="34" font-weight="700" fill="#ffffff">${b.main}</text>\n` +
    `    <text x="130" y="110" font-family="Arial, Helvetica, sans-serif" font-size="24" fill="#c0c0c0">${b.sub}</text>\n` +
    `  </g>\n` +
    `</svg>\n`;
  fs.writeFileSync(path.join(pub, b.file), svg);
  console.log(b.file, 'ok', svg.length, 'bytes');
}
