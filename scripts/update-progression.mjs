// Updates the current season in data/progression.js from Raider.IO and Warcraft Logs.
// Run by .github/workflows/update-progression.yml (daily), or locally: node scripts/update-progression.mjs
// Warcraft Logs needs an API client: set WCL_CLIENT_ID and WCL_CLIENT_SECRET (GitHub repo secrets);
// without them that part is skipped and everything else still updates.
//
// What it updates (current raid + sideRaids; in past seasons it only fills in missing pulls, see the end):
//   - raid ranks (world / region / realm)
//   - Mythic kill dates for newly killed bosses
//   - world / region / realm rank for every killed boss (Raider.IO guild boss rankings)
//   - best % for bosses still in progress
//   - Heroic kills
//   - from Warcraft Logs: progression pulls (up to and including the first kill), raid nights and time in
//     combat. Bosses in progress are refreshed every run; killed bosses only get the numbers they are missing,
//     so a number typed in by hand is kept (delete it to have it filled from the logs).
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';

const FILE = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'data', 'progression.js');
const GUILD = { region: 'us', realm: 'sargeras', name: 'Hello Kitty Club' };
const TZ = 'America/Chicago';
const API = 'https://raider.io';
const g = `region=${GUILD.region}&realm=${GUILD.realm}`;
const gname = encodeURIComponent(GUILD.name);

async function get(url) {
    if (process.env.RIO_FIXTURES) {
        const fx = JSON.parse(fs.readFileSync(process.env.RIO_FIXTURES, 'utf8'));
        if (!(url in fx)) throw new Error('no fixture for ' + url);
        return fx[url];
    }
    const r = await fetch(API + url, { headers: { 'User-Agent': 'hkc-website-progression-updater' } });
    if (!r.ok) throw new Error(r.status + ' ' + url);
    return r.json();
}
const day = iso => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const isHKC = e => e.guild && e.guild.name === GUILD.name && e.guild.realm && e.guild.realm.slug === GUILD.realm;
const rank3 = r => (r && (r.world || r.region || r.realm)) ? { world: r.world || undefined, region: r.region || undefined, realm: r.realm || undefined } : null;

function fmtObj(o) {
    if (!o) return 'null';
    const keys = ['killed', 'progress', 'pulls', 'nights', 'minutes', 'world', 'region', 'realm'];
    const parts = keys.filter(k => o[k] !== undefined && o[k] !== null).map(k => k + ': ' + (typeof o[k] === 'string' ? '"' + o[k] + '"' : o[k]));
    return '{ ' + parts.join(', ') + ' }';
}
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---- Warcraft Logs: Mythic progression pulls per boss ----
async function wclPulls(bossNames, since, until) {
    const id = process.env.WCL_CLIENT_ID, secret = process.env.WCL_CLIENT_SECRET;
    if (!id || !secret) { console.log('Warcraft Logs: no WCL_CLIENT_ID / WCL_CLIENT_SECRET, skipping pulls.'); return null; }
    const tr = await fetch('https://www.warcraftlogs.com/oauth/token', {
        method: 'POST',
        headers: { Authorization: 'Basic ' + Buffer.from(id + ':' + secret).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials'
    });
    if (!tr.ok) throw new Error('Warcraft Logs token ' + tr.status + ' (check the WCL_CLIENT_ID / WCL_CLIENT_SECRET secrets)');
    const token = (await tr.json()).access_token;
    const gql = async (query, variables) => {
        const r = await fetch('https://www.warcraftlogs.com/api/v2/client', {
            method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ query, variables })
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || j.errors) throw new Error('Warcraft Logs: ' + (j.errors ? j.errors.map(e => e.message).join('; ') : r.status));
        return j.data;
    };
    const gd = await gql('query($n:String!,$s:String!,$r:String!){guildData{guild(name:$n,serverSlug:$s,serverRegion:$r){id}}}',
        { n: GUILD.name, s: GUILD.realm, r: GUILD.region });
    const gid = gd.guildData.guild && gd.guildData.guild.id;
    if (!gid) throw new Error('Warcraft Logs has no guild ' + GUILD.name);
    // every report since the season started (no zone filter: some raid nights are logged under other zones)
    const reports = [];
    for (let page = 1; page < 20; page++) {
        const d = await gql('query($g:Int!,$s:Float,$e:Float,$p:Int){reportData{reports(guildID:$g,startTime:$s,endTime:$e,limit:100,page:$p){data{code} has_more_pages}}}', { g: gid, s: since, e: until || Date.now(), p: page });
        reports.push(...d.reportData.reports.data);
        if (!d.reportData.reports.has_more_pages) break;
    }
    const want = bossNames.map(n => [n, norm(n)]);
    const match = name => { const k = norm(name); const w = want.find(([, x]) => x === k) || want.find(([, x]) => x.startsWith(k) || k.startsWith(x)); return w && w[0]; };
    const pulls = [];
    for (const r of reports) {
        let d;
        try { d = await gql('query($c:String!){reportData{report(code:$c){startTime fights(killType:Encounters){name difficulty kill startTime endTime fightPercentage}}}}', { c: r.code }); }
        catch (e) { console.warn('  skipped report', r.code, e.message); continue; }
        const rep = d.reportData.report;
        for (const f of rep.fights || []) {
            const boss = f.difficulty === 5 && match(f.name);
            if (boss) pulls.push({ boss, start: rep.startTime + f.startTime, ms: f.endTime - f.startTime, kill: !!f.kill, pct: f.fightPercentage });
        }
    }
    pulls.sort((a, b) => a.start - b.start);
    const out = {};
    for (const [name] of want) {
        const list = [];
        for (const p of pulls.filter(x => x.boss === name)) {
            if (list.some(x => Math.abs(x.start - p.start) < 15000)) continue; // same pull logged by two people
            list.push(p);
            if (p.kill) break; // progression = up to and including the first kill
        }
        if (!list.length) continue;
        const nights = new Set(list.map(p => day(p.start))).size;
        const pcts = list.filter(p => !p.kill && typeof p.pct === 'number').map(p => p.pct);
        out[name] = { pulls: list.length, nights, minutes: Math.round(list.reduce((a, p) => a + p.ms, 0) / 60000),
            killed: list[list.length - 1].kill, best: pcts.length ? Math.round(Math.min(...pcts) * 10) / 10 : undefined };
    }
    console.log('Warcraft Logs:', reports.length, 'reports,', Object.keys(out).length, 'bosses with Mythic pulls');
    return out;
}

async function main() {
    let text = fs.readFileSync(FILE, 'utf8');
    const sandbox = { window: {} };
    vm.runInNewContext(text, sandbox);
    const D = sandbox.window.HKC_PROGRESSION;
    const cur = D.current;
    if (!cur.rio) throw new Error('current.rio (Raider.IO raid slug) is missing in data/progression.js');

    const raids = [{ obj: cur, main: true }, ...(cur.sideRaids || []).map(r => ({ obj: r, main: false }))];
    const sd = await get(`/api/v1/raiding/static-data?expansion_id=${cur.rioExpansion}`);
    const profile = await get(`/api/v1/guilds/profile?${g}&name=${gname}&fields=raid_rankings`);
    let details = null;
    try { details = (await get(`/api/guilds/details?${g}&guild=${gname}`)).guildDetails; } catch (e) { console.warn('details unavailable:', e.message); }

    // Warcraft Logs pulls for every boss this season (reports from 6 weeks before the first Mythic kill, or the last 120 days)
    let wcl = null;
    const allBosses = raids.flatMap(r => r.obj.bosses);
    const firstKill = allBosses.map(b => b.mythic && b.mythic.killed).filter(Boolean).sort()[0];
    const since = firstKill ? new Date(firstKill + 'T00:00:00Z').getTime() - 42 * 864e5 : Date.now() - 120 * 864e5;
    try { wcl = await wclPulls(allBosses.map(b => b.name), since); } catch (e) { console.warn('Warcraft Logs unavailable:', e.message); }

    let changed = false;
    const head = text.slice(0, text.indexOf('history: ['));
    let newHead = head;

    for (const { obj: raid, main } of raids) {
        const sr = sd.raids.find(r => r.slug === raid.rio);
        if (!sr) { console.warn('Raider.IO has no raid', raid.rio, '- season may have changed; skipping'); continue; }
        const encBy = Object.fromEntries(sr.encounters.map(e => [norm(e.name), e.slug]));
        const prog = details && details.raidProgress && details.raidProgress.find(r => r.raid === raid.rio);
        const att = details && details.raidAttempt && details.raidAttempt.find(r => r.raid === raid.rio);
        // world / region / realm rank of each boss kill (the endpoint the Raider.IO guild page uses)
        let bossRanks = {};
        try {
            const j = await get(`/api/guilds/raid-rankings?raid=${raid.rio}&difficulty=mythic&${g}&guild=${gname}`);
            for (const x of (j && j.bossRankings) || []) if (x.boss && x.ranks) bossRanks[x.boss] = rank3(x.ranks);
        } catch (e) { console.warn('boss ranks unavailable for', raid.rio + ':', e.message); }
        const heroicDone = new Set(((prog && prog.encountersDefeated && prog.encountersDefeated.heroic) || []).map(e => e.slug));

        // raid ranks
        const rr = profile.raid_rankings && profile.raid_rankings[raid.rio] && rank3(profile.raid_rankings[raid.rio].mythic);
        if (JSON.stringify(rr) !== JSON.stringify(rank3(raid.ranks))) {
            const ranksTxt = rr ? fmtObj(rr) : 'null';
            const re = main ? /(current: \{[\s\S]*?ranks: )(null|\{[^}]*\})/ : new RegExp('(name: "' + esc(raid.name) + '",[\\s\\S]*?ranks: )(null|\\{[^}]*\\})');
            newHead = newHead.replace(re, (m, a) => a + ranksTxt);
            console.log(raid.name || raid.raid, 'ranks ->', ranksTxt); changed = true;
        }

        // the last boss of a full Mythic clear: its world rank equals the raid's world rank
        const killDates = raid.bosses.map(x => x.mythic && x.mythic.killed).filter(Boolean);
        const lastDay = killDates.length === raid.bosses.length ? killDates.slice().sort().pop() : null;
        const finalKill = lastDay && killDates.filter(d => d === lastDay).length === 1 ? lastDay : null;

        for (const b of raid.bosses) {
            const slug = encBy[norm(b.name)];
            if (!slug) { console.warn('no Raider.IO encounter for', b.name); continue; }
            const before = JSON.stringify({ h: b.heroic, m: b.mythic });
            const m = b.mythic ? { ...b.mythic } : null;
            let mm = m;
            const heroic = b.heroic || heroicDone.has(slug);

            if (!(m && m.killed)) {
                const k = await get(`/api/v1/guilds/boss-kill?${g}&guild=${gname}&raid=${raid.rio}&boss=${slug}&difficulty=mythic`);
                if (k && k.kill && k.kill.defeatedAt) {
                    mm = { killed: day(k.kill.defeatedAt) }; // pulls/nights/time are filled from Warcraft Logs below
                } else {
                    const a = att && att.encounters && (att.encounters.mythic || []).find(e => e.slug === slug);
                    if (a && a.pullCount) {
                        const best = Math.round(a.bestPercent * 10) / 10;
                        mm = m ? { ...m } : {};
                        if (typeof mm.progress !== 'number' || best < mm.progress) mm.progress = best;
                        if (!mm.pulls && !(wcl && wcl[b.name])) mm.pulls = a.pullCount; // only when there are no logs
                    }
                }
            }
            if (mm && mm.killed && bossRanks[slug]) {
                const r = bossRanks[slug];
                for (const k of ['world', 'region', 'realm']) if (r[k]) mm[k] = r[k];
            } else if (mm && mm.killed) {
                const br = await get(`/api/v1/raiding/boss-rankings?raid=${raid.rio}&boss=${slug}&difficulty=mythic&${g}`);
                const e = (br.bossRankings || []).find(isHKC);
                if (e) { mm.region = e.regionRank || mm.region; mm.realm = e.rank || mm.realm; }
                const newKill = !(m && m.killed);
                if (rr && rr.world && mm.world === undefined && (newKill || mm.killed === finalKill)) mm.world = rr.world;
            }
            const w = wcl && wcl[b.name];
            if (w && mm && mm.killed) {
                for (const k of ['pulls', 'nights', 'minutes']) if (!mm[k] && w.killed) mm[k] = w[k];
            } else if (w && !w.killed) {
                mm = mm ? { ...mm } : {};
                for (const k of ['pulls', 'nights', 'minutes']) mm[k] = Math.max(mm[k] || 0, w[k]); // never lower (a night may be unlogged)
                if (typeof w.best === 'number' && (typeof mm.progress !== 'number' || w.best < mm.progress)) mm.progress = w.best;
            }
            const after = JSON.stringify({ h: heroic, m: mm });
            if (after !== before) {
                const re = new RegExp('(\\{ name: "' + esc(b.name) + '", icon: \\d+, heroic: )(true|false)(, mythic: )(null|\\{[^}]*\\})( \\})');
                if (!re.test(newHead)) { console.warn('could not find line for', b.name); continue; }
                newHead = newHead.replace(re, (x, a, _h, c, _m, e) => a + heroic + c + fmtObj(mm) + e);
                console.log(b.name, '->', heroic ? 'H' : '-', fmtObj(mm)); changed = true;
            }
        }
    }

    // Past seasons: a boss killed in the last year with no pulls / nights / time gets them from Warcraft Logs,
    // searching only the logs around that raid's kills. Numbers already there are never changed.
    let tail = text.slice(head.length);
    const yearAgo = new Date(Date.now() - 365 * 864e5).toLocaleDateString('en-CA', { timeZone: TZ });
    const gaps = D.history.flatMap(s => (s.raids || []).flatMap(r => r.bosses))
        .filter(b => b.mythic && b.mythic.killed && b.mythic.killed >= yearAgo && !b.mythic.pulls);
    if (gaps.length) {
        const kills = gaps.map(b => b.mythic.killed).sort();
        const from = new Date(kills[0] + 'T00:00:00Z').getTime() - 42 * 864e5;
        const to = new Date(kills[kills.length - 1] + 'T00:00:00Z').getTime() + 2 * 864e5;
        let w = null;
        try { w = await wclPulls(gaps.map(b => b.name), from, to); } catch (e) { console.warn('Warcraft Logs unavailable for past seasons:', e.message); }
        for (const b of gaps) {
            const x = w && w[b.name];
            if (!x || !x.killed) { console.log(b.name, '(past season): no logged Mythic kill found'); continue; }
            const mm = { ...b.mythic, pulls: x.pulls, nights: x.nights, minutes: x.minutes };
            const re = new RegExp('(\\{ name: "' + esc(b.name) + '", icon: \\d+, heroic: (?:true|false), mythic: )\\{[^}]*\\}');
            if (!re.test(tail)) { console.warn('could not find line for', b.name); continue; }
            tail = tail.replace(re, (x0, a) => a + fmtObj(mm));
            console.log(b.name, '(past season) ->', fmtObj(mm)); changed = true;
        }
    }

    if (!changed) { console.log('No changes.'); return; }
    const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ });
    newHead = newHead.replace(/updated: "\d{4}-\d{2}-\d{2}"/, 'updated: "' + today + '"');
    text = newHead + tail;
    vm.runInNewContext(text, { window: {} }); // sanity check: still valid JS
    fs.writeFileSync(FILE, text);
    console.log('data/progression.js updated.');
}

main().catch(e => { console.error(e); process.exit(1); });
