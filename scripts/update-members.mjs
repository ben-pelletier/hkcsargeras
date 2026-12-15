// Updates the raider cards on members.html from Raider.IO: item level, spec and character picture.
// Run by .github/workflows/update-progression.yml (daily), or locally: node scripts/update-members.mjs
//
// Who is on the roster, their roles and their order stay exactly as typed in members.html.
// For each card it looks up the character named on it (realm taken from its Armory link) and updates:
//   - the item level ("331 ilvl"), from the gear the character has equipped
//   - the spec line ("Blood Death Knight"), but only if the new spec fits one of the roles shown on
//     the card, so a tank who is playing DPS for a night does not move sections
//   - the picture address, if Blizzard has given the character a new one (for example after a transfer)
// A character Raider.IO cannot find is left as it is.
import fs from 'node:fs';

const FILE = new URL('../members.html', import.meta.url);
const API = 'https://raider.io';

async function get(url) {
    if (process.env.RIO_FIXTURES) {
        const fx = JSON.parse(fs.readFileSync(process.env.RIO_FIXTURES, 'utf8'));
        if (!(url in fx)) throw new Error('no fixture for ' + url);
        return fx[url];
    }
    const r = await fetch(API + url, { headers: { 'User-Agent': 'hkc-website-roster-updater' } });
    if (!r.ok) throw new Error(r.status + ' ' + url);
    return r.json();
}

const ROLE = { TANK: 'tank', HEALING: 'healing', DPS: 'dps' };

let text = fs.readFileSync(FILE, 'utf8');
const cards = [...text.matchAll(/<a class="raider-card[^"]*" href="https:\/\/worldofwarcraft\.blizzard\.com\/en-us\/character\/us\/([^/"]+)\/[^"]+"[\s\S]*?<\/a>/g)];
let changed = 0, missing = 0;

for (const m of cards) {
    const card = m[0], realm = m[1];
    const name = (card.match(/<span class="rc-info"><b>([^<]+)<\/b>/) || [])[1];
    if (!name) continue;
    let p;
    try {
        p = await get(`/api/v1/characters/profile?region=us&realm=${encodeURIComponent(realm)}&name=${encodeURIComponent(name)}&fields=gear`);
    } catch (e) { console.warn(`${name}-${realm}: not found (${e.message})`); missing++; continue; }

    let next = card;
    const il = p.gear && p.gear.item_level_equipped;
    if (il) next = next.replace(/<small>\d+ ilvl<\/small>/, `<small>${Math.floor(il)} ilvl</small>`);

    const roles = [...card.matchAll(/rc-role role-([a-z]+)/g)].map(x => x[1]);
    if (p.active_spec_name && p.class && roles.includes(ROLE[p.active_spec_role])) {
        next = next.replace(/(<span class="rc-info"><b>[^<]+<\/b><span>)[^<]+(<\/span>)/, `$1${p.active_spec_name} ${p.class}$2`);
    }

    const pic = p.thumbnail_url && p.thumbnail_url.match(/^(https:\/\/render\.worldofwarcraft\.com\/[^?]+)-avatar\.jpg/);
    if (pic) next = next.replace(/src="https:\/\/render\.worldofwarcraft\.com\/[^"]+-main-raw\.png"/, `src="${pic[1]}-main-raw.png"`);

    if (next !== card) {
        text = text.replace(card, () => next); changed++;
        const what = (re, s) => (s.match(re) || [])[1];
        console.log(`${name}: ${what(/<small>(\d+) ilvl/, card)} -> ${what(/<small>(\d+) ilvl/, next)} ilvl, ` +
            `${what(/<\/b><span>([^<]+)/, card)} -> ${what(/<\/b><span>([^<]+)/, next)}`);
    }
}

if (changed) fs.writeFileSync(FILE, text);
console.log(`${cards.length} raider cards, ${changed} updated, ${missing} not found on Raider.IO.`);
