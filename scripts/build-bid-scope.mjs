// Builds the master bid dashboard and the three contractor bid pages from
// docs/bid-scope.json. These are design-library review pages: Vite copies them
// and bid-scope-assets into the Cloudflare build and stamps shared navigation.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FOOTPRINT, HOUSE, ROOMS } from '../data/blueprint.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const docs = path.join(root, 'docs');
const assets = path.join(docs, 'bid-scope-assets');
const scope = JSON.parse(await fs.readFile(path.join(docs, 'bid-scope.json'), 'utf8'));
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

const FLOORS = [
  { id: 'entry', number: 1, title: 'Entry level', subtitle: 'Office, media/gym, studio, garage', footprint: FOOTPRINT.full, plan: 'design-review-assets/floor-1-plan.webp' },
  { id: 'main', number: 2, title: 'Main level', subtitle: 'Kitchen, great room, dining, terrace', footprint: FOOTPRINT.full, plan: 'design-review-assets/floor-2-plan.webp' },
  { id: 'upper', number: 3, title: 'Upper level', subtitle: 'Owner suite, bedrooms, laundry', footprint: FOOTPRINT.upper, plan: 'design-review-assets/floor-3-plan.webp' },
  { id: 'penthouse', number: 4, title: 'Penthouse', subtitle: 'Loft, bedroom 5, terraces', footprint: FOOTPRINT.full, plan: 'design-review-assets/floor-4-plan.webp' },
];

const ROOM_NAMES = {
  entry: { office: 'Office', media: 'Media / gym', gallery: 'Gallery', centerHall: 'Entrance hall', studio: 'Studio', hall: 'Hall', bath3: 'Gym bath', elevator: 'Elevator', rearHall: 'Rear hall', mechanical: 'Mechanical', garage: 'Garage' },
  main: { dining: 'Dining', living: 'Living', butlerMenu: 'Butler pantry', pantry: 'Pantry', powder: 'Half bath', kitchen: 'Kitchen', great: 'Great room', sun: 'Sunroom', stairHall: 'Stair hall', terrace: 'Terrace' },
  upper: { bed3: 'Bedroom 3', bath2: 'Guest bath', bed2: 'Bedroom 2', laundry: 'Laundry', ownerBath: 'Owner bath', ownerCloset: 'Owner closet', ownerSuite: 'Owner suite', retreat: 'Retreat', upperHall: 'Hall', wetBar: 'Wet bar' },
  penthouse: { loft: 'Loft', bed5: 'Bedroom 5', guestCloset: 'Closet', guestEntry: 'Entry', bath4: 'Penthouse bath', wetBar: 'Wet bar', sunTerrace: 'Sun terrace', diningTerrace: 'Dining terrace', livingTerrace: 'Living terrace' },
};

// Which bid package owns each blueprint room. A is the union of B and C.
const ROOM_BID = {
  'entry.office': 'C', 'entry.media': 'C', 'entry.gallery': 'C', 'entry.centerHall': 'C', 'entry.studio': 'C', 'entry.bath3': 'B', 'entry.garage': 'Specialist',
  'main.dining': 'C', 'main.living': 'C', 'main.butlerMenu': 'B', 'main.pantry': 'B', 'main.powder': 'B', 'main.kitchen': 'B', 'main.great': 'C', 'main.sun': 'C', 'main.terrace': 'C',
  'upper.bed3': 'C', 'upper.bath2': 'B', 'upper.bed2': 'C', 'upper.laundry': 'B', 'upper.ownerBath': 'B', 'upper.ownerCloset': 'C', 'upper.ownerSuite': 'C', 'upper.retreat': 'C', 'upper.wetBar': 'B',
  'penthouse.loft': 'C', 'penthouse.bed5': 'C', 'penthouse.guestCloset': 'C', 'penthouse.bath4': 'B', 'penthouse.wetBar': 'B', 'penthouse.sunTerrace': 'C', 'penthouse.diningTerrace': 'C', 'penthouse.livingTerrace': 'C',
};

const ROOM_CARDS = [
  { floor: 'Floor 1', room: 'Media room / gym', bid: 'C', image: 'design-library-assets/first-floor-media-room.jpg.webp', summary: 'Sliding door, gym floor, mirrors/storage, TV wall and cardio layout.' },
  { floor: 'Floor 1', room: 'Primary office', bid: 'C', image: 'design-library-assets/first-floor-home-office.jpg.webp', summary: 'Built-ins, desk orientation, power/network, lighting and shade rough-in.' },
  { floor: 'Floor 1', room: 'Gym bathroom', bid: 'B', image: 'design-library-assets/third-floor-shared-bath-bedroom-2-3.jpg.webp', summary: 'Full bath, linear drain, anti-fog mirror, heated towel bar, NEOREST AS.' },
  { floor: 'Floor 2', room: 'Kitchen', bid: 'B', image: 'design-library-assets/second-floor-main-kitchen.jpg.webp', summary: 'Full Wolf range, speed + steam + warming stack, panel-ready Sub-Zero/Cove, Galley sink direction.' },
  { floor: 'Floor 2', room: 'Great hall', bid: 'C', image: 'design-library-assets/second-floor-great-room.jpg.webp', summary: 'Statement lighting, wall treatment, art lighting, furniture and window treatments.' },
  { floor: 'Floor 2', room: 'Dining room', bid: 'C', image: 'design-library-assets/second-floor-formal-dining.jpg.webp', summary: 'Linen/alabaster fixture, wall treatment, curtains/shades and furniture.' },
  { floor: 'Floor 2', room: 'Sunroom', bid: 'C', image: 'design-library-assets/second-floor-sun-room.jpg.webp', summary: 'Furniture, shades, lighting, outdoor view and thermal comfort.' },
  { floor: 'Floor 3', room: 'Owner bathroom', bid: 'B', image: 'design-library-assets/third-floor-master-bedroom-bath.jpg.webp', summary: 'Heated floors, linear drain, NEOREST LS matte white, anti-fog mirrors, heated towel bar.' },
  { floor: 'Floor 3', room: 'Owner suite', bid: 'C', image: 'design-library-assets/third-floor-master-bedroom.jpg.webp', summary: 'Quiet ceiling lighting, bedside sconces, curtains/shades, wall treatment and displays.' },
  { floor: 'Floor 3', room: 'Laundry', bid: 'B', image: 'design-library-assets/third-floor-laundry-room.jpg.webp', summary: 'Top-load only, bedding capacity first, leak pan/sensors, venting and outlet checks.' },
  { floor: 'Floor 4', room: 'Penthouse loft', bid: 'C', image: 'design-library-assets/fourth-floor-penthouse-loft.jpg.webp', summary: 'Sculptural fixture, furniture, TV/art, curtains/shades and entertaining layout.' },
  { floor: 'Floor 4', room: 'Bedroom 5', bid: 'C', image: 'design-library-assets/fourth-floor-penthouse-bedroom-5.jpg.webp', summary: 'Partition, door, closet, egress, HVAC, lighting, shades and furniture.' },
  { floor: 'Floor 4', room: 'Terraces', bid: 'C', image: 'design-library-assets/fourth-floor-outdoor-living-terrace-and-sun-terrace.jpg.webp', summary: 'Waterproofing, spiral-stair connection, outlets, lighting, speakers, heaters and furniture.' },
  { floor: 'Exterior', room: 'Spiral staircase', bid: 'C', image: 'design-library-assets/outdoor-spiral-staircase.jpg.webp', summary: 'Same-model drawings, HOA approval, engineering, wall opening and metal railings.' },
];

const TIMELINE = [
  { phase: 'Now', title: 'Decide and test', detail: 'Water/radon/electrical/terrace checks, freeze scope, choose delivery model.' },
  { phase: 'Design + bid', title: 'Drawings and selections', detail: 'Dimensioned plans, cabinet elevations, fixture schedule, room-by-room pricing.' },
  { phase: 'Rough-in', title: 'Walls open once', detail: 'Plumbing, electrical, Lutron, AV/network, shades, heated floors, hood and steam.' },
  { phase: 'Structure', title: 'Stairs and rooms', detail: 'Spiral staircase, fifth bedroom, sliding door, terraces and waterproofing.' },
  { phase: 'Install', title: 'Kitchen, baths, millwork', detail: 'Cabinets, counters, tile, glass, closets, built-ins, doors and trim.' },
  { phase: 'Commission', title: 'Systems and punch list', detail: 'Appliances, bidets, lighting scenes, shades, HVAC/water, spares and binder.' },
];

function packageItems(data, id) {
  if (id === 'A') return data.items.filter((item) => /(^|\/)A($|\/)|B|C/.test(item.bid) && !item.bid.includes('Specialist'));
  return data.items.filter((item) => item.bid.split('/').includes(id));
}

function floorSvg(floor, activeBid) {
  const scale = 9; const pad = 14;
  const width = HOUSE.width * scale + pad * 2;
  const height = HOUSE.depth * scale + pad * 2;
  const px = (value) => pad + value * scale;
  const polygon = (shape, attrs) => `<polygon points="${shape.map(([x, z]) => `${px(x).toFixed(1)},${px(z).toFixed(1)}`).join(' ')}" ${attrs}/>`;
  const rooms = Object.entries(ROOMS[floor.id]).map(([key, def]) => {
    const id = `${floor.id}.${key}`;
    const bid = ROOM_BID[id] || 'Specialist';
    const active = activeBid === 'Master' || activeBid === 'A' ? bid !== 'Specialist' : bid === activeBid;
    const shapes = def.regions ?? [def.bounds];
    const name = ROOM_NAMES[floor.id]?.[key] ?? key;
    const xs = def.bounds.map((point) => point[0]); const zs = def.bounds.map((point) => point[1]);
    const cx = px((Math.min(...xs) + Math.max(...xs)) / 2); const cy = px((Math.min(...zs) + Math.max(...zs)) / 2);
    const label = name && (Math.max(...xs) - Math.min(...xs)) > 5 && (Math.max(...zs) - Math.min(...zs)) > 4
      ? `<text class="plan-label" x="${cx.toFixed(1)}" y="${cy.toFixed(1)}">${esc(name)}</text>` : '';
    return `<g class="plan-room ${active ? 'is-active' : 'is-muted'} bid-${esc(bid.toLowerCase())}" data-room="${esc(name)}" data-bid="${esc(bid)}"><title>${esc(name)} · Bid ${esc(bid)}</title>${shapes.map((shape) => polygon(shape, 'class="plan-shape"')).join('')}${label}</g>`;
  }).join('');
  return `<svg class="floor-plan" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(floor.title)} floor plan with bid rooms highlighted">${polygon(floor.footprint, 'class="plan-footprint"')}${rooms}<text class="plan-edge" x="${width / 2}" y="9">Street side</text><text class="plan-edge" x="${width / 2}" y="${height - 3}">Rear</text></svg>`;
}

function floorExplorer(activeBid) {
  const tabs = FLOORS.map((floor, index) => `<button type="button" class="floor-tab" data-floor-tab="${floor.number}" aria-pressed="${index === 0}">Floor ${floor.number}<span>${esc(floor.subtitle)}</span></button>`).join('');
  const panels = FLOORS.map((floor, index) => `<section class="floor-panel" data-floor-panel="${floor.number}" ${index ? 'hidden' : ''}><div class="floor-copy"><p class="eyebrow">Floor ${floor.number}</p><h3>${esc(floor.title)}</h3><p>${esc(floor.subtitle)}</p><div class="legend"><span><i class="swatch bid-b"></i>Bid B wet rooms</span><span><i class="swatch bid-c"></i>Bid C rooms/closets</span><span><i class="swatch bid-specialist"></i>Specialist</span></div><a class="text-link" href="${esc(floor.plan)}" target="_blank" rel="noopener">Open builder floor plan ↗</a></div>${floorSvg(floor, activeBid)}</section>`).join('');
  return `<div class="floor-explorer"><div class="floor-tabs" role="group" aria-label="Choose floor">${tabs}</div>${panels}</div>`;
}

function roomCards(activeBid) {
  const cards = ROOM_CARDS.filter((card) => activeBid === 'Master' || activeBid === 'A' || card.bid === activeBid);
  return `<div class="room-grid">${cards.map((card) => `<article class="room-card"><img src="${esc(card.image)}" alt="${esc(card.room)}" loading="lazy"><div><p class="eyebrow">${esc(card.floor)} · Bid ${esc(card.bid)}</p><h3>${esc(card.room)}</h3><p>${esc(card.summary)}</p></div></article>`).join('')}</div>`;
}

function timeline() {
  return `<ol class="timeline">${TIMELINE.map((entry, index) => `<li><span class="timeline-dot">${index + 1}</span><p class="eyebrow">${esc(entry.phase)}</p><h3>${esc(entry.title)}</h3><p>${esc(entry.detail)}</p></li>`).join('')}</ol>`;
}

function scopeCards(items, pageId) {
  return `<div class="scope-grid">${items.map((item, index) => `<article class="scope-card" data-search="${esc(JSON.stringify(item).toLowerCase())}"><label class="scope-check"><input type="checkbox" data-scope-check="${esc(pageId)}-${index}"><span>Include in proposal</span></label><p class="eyebrow">Bid ${esc(item.bid)} · ${esc(item.room)}</p><h3>${esc(item.title)}</h3><p>${esc(item.detail)}</p><div class="meta"><span class="tag">${esc(item.floor)}</span><span class="tag">${esc(item.timeline)}</span><span class="tag">${esc(item.contractor)}</span><span class="tag">${esc(item.status)}</span></div></article>`).join('')}</div>`;
}

function appliances(data) {
  const rows = data.appliances.map((entry) => `<tr><td>${esc(entry.brand)}</td><td><code>${esc(entry.model)}</code></td><td>${esc(entry.description)}</td></tr>`).join('');
  return `<section class="section" id="appliances"><div class="section-heading"><div><p class="eyebrow">Owner-selected</p><h2>Sub-Zero / Wolf / Cove appliances</h2></div><p>Models are fixed for cabinet, rough-in and installation coordination. State supply, delivery, installation, panels/handles and ventilation responsibility in the proposal.</p></div><div class="table-wrap"><table><thead><tr><th>Brand</th><th>Model</th><th>Description</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function bidets(data) {
  const cards = data.bidets.map((entry) => `<article class="mini-card"><p class="eyebrow">${esc(entry.room)}</p><h3>${esc(entry.model)}</h3><p>Bid B install, rough-in/GFCI/shutoff/clearance check, commissioning and warranty registration.</p></article>`).join('');
  return `<section class="section" id="bidets"><div class="section-heading"><div><p class="eyebrow">Decided</p><h2>TOTO NEOREST bidets</h2></div><p>2x LS matte white and 3x AS cotton white. Confirm owner-supplied vs contractor-supplied, return terms and warranty start before ordering.</p></div><div class="mini-grid">${cards}</div></section>`;
}

function proposalForm(pkg) {
  const rows = pkg.proposalRooms.map((room) => `<tr><td>${esc(room)}</td><td><input inputmode="decimal" data-proposal-price placeholder="$" aria-label="${esc(room)} price"></td><td><input placeholder="Allowance / exclusion" aria-label="${esc(room)} allowance or exclusion"></td></tr>`).join('');
  return `<section class="section proposal" id="proposal"><div class="section-heading"><div><p class="eyebrow">Send this back</p><h2>Proposal form for Bid ${esc(pkg.id)}</h2></div><p>Price every room separately. A single lump sum will not be comparable.</p></div><div class="table-wrap"><table><thead><tr><th>Room / package</th><th>Price</th><th>Allowance / exclusion</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td>Total</td><td id="proposal-total">$0</td><td>Excluding tax unless stated</td></tr></tfoot></table></div><div class="proposal-grid"><label>Earliest start<input data-proposal-field="Earliest start" placeholder="Date"></label><label>Duration<input data-proposal-field="Duration" placeholder="Weeks"></label><label>Design fee / credit<input data-proposal-field="Design fee" placeholder="$"></label><label>Payment milestones<input data-proposal-field="Payment milestones" placeholder="Deposit / stages / final"></label><label>Warranty<input data-proposal-field="Warranty" placeholder="Labor + materials"></label><label>Change-order markup<input data-proposal-field="Change-order markup" placeholder="%"></label><label>License / insurance<input data-proposal-field="License and insurance" placeholder="MHIC # / insurer"></label><label>Permits / HOA owner<input data-proposal-field="Permits and HOA" placeholder="Who files and pays"></label></div><div class="actions"><button type="button" data-copy-proposal>Copy proposal summary</button><button type="button" data-print>Print / PDF</button></div><p class="copy-status" role="status"></p></section>`;
}

function shell(title, body, dataItems = []) {
  const embedded = JSON.stringify(dataItems).replaceAll('<', '\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f5f2ec"><title>${esc(title)} · Home 708</title><link rel="stylesheet" href="bid-scope-assets/bid-scope.css"><script src="bid-scope-assets/bid-scope.js" defer></script></head><body>
<a class="skip" href="#main">Skip to bid scope</a>
<main id="main" class="bid-scope">${body}</main>
<footer class="site-footer"><span>Home 708 · Bid Scope</span><span>Security and access details are provided separately to the selected specialist.</span></footer>
<script id="bid-scope-data" type="application/json">${embedded}</script>
</body></html>`;
}

export function buildMasterPage(data = scope) {
  const packages = data.packages.filter((pkg) => pkg.href).map((pkg) => `<a class="bid-card" href="${esc(pkg.href)}"><img src="${esc(pkg.image)}" alt="Bid ${esc(pkg.id)} ${esc(pkg.title)}"><div><p class="eyebrow">Bid ${esc(pkg.id)} · ${esc(pkg.audience)}</p><h2>${esc(pkg.title)}</h2><p>${esc(pkg.tagline)}</p><strong>Open contractor page →</strong></div></a>`).join('');
  const rules = data.rules.map((rule) => `<li>${esc(rule)}</li>`).join('');
  const body = `
<section class="hero"><img src="design-library-assets/second-floor-great-room.jpg.webp" alt="Great room at Home 708"><div class="hero-copy"><p class="eyebrow">Master bid dashboard · December 29, 2026</p><h1>${esc(data.headline)}</h1><p class="lead">${esc(data.lead)}</p><div class="hero-actions"><a href="bid-a.html">Send Bid A</a><a href="bid-b.html">Send Bid B</a><a href="bid-c.html">Send Bid C</a><a href="/">Open 3D house</a></div></div></section>
<section class="stats"><article><strong>64</strong><span>scope items</span></article><article><strong>4</strong><span>floors</span></article><article><strong>3</strong><span>bid packages</span></article><article><strong>A = B + C</strong><span>+ coordination</span></article></section>
<section class="section"><div class="section-heading"><div><p class="eyebrow">Choose the page to send</p><h2>Three contractor bid pages</h2></div><p>Each page shows the rooms, floor plans, included/excluded scope and the exact proposal form to return.</p></div><div class="bid-grid">${packages}</div></section>
<section class="section"><div class="section-heading"><div><p class="eyebrow">Visualize the house</p><h2>Floor plans by bid package</h2></div><p>Blue rooms are Bid B wet rooms. Green rooms are Bid C general rooms and closets. Bid A owns both.</p></div>${floorExplorer('Master')}</section>
<section class="section"><div class="section-heading"><div><p class="eyebrow">Rooms</p><h2>What each contractor is pricing</h2></div><p>Room cards are the visual index. The bid pages carry the detailed scope and proposal form.</p></div>${roomCards('Master')}</section>
<section class="section"><div class="section-heading"><div><p class="eyebrow">Sequence</p><h2>Potential timeline</h2></div><p>Open walls once, rough in every system, then install kitchen/baths and millwork.</p></div>${timeline()}</section>
<section class="section card warn"><h2>How to compare proposals</h2><ul class="rules">${rules}</ul></section>
${appliances(data)}${bidets(data)}
<section class="section"><div class="section-heading"><div><p class="eyebrow">Master scope</p><h2>Everything, searchable</h2></div><p>Use this as Jonathan's master checklist. Contractors should price from their bid page, not this master list.</p></div><div class="filters"><input id="bid-search" placeholder="Search scope" aria-label="Search scope"><select id="bid-room" aria-label="Room"></select><select id="bid-floor" aria-label="Floor"></select><select id="bid-timeline" aria-label="Timeline"></select><select id="bid-contractor" aria-label="Contractor"></select><select id="bid-package" aria-label="Bid package"></select><button type="button" data-print>Print / PDF</button></div><p id="bid-count" role="status"></p><div id="bid-items" class="items"></div></section>`;
  return shell('Bid Scope', body, data.items);
}

export function buildBidPage(data, id) {
  const pkg = data.packages.find((entry) => entry.id === id);
  const items = packageItems(data, id);
  const included = pkg.included.map((entry) => `<li>${esc(entry)}</li>`).join('');
  const excluded = pkg.excluded.map((entry) => `<li>${esc(entry)}</li>`).join('');
  const body = `
<section class="hero"><img src="${esc(pkg.image)}" alt="Bid ${esc(pkg.id)} ${esc(pkg.title)}"><div class="hero-copy"><p class="eyebrow">Bid ${esc(pkg.id)} · ${esc(pkg.audience)}</p><h1>${esc(pkg.title)}</h1><p class="lead">${esc(pkg.tagline)}</p><div class="hero-actions"><a href="#rooms">See rooms</a><a href="#scope">See scope</a><a href="#proposal">Proposal form</a><a href="bid-scope.html">Master page</a></div></div></section>
<nav class="page-nav" aria-label="Bid page sections"><a href="#included">Included</a><a href="#plans">Floor plans</a><a href="#rooms">Rooms</a><a href="#timeline">Timeline</a><a href="#scope">Scope checklist</a><a href="#proposal">Proposal</a></nav>
<section class="section split" id="included"><article class="card good"><p class="eyebrow">Price this</p><h2>Included</h2><ul>${included}</ul></article><article class="card warn"><p class="eyebrow">Do not double-count</p><h2>Excluded / alternate only</h2><ul>${excluded}</ul></article></section>
<section class="section" id="plans"><div class="section-heading"><div><p class="eyebrow">Visualize it</p><h2>Your rooms on the floor plans</h2></div><p>Highlighted rooms belong to Bid ${esc(pkg.id)}. Muted rooms belong to another package or a specialist.</p></div>${floorExplorer(id)}</section>
<section class="section" id="rooms"><div class="section-heading"><div><p class="eyebrow">Rooms</p><h2>What you are pricing</h2></div><p>Photos are the existing model-home reference. Final selections and drawings control the contract.</p></div>${roomCards(id)}</section>
<section class="section" id="timeline"><div class="section-heading"><div><p class="eyebrow">Sequence</p><h2>Potential timeline</h2></div><p>State your earliest start, duration and dependencies in the proposal form.</p></div>${timeline()}</section>
${id === 'A' || id === 'B' ? appliances(data) + bidets(data) : ''}
<section class="section" id="scope"><div class="section-heading"><div><p class="eyebrow">Scope checklist</p><h2>${items.length} items to price or explicitly exclude</h2></div><p>Check items as you build the proposal. Anything unchecked must appear as an exclusion or alternate.</p></div><div class="filters compact"><input id="scope-search" placeholder="Search this bid" aria-label="Search this bid"><button type="button" data-print>Print / PDF</button></div><p id="scope-count" role="status"></p>${scopeCards(items, `bid-${id.toLowerCase()}`)}</section>
${proposalForm(pkg)}`;
  return shell(`Bid ${id} · ${pkg.title}`, body, items);
}

export function buildPage(data = scope) { return buildMasterPage(data); }

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await fs.mkdir(assets, { recursive: true });
  for (const file of ['bid-scope.css', 'bid-scope.js']) {
    await fs.copyFile(path.join(root, 'scripts/design-library', file), path.join(assets, file));
  }
  await fs.writeFile(path.join(docs, 'bid-scope.html'), buildMasterPage());
  for (const id of ['A', 'B', 'C']) {
    await fs.writeFile(path.join(docs, `bid-${id.toLowerCase()}.html`), buildBidPage(scope, id));
  }
  console.log(`bid pages written with ${scope.items.length} master scope items`);
}
