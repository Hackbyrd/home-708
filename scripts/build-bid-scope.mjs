// Builds docs/bid-scope.html from docs/bid-scope.json. The generated page is a
// design-library review page: Vite copies it and bid-scope-assets into the
// Cloudflare build and stamps the shared library navigation around it.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const docs = path.join(root, 'docs');
const assets = path.join(docs, 'bid-scope-assets');
const scope = JSON.parse(await fs.readFile(path.join(docs, 'bid-scope.json'), 'utf8'));

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

export function buildPage(data = scope) {
  const packages = data.packages.map((entry) => `<article class="card${entry.tone ? ` ${esc(entry.tone)}` : ''}"><p class="eyebrow">Bid ${esc(entry.id)}</p><h2>${esc(entry.title)}</h2><p>${esc(entry.detail)}</p></article>`).join('');
  const rules = data.rules.map((rule) => `<li>${esc(rule)}</li>`).join('');
  const appliances = data.appliances.map((entry) => `<tr><td>${esc(entry.brand)}</td><td><code>${esc(entry.model)}</code></td><td>${esc(entry.description)}</td></tr>`).join('');
  const bidets = data.bidets.map((entry) => `<tr><td>${esc(entry.room)}</td><td>${esc(entry.model)}</td><td>Bid B install + GFCI/rough-in check</td></tr>`).join('');
  const embedded = JSON.stringify(data.items).replaceAll('<', '\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f5f2ec"><title>Bid Scope · Home 708</title><link rel="stylesheet" href="bid-scope-assets/bid-scope.css"><script src="bid-scope-assets/bid-scope.js" defer></script></head><body>
<a class="skip" href="#main">Skip to bid scope</a>
<main id="main" class="bid-scope">
<section class="bid-hero"><p class="eyebrow">${esc(data.eyebrow)}</p><h1>${esc(data.headline)}</h1><p class="lead">${esc(data.lead)}</p></section>
<section class="grid" aria-label="Bid packages">${packages}</section>
<section class="section card warn"><h2>How to run the bid so numbers mean something</h2><ul class="rules">${rules}</ul></section>
<section class="section"><h2>Owner-selected Sub-Zero / Wolf / Cove appliances</h2><p>Owner-selected appliance models are listed for cabinet, rough-in and installation coordination. Bidders must state whether appliance supply, delivery, installation, panels/handles and ventilation accessories are included or excluded.</p><div class="table-wrap"><table><thead><tr><th>Brand</th><th>Model</th><th>Description</th></tr></thead><tbody>${appliances}</tbody></table></div></section>
<section class="section"><h2>Decided bidets: TOTO NEOREST</h2><p><strong>2x NEOREST LS matte white</strong> for the owner bathroom and second-floor half bathroom. <strong>3x NEOREST AS cotton white</strong> for the guest, penthouse and first-floor gym bathrooms. Bid B must include rough-in verification, GFCI outlets, shutoff locations, clearances, installation, commissioning and warranty registration; state whether toilets are owner-supplied or contractor-supplied. Confirm supply responsibility, return terms and warranty start before ordering; do not buy early and burn the return window or warranty.</p><div class="table-wrap"><table><thead><tr><th>Room</th><th>Decided toilet</th><th>Bid responsibility</th></tr></thead><tbody>${bidets}</tbody></table></div></section>
<section class="section"><h2>Master scope</h2><div class="filters"><input id="bid-search" placeholder="Search scope" aria-label="Search scope"><select id="bid-room" aria-label="Room"></select><select id="bid-floor" aria-label="Floor"></select><select id="bid-timeline" aria-label="Timeline"></select><select id="bid-contractor" aria-label="Contractor"></select><select id="bid-package" aria-label="Bid package"></select><button id="print-bid-scope" type="button">Print / PDF</button></div><p id="bid-count" role="status"></p><div id="bid-items" class="items"></div></section>
</main>
<footer class="site-footer"><span>Home 708 · Bid Scope</span><span>Security and access details are provided separately to the selected specialist.</span></footer>
<script id="bid-scope-data" type="application/json">${embedded}</script>
</body></html>`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await fs.mkdir(assets, { recursive: true });
  for (const file of ['bid-scope.css', 'bid-scope.js']) {
    await fs.copyFile(path.join(root, 'scripts/design-library', file), path.join(assets, file));
  }
  await fs.writeFile(path.join(docs, 'bid-scope.html'), buildPage());
  console.log(`bid-scope.html written with ${scope.items.length} scope items`);
}
