# Hello Kitty Club — Sargeras US

Website for the Hello Kitty Club World of Warcraft guild, live at https://www.hkcsargeras.com. The code lives on GitHub (ben-pelletier/hkcsargeras) and the site is served from its own server.

## Pages

- `index.html` — Home
- `history.html` — Guild history and HKC @ Blizzcon
- `progression.html` — Raid progression, ranks and raid history
- `members.html` — Leadership and raiders
- `gallery.html` — Images and videos
- `policies.html` — Guidelines, Policies & Procedures
- `coming-soon.html` — Placeholder for HKC Guild Tools
- `404.html` — Page shown for broken links
- `terms.html`, `privacy.html`, `cookies.html`, `store-policy.html`, `accessibility.html`, `ai-usage.html` (AI Usage) — Legal pages

## Shared files

- `styles.css` — All site styling
- `js/layout.js` — The menu bar, quick links and footer for every page (edit the lists at the top to change links everywhere)
- `js/bg-slideshow.js` — Cycling Midnight loading-screen backgrounds
- `js/lightbox.js` — Photo viewer
- `js/page-timeline.js` — Sticky sidebar timeline (Progression, Gallery)
- `js/progression.js` — Builds the Progression page from `data/progression.js`
- `js/home.js`, `js/history.js`, `js/members.js`, `js/gallery.js` — Page-specific behaviour
- `sitemap.xml`, `robots.txt` — For search engines
- `images/` — All site images

## Updating raid progression

All boss kills, pulls and ranks live in `data/progression.js`. Edit the numbers there (instructions are at the top of the file) and the Progression page updates itself.

The current raid updates itself once a day (`.github/workflows/update-progression.yml` runs `scripts/update-progression.mjs`). From Raider.IO it fills in new Mythic kills, Heroic kills and the World / Region / Realm rank of every boss; from Warcraft Logs it fills in progression pulls, raid nights and time in combat. Warcraft Logs needs two repository secrets, `WCL_CLIENT_ID` and `WCL_CLIENT_SECRET` (an API client from https://www.warcraftlogs.com/api/clients). Numbers typed in by hand for a killed boss are kept; delete one to have it filled from the logs.

The same daily job also updates the raider cards on the Members page from Raider.IO (`scripts/update-members.mjs`): item level, spec and character picture. Who is on the roster, their roles and their order stay as typed in `members.html`; to add or remove a raider, edit that file. To run it on demand: GitHub → Actions → Update raid progression → Run workflow. When a new season starts, move the current raid into `history` and set `rio` / `rioExpansion` for the new raid.

## Updating the site

Edit the files, then from this folder run:

```
git add -A
git commit -m "Describe the change"
git push
```

The live site updates from the repository after each push. Pull first if the daily progression update has committed since your last push: `git pull --rebase`.
