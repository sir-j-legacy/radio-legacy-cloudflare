# RADIO LEGACY — Cloudflare Pages verze

Cloudflare Pages verze aplikace z `~/workspace/radio-legacy-public/`
(server.js + index.html). **Není nasazená, jen připravený kód.**
Frontend je stejný, backend je předělaný z běžícího Node serveru
s `data.json` na Pages Functions + jedno KV úložiště.

English summary at the bottom.

## Co je uvnitř

| Soubor | Co je |
| --- | --- |
| `public/index.html` | Frontend, **zkopírovaný beze změny** z `radio-legacy-public/index.html` (logo, Play, PAGE / REFRESH / SIRJ.SHOP, chat, barvy, maskování sprostých slov) |
| `functions/api/[[route]].js` | Celé API v jednom catch-all Function: `GET /api/state`, `POST /api/login`, `/api/logout`, `/api/change`, `/api/messages`, `/api/messages/:id/edit`, `/api/messages/:id/delete`, `/api/clear` — stejné tvary odpovědí, stejné statusy a chybové texty jako originál |
| `wrangler.toml` | Pages projekt `radio-legacy`, výstup `public`, KV binding `CHAT_KV` (ID je zatím zástupný text — doplnit po vytvoření KV, viz krok 2) |
| `tests/smoke.mjs` | 25 kontrol API s mock KV v Node (bez nasazení): `node tests/smoke.mjs` — všechny prošly |

## Chování — stejné jako originál

- SIR-J: červené jméno i text (`#ef4444`), ostatní moderátoři bílí (`#ffffff`), posluchači barva z palety pro jméno i text.
- Nejnovější zprávy nahoře; chat se maže každý den o půlnoci (Europe/Prague).
- `ban <jméno>` (jakákoliv velikost písmen), jen moderátor: 24 hodin od moderátora, 72 hodin od SIR-J; vyhozený vidí hlášku velkými písmeny (bíle / červeně) při dalším pollingu.
- Edit / delete jen vlastní zprávy; reply s citací; `<CHAT>` červené a klikací jen pro SIR-J (smaže celý chat po potvrzení).
- Přihlášení: moderátor e-mail + jméno (bez hesla), posluchač jen jméno. Token v `localStorage`, jako v originále.
- Rádio se pouští ručně tlačítkem Play, žádný autoplay; stream je pořád `https://hello.citrus3.com:2020/public/radiolegacy` — hraje ho prohlížeč návštěvníka, ne server.

## Nasazení — free plán, bez karty (Cloudflare účet stačí e-mail)

### 1. Účet a kód
1. Založte si účet na https://dash.cloudflare.com — jen e-mail, **karta se nezadává**.
2. Dejte tento adresář na GitHub (např. nový repozitář `radio-legacy-cloudflare`), nebo ho nasaďte z počítače přes Wrangler (krok 3b).

### 2. KV úložiště (chat, sessiony, bany) — MUSÍ vzniknout před prvním použitím
Dashboard: **Workers & Pages → KV → Create namespace**, jméno např. `radio-legacy-chat` → **Create**.
Zkopírujte **ID** namespace a vložte ho do `wrangler.toml` místo `REPLACE_WITH_YOUR_KV_ID` (a preview ID místo `REPLACE_WITH_YOUR_KV_PREVIEW_ID`).

Nebo přes CLI (po `wrangler login`):
```bash
wrangler kv namespace create CHAT_KV
wrangler kv namespace create CHAT_KV --preview
```
Výstupní ID vložte do `wrangler.toml`. Bez tohoto kroku API vrací 500
`CHAT_KV binding is missing`.

### 3a. Nasazení přes dashboard (bez příkazové řádky)
1. Dashboard: **Workers & Pages → Create → Pages → Connect to Git**.
2. Vyberte repozitář s tímto adresářem. Framework preset: **None**.
   Build output directory: `public`. Root directory: adresář tohoto projektu (pokud je repozitář jen tento projekt, nechte prázdné).
3. **Deploy site**. První adresa bude např. `https://radio-legacy.pages.dev`.
4. Po nasazení: projekt → **Settings → Functions → KV namespace bindings → Add binding**: Variable name `CHAT_KV`, KV namespace `radio-legacy-chat` → **Save** a **Redeploy** (bez redeploye binding neplatí).

### 3b. Nasazení přes Wrangler (z počítače)
```bash
npm install -g wrangler   # nebo: npx wrangler
wrangler login
wrangler pages deploy public --project-name radio-legacy
```
Funkce v `functions/` se nasadí automaticky s projektem.

### 4. Vlastní doména `radiochat.sir-j.shop` (free plán, HTTPS zdarma)
1. V projektu: **Custom domains → Set up a custom domain** → zadejte `radiochat.sir-j.shop`.
2. V DNS tam, kde je `sir-j.shop` spravovaná, přidejte záznam:
   `CNAME  radiochat  →  radio-legacy.pages.dev` (proxied / oranžový mráček, pokud je DNS na Cloudflare).
   Pokud je `sir-j.shop` už na Cloudflare nameserverech, Cloudflare záznam přidá sám.
3. Cloudflare sám vystaví HTTPS certifikát (pár minut). Pak přidejte odkaz/tlačítko na `https://radiochat.sir-j.shop` do obchodu sir-j.shop.
4. Původní `radio-legacy.pages.dev` adresa zůstane funkční jako záloha.

### 5. Ověření
Otevřete `https://radio-legacy.pages.dev` (nebo doménu), přihlaste se jako posluchač, napište zprávu, otevřete stránku v druhém prohlížeči / anonymním okně — zpráva musí být vidět i tam. Zkuste přihlášení jako moderátor SIR-J a `ban <jméno>` na testovací jméno.

## Limity — co NEJDE replikovat věrně (čtěte před nasazením)

1. **Žádný `data.json` / disk.** Functions nemají zapisovatelný souborový systém. Celý stav (zprávy, sessiony, bany, kicked) je jeden KV klíč `state` = celé JSON. Při výpadku KV je chat prázdný, dokud se KV nevrátí.
2. **Žádný běžící proces.** Původní `setInterval` na půlnoční mazání neexistuje — purge se kontroluje na začátku každého API požadavku. Mazání o půlnoci tedy proběhne až při prvním požadavku po půlnoci (Europe/Prague). To je v praxi stejné, protože bez návštěvníka není co mazat.
3. **KV není atomické.** Dvě zprávy odeslané ve stejné chvíli se čtou jako stejný starý stav a druhá může přepsat první (last-write-wins). U malého chatu s pár lidmi je to vzácné; u rušného chatu by to ztrácelo zprávy. Originál s `data.json` tento problém neměl (jeden proces, synchronní zápis).
4. **KV je eventually consistent.** Zpráva se po odeslání může v jiném regionu objevit až za desítky sekund (obvykle jednotky sekund). Frontend polluje každých 5 s, takže zpoždění je vidět jako pomalejší chat.
5. **Free limity Cloudflare (2026):** Functions 100 000 požadavků/den; KV free cca 100 000 čtení/den a 1 000 zápisů/den. Frontend polluje každých 5 s = cca 17 000 KV čtení denně na jednoho uživatele, který má stránku otevřenou celý den. Pár souběžných posluchačů je v pohodě, desítky celodenních už by limit čtení vyčerpaly — pak API přestane odpovídat do dalšího dne (nic se neúčtuje, karta není zadaná, takže žádné překvapivé stržení).
6. **Velikost stavu:** jedna KV hodnota max 25 MB. Chat se maže denně o půlnoci, takže se tam nedostane.
7. **Wrangler tu nebyl nainstalovaný**, takže `wrangler pages dev` smoke test neproběhl. Místo toho proběhl Node test `tests/smoke.mjs` (25 kontrol, všechny prošly) proti stejnému souboru Function s mock KV. První ostré nasazení je potřeba zkontrolovat podle kroku 5.

## English summary

Cloudflare Pages port of RADIO LEGACY. Static frontend copied verbatim
(`public/index.html`); the Node server is reimplemented as one Pages
Function (`functions/api/[[route]].js`) with identical API shapes, using a
single KV namespace (`CHAT_KV`, one `state` key) instead of `data.json`.
Free plan, no credit card. Deploy: create the KV namespace, put its ID in
`wrangler.toml`, deploy via dashboard (Git → Pages, output `public`) or
`wrangler pages deploy public --project-name radio-legacy`, then add the
custom domain `radiochat.sir-j.shop` (CNAME `radiochat` →
`radio-legacy.pages.dev`, HTTPS automatic). Limits: no atomic writes
(last-write-wins races), KV eventual consistency, midnight purge runs on
first request after midnight, and the 5 s polling counts against the KV
free read quota (~17k reads/day per always-open user).
