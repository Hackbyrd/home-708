// Builds the generic renovation-scope master and whole-home cabinetry proposal page from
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

// Which team owns each blueprint room for highlighting.
const ROOM_BID = {
  'entry.office': 'Cabinetry', 'entry.media': 'Cabinetry', 'entry.gallery': 'Cabinetry', 'entry.centerHall': 'Cabinetry', 'entry.studio': 'Cabinetry', 'entry.bath3': 'Cabinetry', 'entry.garage': 'Specialist',
  'main.dining': 'Cabinetry', 'main.living': 'Cabinetry', 'main.butlerMenu': 'Cabinetry', 'main.pantry': 'Cabinetry', 'main.powder': 'Cabinetry', 'main.kitchen': 'Cabinetry', 'main.great': 'Cabinetry', 'main.sun': 'Cabinetry', 'main.terrace': 'Cabinetry',
  'upper.bed3': 'Cabinetry', 'upper.bath2': 'Cabinetry', 'upper.bed2': 'Cabinetry', 'upper.laundry': 'Cabinetry', 'upper.ownerBath': 'Cabinetry', 'upper.ownerCloset': 'Cabinetry', 'upper.ownerSuite': 'Cabinetry', 'upper.retreat': 'Cabinetry', 'upper.wetBar': 'Cabinetry',
  'penthouse.loft': 'Cabinetry', 'penthouse.bed5': 'Cabinetry', 'penthouse.guestCloset': 'Cabinetry', 'penthouse.bath4': 'Cabinetry', 'penthouse.wetBar': 'Cabinetry', 'penthouse.sunTerrace': 'Cabinetry', 'penthouse.diningTerrace': 'Cabinetry', 'penthouse.livingTerrace': 'Cabinetry',
};

const ROOM_CARDS = [
  { floor: 'Floor 1', room: 'Media room / gym', bid: 'Cabinetry', image: 'design-library-assets/first-floor-media-room.jpg.webp', summary: 'Sliding door, gym floor, mirrors/storage, TV wall and cardio layout.' },
  { floor: 'Floor 1', room: 'Primary office', bid: 'Cabinetry', image: 'design-library-assets/first-floor-home-office.jpg.webp', summary: 'Built-ins, desk orientation, power/network, lighting and shade rough-in.' },
  { floor: 'Floor 1', room: 'Gym bathroom', bid: 'Cabinetry', image: 'design-library-assets/third-floor-shared-bath-bedroom-2-3.jpg.webp', summary: 'Full bath, linear drain, anti-fog mirror, heated towel bar, NEOREST AS.' },
  { floor: 'Floor 2', room: 'Kitchen', bid: 'Cabinetry', image: 'design-library-assets/second-floor-main-kitchen.jpg.webp', summary: 'Full Wolf range, speed + steam + warming stack, panel-ready Sub-Zero/Cove, Galley sink direction.' },
  { floor: 'Floor 2', room: 'Great hall', bid: 'Cabinetry', image: 'design-library-assets/second-floor-great-room.jpg.webp', summary: 'Statement lighting, wall treatment, art lighting, furniture and window treatments.' },
  { floor: 'Floor 2', room: 'Dining room', bid: 'Cabinetry', image: 'design-library-assets/second-floor-formal-dining.jpg.webp', summary: 'Linen/alabaster fixture, wall treatment, curtains/shades and furniture.' },
  { floor: 'Floor 2', room: 'Sunroom', bid: 'Cabinetry', image: 'design-library-assets/second-floor-sun-room.jpg.webp', summary: 'Furniture, shades, lighting, outdoor view and thermal comfort.' },
  { floor: 'Floor 3', room: 'Owner bathroom', bid: 'Cabinetry', image: 'design-library-assets/third-floor-master-bedroom-bath.jpg.webp', summary: 'Heated floors, linear drain, NEOREST LS matte white, anti-fog mirrors, heated towel bar.' },
  { floor: 'Floor 3', room: 'Owner suite', bid: 'Cabinetry', image: 'design-library-assets/third-floor-master-bedroom.jpg.webp', summary: 'Quiet ceiling lighting, bedside sconces, curtains/shades, wall treatment and displays.' },
  { floor: 'Floor 3', room: 'Laundry', bid: 'Cabinetry', image: 'design-library-assets/third-floor-laundry-room.jpg.webp', summary: 'Top-load only, bedding capacity first, leak pan/sensors, venting and outlet checks.' },
  { floor: 'Floor 4', room: 'Penthouse loft', bid: 'Cabinetry', image: 'design-library-assets/fourth-floor-penthouse-loft.jpg.webp', summary: 'Sculptural fixture, furniture, TV/art, curtains/shades and entertaining layout.' },
  { floor: 'Floor 4', room: 'Bedroom 5', bid: 'Cabinetry', image: 'design-library-assets/fourth-floor-penthouse-bedroom-5.jpg.webp', summary: 'Partition, door, closet, egress, HVAC, lighting, shades and furniture.' },
  { floor: 'Floor 4', room: 'Terraces', bid: 'Construction', image: 'design-library-assets/fourth-floor-outdoor-living-terrace-and-sun-terrace.jpg.webp', summary: 'Waterproofing, spiral-stair connection, outlets, lighting, speakers, heaters and furniture.' },
  { floor: 'Exterior', room: 'Spiral staircase', bid: 'Construction', image: 'design-library-assets/outdoor-spiral-staircase.jpg.webp', summary: 'Same-model drawings, HOA approval, engineering, wall opening and metal railings.' },
];

const TIMELINE = [
  { phase: 'Now', title: 'Decide and test', detail: 'Water/radon/electrical/terrace checks, freeze scope and confirm team boundaries.' },
  { phase: 'Design + bid', title: 'Drawings and selections', detail: 'Dimensioned plans, cabinet elevations, fixture schedule, room-by-room pricing.' },
  { phase: 'Rough-in', title: 'Walls open once', detail: 'Plumbing, electrical, Lutron, AV/network, shades, heated floors, hood and steam.' },
  { phase: 'Structure', title: 'Stairs and rooms', detail: 'Spiral staircase, fifth bedroom, sliding door, terraces and waterproofing.' },
  { phase: 'Install', title: 'Kitchen, baths, millwork', detail: 'Cabinets, counters, tile, glass, closets, built-ins, doors and trim.' },
  { phase: 'Commission', title: 'Systems and punch list', detail: 'Appliances, bidets, lighting scenes, shades, HVAC/water, spares and binder.' },
];

function packageItems(data, id) {
  return data.items.filter((item) => item.bid === id);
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
    const active = activeBid === 'Master' ? bid === 'Cabinetry' : bid === activeBid;
    const shapes = def.regions ?? [def.bounds];
    const name = ROOM_NAMES[floor.id]?.[key] ?? key;
    const xs = def.bounds.map((point) => point[0]); const zs = def.bounds.map((point) => point[1]);
    const cx = px((Math.min(...xs) + Math.max(...xs)) / 2); const cy = px((Math.min(...zs) + Math.max(...zs)) / 2);
    const label = name && (Math.max(...xs) - Math.min(...xs)) > 5 && (Math.max(...zs) - Math.min(...zs)) > 4
      ? `<text class="plan-label" x="${cx.toFixed(1)}" y="${cy.toFixed(1)}">${esc(name)}</text>` : '';
    return `<g class="plan-room ${active ? 'is-active' : 'is-muted'} bid-${esc(bid.toLowerCase())}" data-room="${esc(name)}" data-bid="${esc(bid)}"><title>${esc(name)} · ${esc(bid)}</title>${shapes.map((shape) => polygon(shape, 'class="plan-shape"')).join('')}${label}</g>`;
  }).join('');
  return `<svg class="floor-plan" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(floor.title)} floor plan with cabinetry rooms highlighted">${polygon(floor.footprint, 'class="plan-footprint"')}${rooms}<text class="plan-edge" x="${width / 2}" y="9">Street side</text><text class="plan-edge" x="${width / 2}" y="${height - 3}">Rear</text></svg>`;
}

function floorExplorer(activeBid) {
  const tabs = FLOORS.map((floor, index) => `<button type="button" class="floor-tab" data-floor-tab="${floor.number}" aria-pressed="${index === 0}">Floor ${floor.number}<span>${esc(floor.subtitle)}</span></button>`).join('');
  const panels = FLOORS.map((floor, index) => `<section class="floor-panel" data-floor-panel="${floor.number}" ${index ? 'hidden' : ''}><div class="floor-copy"><p class="eyebrow">Floor ${floor.number}</p><h3>${esc(floor.title)}</h3><p>${esc(floor.subtitle)}</p><div class="legend"><span><i class="swatch bid-cabinetry"></i>Cabinetry / closets / kitchen &amp; bath</span><span><i class="swatch bid-specialist"></i>Construction / specialist</span></div><a class="text-link" href="${esc(floor.plan)}" target="_blank" rel="noopener">Open builder floor plan ↗</a></div>${floorSvg(floor, activeBid)}</section>`).join('');
  return `<div class="floor-explorer"><div class="floor-tabs" role="group" aria-label="Choose floor">${tabs}</div>${panels}</div>`;
}

function roomCards(activeBid) {
  const cards = ROOM_CARDS.filter((card) => activeBid === 'Master' || card.bid === activeBid);
  return `<div class="room-grid">${cards.map((card) => `<article class="room-card"><img src="${esc(card.image)}" alt="${esc(card.room)}" loading="lazy"><div><p class="eyebrow">${esc(card.floor)} · ${esc(card.bid)}</p><h3>${esc(card.room)}</h3><p>${esc(card.summary)}</p></div></article>`).join('')}</div>`;
}

function timeline() {
  return `<ol class="timeline">${TIMELINE.map((entry, index) => `<li><span class="timeline-dot">${index + 1}</span><p class="eyebrow">${esc(entry.phase)}</p><h3>${esc(entry.title)}</h3><p>${esc(entry.detail)}</p></li>`).join('')}</ol>`;
}

function scopeCards(items, pageId) {
  return `<div class="scope-grid">${items.map((item, index) => `<article class="scope-card" data-search="${esc(JSON.stringify(item).toLowerCase())}"><label class="scope-check"><input type="checkbox" data-scope-check="${esc(pageId)}-${index}"><span>Include in proposal</span></label><p class="eyebrow">${esc(item.bid)} · ${esc(item.room)}</p><h3>${esc(item.title)}</h3><p>${esc(item.detail)}</p><div class="meta"><span class="tag">${esc(item.floor)}</span><span class="tag">${esc(item.timeline)}</span><span class="tag">${esc(item.contractor)}</span><span class="tag">${esc(item.status)}</span></div></article>`).join('')}</div>`;
}

function appliances(data) {
  const rows = data.appliances.map((entry) => `<tr><td>${esc(entry.brand)}</td><td><code>${esc(entry.model)}</code></td><td>${esc(entry.description)}</td></tr>`).join('');
  return `<section class="section" id="appliances"><div class="section-heading"><div><p class="eyebrow">Owner-selected</p><h2>Sub-Zero / Wolf / Cove appliances</h2></div><p>Models are fixed for cabinet, rough-in and installation coordination. State supply, delivery, installation, panels/handles and ventilation responsibility in the proposal.</p></div><div class="table-wrap"><table><thead><tr><th>Brand</th><th>Model</th><th>Description</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function bidets(data) {
  const cards = data.bidets.map((entry) => `<article class="mini-card"><p class="eyebrow">${esc(entry.room)}</p><h3>${esc(entry.model)}</h3><p>Cabinetry-team install coordination, rough-in/GFCI/shutoff/clearance check, commissioning and warranty registration.</p></article>`).join('');
  return `<section class="section" id="bidets"><div class="section-heading"><div><p class="eyebrow">Decided</p><h2>TOTO NEOREST bidets</h2></div><p>2x LS matte white and 3x AS cotton white. Confirm owner-supplied vs contractor-supplied, return terms and warranty start before ordering.</p></div><div class="mini-grid">${cards}</div></section>`;
}

function proposalForm(pkg) {
  const rows = pkg.proposalRooms.map((room) => `<tr><td>${esc(room)}</td><td><input inputmode="decimal" data-proposal-price placeholder="$" aria-label="${esc(room)} price"></td><td><input placeholder="Allowance / exclusion" aria-label="${esc(room)} allowance or exclusion"></td></tr>`).join('');
  return `<section class="section proposal" id="proposal"><div class="section-heading"><div><p class="eyebrow">Send this back</p><h2>${esc(pkg.title)} form</h2></div><p>Price every room separately. A single lump sum will not be comparable.</p></div><div class="table-wrap"><table><thead><tr><th>Room / package</th><th>Price</th><th>Allowance / exclusion</th></tr></thead><tbody>${rows}</tbody><tfoot><tr><td>Total</td><td id="proposal-total">$0</td><td>Excluding tax unless stated</td></tr></tfoot></table></div><div class="proposal-grid"><label>Earliest start<input data-proposal-field="Earliest start" placeholder="Date"></label><label>Duration<input data-proposal-field="Duration" placeholder="Weeks"></label><label>Design fee / credit<input data-proposal-field="Design fee" placeholder="$"></label><label>Payment milestones<input data-proposal-field="Payment milestones" placeholder="Deposit / stages / final"></label><label>Warranty<input data-proposal-field="Warranty" placeholder="Labor + materials"></label><label>Change-order markup<input data-proposal-field="Change-order markup" placeholder="%"></label><label>Legal entity<input data-proposal-field="Legal entity" placeholder="Exact contracting entity"></label><label>MHIC license<input data-proposal-field="MHIC license" placeholder="License #"></label><label>Insurance<input data-proposal-field="Insurance" placeholder="Insurer / certificate"></label><label>Materials / hardware<input data-proposal-field="Materials and hardware" placeholder="Box, drawer, hinge/slide, finish"></label><label>References<input data-proposal-field="References" placeholder="Comparable whole-home projects"></label><label>Demo / framing owner<input data-proposal-field="Demo and framing owner" placeholder="Included, excluded, or by others"></label><label>Plumbing / electrical owner<input data-proposal-field="Plumbing and electrical owner" placeholder="Included, excluded, or by others"></label><label>Tile / paint owner<input data-proposal-field="Tile and paint owner" placeholder="Included, excluded, or by others"></label><label>Permits / inspections / HOA<input data-proposal-field="Permits inspections HOA" placeholder="Who files, pays and attends"></label><label>Deposit<input data-proposal-field="Deposit" placeholder="Amount and terms"></label><label>Allowances<input data-proposal-field="Allowances" placeholder="Dollar allowances by room"></label><label>Water filtration boundary<input data-proposal-field="Water filtration boundary" placeholder="Construction team provides licensed plumber; state sink/RO rough-in coordination included or excluded"></label><label>Exclusions<input data-proposal-field="Exclusions" placeholder="Everything not included"></label></div><div class="actions"><button type="button" data-copy-proposal>Copy proposal summary</button><button type="button" data-print>Print / PDF</button></div><p class="copy-status" role="status"></p></section>`;
}

function shell(title, body, dataItems = []) {
  const embedded = JSON.stringify(dataItems).replaceAll('<', '\\u003c');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f5f2ec"><title>${esc(title)} · Home 708</title><link rel="stylesheet" href="bid-scope-assets/bid-scope.css"><script src="bid-scope-assets/bid-scope.js" defer></script></head><body>
<a class="skip" href="#main">Skip to renovation scope</a>
<main id="main" class="bid-scope">${body}</main>
<footer class="site-footer"><span>Home 708 · Renovation Scope</span><span>Specialist system details are provided separately to the selected specialist.</span></footer>
<script id="bid-scope-data" type="application/json">${embedded}</script>
</body></html>`;
}

export function buildMasterPage(data = scope) {
  const pkg = data.packages[0];
  const roles = data.roles.map((role) => `<article class="mini-card"><h3>${esc(role.title)}</h3><p>${esc(role.detail)}</p>${role.href ? `<p><a class="text-link" href="${esc(role.href)}">Open proposal page →</a></p>` : ''}</article>`).join('');
  const rules = data.rules.map((rule) => `<li>${esc(rule)}</li>`).join('');
  const body = `
<section class="hero"><img src="design-library-assets/second-floor-great-room.jpg.webp" alt="Great room at Home 708"><div class="hero-copy"><p class="eyebrow">Renovation Scope · December 29, 2026</p><h1>${esc(data.headline)}</h1><p class="lead">${esc(data.lead)}</p><div class="hero-actions"><a href="cabinetry-proposal.html">Cabinetry proposal page</a><a href="#roles">Team roles</a><a href="#scope">Master scope</a><a href="/">Open 3D house</a></div></div></section>
<section class="stats"><article><strong>${data.items.length}</strong><span>scope items</span></article><article><strong>4</strong><span>floors</span></article><article><strong>1</strong><span>cabinetry proposal</span></article><article><strong>5</strong><span>team roles</span></article></section>
<section class="section" id="roles"><div class="section-heading"><div><p class="eyebrow">Who does what</p><h2>Clear roles, no double-counting</h2></div><p>One cabinetry company covers closets, rooms, kitchen and bath. Construction, design, coordination and specialists stay separate and explicit.</p></div><div class="mini-grid">${roles}</div></section>
<section class="section"><div class="section-heading"><div><p class="eyebrow">Sendable page</p><h2>${esc(pkg.title)}</h2></div><p>${esc(pkg.tagline)}</p></div><div class="bid-grid"><a class="bid-card" href="${esc(pkg.href)}"><img src="${esc(pkg.image)}" alt="${esc(pkg.title)}"><div><p class="eyebrow">${esc(pkg.audience)}</p><h2>Cabinetry, Closets, Kitchen &amp; Bath</h2><p>Floor plans, room cards, included/excluded scope, checklist and room-by-room proposal form.</p><strong>Open contractor page →</strong></div></a></div></section>
<section class="section"><div class="section-heading"><div><p class="eyebrow">Visualize the house</p><h2>Floor plans by team</h2></div><p>Highlighted rooms are cabinetry, closets, kitchen and bath. Muted rooms are construction or specialist work.</p></div>${floorExplorer('Master')}</section>
<section class="section"><div class="section-heading"><div><p class="eyebrow">Rooms</p><h2>What the teams are pricing</h2></div><p>Room cards are the visual index. The cabinetry page carries the detailed proposal scope.</p></div>${roomCards('Master')}</section>
<section class="section"><div class="section-heading"><div><p class="eyebrow">Sequence</p><h2>Potential timeline</h2></div><p>Open walls once, rough in every system, then install kitchen/baths and millwork.</p></div>${timeline()}</section>
<section class="section card warn"><h2>How to compare proposals</h2><ul class="rules">${rules}</ul></section>
${appliances(data)}${bidets(data)}
<section class="section" id="scope"><div class="section-heading"><div><p class="eyebrow">Master scope</p><h2>Everything, searchable</h2></div><p>Master checklist by room, floor, timeline, contractor and team. Cabinetry firms should price from the proposal page.</p></div><div class="filters"><input id="bid-search" placeholder="Search scope" aria-label="Search scope"><select id="bid-room" aria-label="Room"></select><select id="bid-floor" aria-label="Floor"></select><select id="bid-timeline" aria-label="Timeline"></select><select id="bid-contractor" aria-label="Contractor"></select><select id="bid-package" aria-label="Team"></select><button type="button" data-print>Print / PDF</button></div><p id="bid-count" role="status"></p><div id="bid-items" class="items"></div></section>`;
  return shell('Renovation Scope', body, data.items);
}

export function buildCabinetryPage(data = scope) {
  const pkg = data.packages[0];
  const items = packageItems(data, pkg.id);
  const included = pkg.included.map((entry) => `<li>${esc(entry)}</li>`).join('');
  const excluded = pkg.excluded.map((entry) => `<li>${esc(entry)}</li>`).join('');
  const body = `
<section class="hero"><img src="${esc(pkg.image)}" alt="${esc(pkg.title)}"><div class="hero-copy"><p class="eyebrow">${esc(pkg.audience)}</p><h1>${esc(pkg.title)}</h1><p class="lead">${esc(pkg.tagline)}</p><div class="hero-actions"><a href="#rooms">See rooms</a><a href="#scope">See scope</a><a href="#proposal">Proposal form</a><a href="bid-scope.html">Renovation Scope</a></div></div></section>
<nav class="page-nav" aria-label="Proposal page sections"><a href="#included">Included</a><a href="#plans">Floor plans</a><a href="#rooms">Rooms</a><a href="#timeline">Timeline</a><a href="#scope">Scope checklist</a><a href="#proposal">Proposal</a></nav>
<section class="section split" id="included"><article class="card good"><p class="eyebrow">Price this</p><h2>Included</h2><ul>${included}</ul></article><article class="card warn"><p class="eyebrow">Do not double-count</p><h2>Excluded / alternate only</h2><ul>${excluded}</ul></article></section>
<section class="section card warn"><h2>State the construction boundary in writing</h2><p>Your proposal must state who owns demo, framing, plumbing, electrical, tile, paint, permits and inspections. Silence means excluded. Whole-house water filtration installation is construction/GC scope through the construction team's licensed plumber, not cabinetry scope and not a separate owner-hired plumber; equipment vendor is hardware-only/separate unless GC proposal states included. State any sink/RO rough-in coordination you include or exclude. Also provide legal entity, MHIC license, insurance, materials/hardware, warranty including labor, references, schedule, deposit, exclusions, allowances and change-order markup.</p></section>
<section class="section" id="plans"><div class="section-heading"><div><p class="eyebrow">Visualize it</p><h2>Your rooms on the floor plans</h2></div><p>Highlighted rooms are cabinetry, closets, kitchen and bath. Muted rooms belong to construction, design or specialists.</p></div>${floorExplorer(pkg.id)}</section>
<section class="section" id="rooms"><div class="section-heading"><div><p class="eyebrow">Rooms</p><h2>What you are pricing</h2></div><p>Photos are the existing model-home reference. Final selections and drawings control the contract.</p></div>${roomCards(pkg.id)}</section>
<section class="section" id="timeline"><div class="section-heading"><div><p class="eyebrow">Sequence</p><h2>Potential timeline</h2></div><p>State your earliest start, duration and dependencies in the proposal form.</p></div>${timeline()}</section>
${appliances(data)}${bidets(data)}
<section class="section" id="scope"><div class="section-heading"><div><p class="eyebrow">Scope checklist</p><h2>${items.length} items to price or explicitly exclude</h2></div><p>Check items as you build the proposal. Anything unchecked must appear as an exclusion or alternate.</p></div><div class="filters compact"><input id="scope-search" placeholder="Search this scope" aria-label="Search this scope"><button type="button" data-print>Print / PDF</button></div><p id="scope-count" role="status"></p>${scopeCards(items, 'cabinetry')}</section>
${proposalForm(pkg)}`;
  return shell(pkg.title, body, items);
}

// Legacy URLs stay working as archive redirects to the generic pages.
export function buildBidPage(data, id) {
  const target = id === 'A' ? 'bid-scope.html' : 'cabinetry-proposal.html';
  const label = id === 'A' ? 'Renovation Scope' : 'Whole-Home Cabinetry Proposal';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${target}"><title>${label} · Home 708</title><link rel="canonical" href="${target}"></head><body><p>This page has moved to <a href="${target}">${label}</a>.</p></body></html>`;
}

export function buildPage(data = scope) { return buildMasterPage(data); }

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await fs.mkdir(assets, { recursive: true });
  for (const file of ['bid-scope.css', 'bid-scope.js']) {
    await fs.copyFile(path.join(root, 'scripts/design-library', file), path.join(assets, file));
  }
  await fs.writeFile(path.join(docs, 'bid-scope.html'), buildMasterPage());
  await fs.writeFile(path.join(docs, 'cabinetry-proposal.html'), buildCabinetryPage());
  for (const id of ['A', 'B', 'C']) {
    await fs.writeFile(path.join(docs, `bid-${id.toLowerCase()}.html`), buildBidPage(scope, id));
  }
  console.log(`renovation scope pages written with ${scope.items.length} master scope items`);
}
