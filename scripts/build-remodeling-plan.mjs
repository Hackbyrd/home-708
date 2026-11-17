// Builds docs/remodeling-plan.html from docs/remodeling-plan.json (the plan,
// seeded from the owner's to-do doc) and docs/remodeling-plan-products.json
// (the researched product tiers). Floor plans are drawn from data/blueprint.js
// so markers land in the same rooms the 3D model uses.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOMS, FOOTPRINT, HOUSE } from '../data/blueprint.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const docs = path.join(root, 'docs');
const assets = path.join(docs, 'remodeling-plan-assets');
const plan = JSON.parse(await fs.readFile(path.join(docs, 'remodeling-plan.json'), 'utf8'));
const products = await fs.readFile(path.join(docs, 'remodeling-plan-products.json'), 'utf8')
  .then(JSON.parse)
  .catch(() => ({ items: [], notes: {} }));

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (value) => value == null ? 'Price by quote' : '$' + Math.round(value).toLocaleString('en-US');

export const GROUPS = [
  { id: 'kitchen', title: 'Kitchen', phase: 'kitchen', categories: ['rangetop', 'double-oven', 'hood', 'hood-blower', 'microwave', 'warming-drawer', 'refrigerator', 'dishwasher', 'beverage-fridge-kitchen', 'beverage-fridge-owner', 'beverage-fridge-penthouse', 'ice-maker', 'disposal', 'water-filtration', 'water-tap', 'kitchen-sink', 'pot-filler', 'cabinet-lighting'] },
  { id: 'laundry', title: 'Laundry', phase: 'kitchen', categories: ['washer', 'dryer'] },
  { id: 'floors', title: 'Floors, baths and stairs', phase: 'floors', categories: ['hardwood-floor', 'heated-floor', 'gym-floor', 'bath-fixtures', 'railings'] },
  { id: 'lighting', title: 'Lighting and shades', phase: 'smart', categories: ['lighting-control', 'shades', 'drapery'] },
  { id: 'apple-home', title: 'Apple Home and security', phase: 'smart', categories: ['home-hub', 'wall-display', 'smart-lock', 'doorbell', 'camera', 'garage'] },
  { id: 'av', title: 'Audio, TV and network', phase: 'smart', categories: ['amp', 'ceiling-speaker', 'outdoor-speaker', 'theater', 'tv', 'network', 'rack', 'wiring'] },
  { id: 'power', title: 'Power and mechanical', phase: 'walls', categories: ['ev-charger', 'backup-power', 'solar', 'panel', 'hot-water', 'hvac-zoning', 'makeup-air'] },
];

export const CATEGORIES = {
  'rangetop': { title: 'Rangetop', status: 'decided', qty: 1 },
  'double-oven': { title: 'Double wall oven', status: 'decided', qty: 1 },
  'hood': { title: 'Range hood', status: 'decided', qty: 1 },
  'hood-blower': { title: 'Hood blower', status: 'proposed', qty: 1 },
  'microwave': { title: 'Microwave', status: 'deciding', qty: 1 },
  'warming-drawer': { title: 'Warming drawer', status: 'proposed', qty: 1 },
  'refrigerator': { title: 'Refrigerator', status: 'decided', qty: 1, note: 'Confirm Classic or Designer' },
  'dishwasher': { title: 'Dishwasher', status: 'decided', qty: 1 },
  'beverage-fridge-kitchen': { title: 'Kitchen beverage fridge', status: 'decided', qty: 1, note: 'Beside the Sub-Zero; matching handles and panel matter most here' },
  'beverage-fridge-owner': { title: "Owner's suite wet bar fridge", status: 'decided', qty: 1, note: 'Runs next to the bed, so published noise matters most' },
  'beverage-fridge-penthouse': { title: 'Penthouse wet bar fridge', status: 'decided', qty: 1, note: 'Entertaining: capacity, cold beer and looks' },
  'ice-maker': { title: 'Ice maker', status: 'proposed', qty: 1 },
  'disposal': { title: 'Garbage disposals', status: 'proposed', qty: 3, note: 'Kitchen and both wet bars' },
  'water-filtration': { title: 'Whole-house water filtration', status: 'proposed', qty: 1 },
  'kitchen-sink': { title: 'Kitchen sink set', status: 'decided', qty: 1, note: 'Three full combinations; the Zip tap is shared and priced on its own row' },
  'pot-filler': { title: 'Pot filler', status: 'proposed', qty: 1 },
  'water-tap': { title: 'Instant hot and cold water taps', status: 'decided', qty: 3, note: 'Kitchen, owner\'s wet bar and penthouse wet bar; a separate small faucet, not a sink' },
  'cabinet-lighting': { title: 'Drawer and cabinet lighting', status: 'proposed', qty: 1, note: 'Per kitchen; priced as a starter kit' },
  'washer': { title: 'Washer', status: 'decided', qty: 1 },
  'dryer': { title: 'Dryer', status: 'decided', qty: 1 },
  'hardwood-floor': { title: 'Hardwood flooring', status: 'deciding', qty: 1, unit: true },
  'heated-floor': { title: 'Heated bathroom floors', status: 'proposed', qty: 3, note: 'Owner\'s bath and two upper baths' },
  'gym-floor': { title: 'Gym floor', status: 'proposed', qty: 1, unit: true },
  'bath-fixtures': { title: 'Bathroom fixture family', status: 'proposed', qty: 1, unit: true },
  'railings': { title: 'Metal stair railings', status: 'proposed', qty: 1, unit: true },
  'lighting-control': { title: 'Lighting control', status: 'decided', qty: 1, unit: true },
  'shades': { title: 'Motorized shades', status: 'decided', qty: 1, unit: true },
  'drapery': { title: 'Motorized drapery', status: 'decided', qty: 1, unit: true },
  'home-hub': { title: 'Apple Home hub', status: 'decided', qty: 1 },
  'wall-display': { title: 'Apple Home wall displays', status: 'proposed', qty: 12, note: 'One per main room' },
  'smart-lock': { title: 'Smart locks', status: 'proposed', qty: 2, note: 'Both entry doors' },
  'doorbell': { title: 'Video doorbell', status: 'proposed', qty: 1 },
  'camera': { title: 'Security cameras', status: 'proposed', qty: 6, note: 'Inside and outside' },
  'garage': { title: 'Garage opener control', status: 'proposed', qty: 1 },
  'amp': { title: 'Multi-zone amplification', status: 'decided', qty: 1, note: '13 zones planned' },
  'ceiling-speaker': { title: 'In-ceiling speakers', status: 'decided', qty: 14, note: 'Pairs, installer confirms count' },
  'outdoor-speaker': { title: 'Outdoor speakers', status: 'proposed', qty: 3, note: 'Pairs, one per terrace' },
  'theater': { title: 'Media room theater', status: 'proposed', qty: 1 },
  'tv': { title: 'TVs', status: 'proposed', qty: 6 },
  'network': { title: 'Network', status: 'proposed', qty: 1 },
  'rack': { title: 'Equipment rack', status: 'proposed', qty: 1 },
  'wiring': { title: 'Low-voltage wire spec', status: 'proposed', qty: 1, unit: true },
  'ev-charger': { title: 'EV chargers', status: 'proposed', qty: 2 },
  'backup-power': { title: 'Backup power', status: 'deciding', qty: 1 },
  'solar': { title: 'Solar', status: 'proposed', qty: 1 },
  'panel': { title: 'Electrical panel', status: 'proposed', qty: 1 },
  'hot-water': { title: 'Hot water and recirculation', status: 'proposed', qty: 1 },
  'hvac-zoning': { title: 'Heating and cooling zones', status: 'proposed', qty: 1 },
  'makeup-air': { title: 'Kitchen makeup air', status: 'proposed', qty: 1 },
};

const STATUS_LABEL = { decided: 'Decided', deciding: 'Deciding', proposed: 'Proposed' };
const TIER_LABEL = { good: 'Good', better: 'Better', best: 'Best', considered: 'Also considered' };
const APPLE_LABEL = { native: 'Apple Home native', matter: 'Apple Home via Matter', bridge: 'Needs a bridge for Apple Home', no: 'Not in Apple Home' };

/** The item that counts in the shopping summary: the owner's pick, else the Better tier as a proposed default. */
export function selectedItem(items) {
  const bundles = bundleGroups(items);
  if (bundles.length) {
    const chosen = bundles.find((bundle) => bundle.pick) ?? bundles[0];
    const sink = chosen.items.find((item) => /sink/i.test(item.role ?? '')) ?? chosen.items[0];
    return { name: chosen.title, price: chosen.total, currentPick: Boolean(chosen.pick), image: sink?.image, imageUrl: sink?.imageUrl, bundle: chosen };
  }
  return items.find((item) => item.currentPick) ?? items.find((item) => item.tier === 'better') ?? items[0] ?? null;
}

/** Items that carry a `bundle` belong to a named combination; the set is priced as one line. */
export function bundleGroups(items) {
  const map = new Map();
  for (const item of items) {
    if (!item.bundle) continue;
    const group = map.get(item.bundle.id) ?? { ...item.bundle, items: [] };
    group.items.push(item);
    map.set(item.bundle.id, group);
  }
  return [...map.values()]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((group) => ({ ...group, total: group.items.reduce((sum, item) => sum + (item.optional || item.shared ? 0 : (item.price ?? 0)), 0) }));
}

// ---------- Floor plans ----------
const ROOM_NAMES = {
  entry: { office: 'Office', media: 'Center Media', gallery: 'Gallery', centerHall: 'Entrance Hall', studio: 'Studio', hall: 'Hall', bath3: 'Bath 3', elevator: 'Elev.', rearHall: 'Rear Hall', mechanical: 'Mechanical', garage: 'Garage' },
  main: { dining: 'Formal Dining', living: 'Living Room', butlerMenu: "Butler's Pantry", pantry: 'Pantry', powder: 'Powder', kitchen: 'Kitchen', great: 'Great Room', sun: 'Sun Room', stairHall: 'Stair Hall', terrace: 'Terrace' },
  upper: { bed3: 'Bedroom #3', bath2: 'Bath 2', bed2: 'Bedroom #2', laundry: 'Laundry', ownerBath: "Owner's Bath", ownerCloset: 'Closet', ownerSuite: "Owner's Suite", retreat: "Owner's Retreat", upperHall: 'Hall', wetBar: 'Wet Bar' },
  penthouse: { loft: 'Penthouse Loft', bed5: 'Bedroom #5', guestCloset: 'Closet', guestEntry: '', bath4: 'Bath 4', wetBar: 'Wet Bar', sunTerrace: 'Sun Terrace', diningTerrace: 'Dining Terrace', livingTerrace: 'Living Terrace' },
};
const LEVELS = [
  { key: 'entry', title: 'Entry level', subtitle: 'Office, media, studio, garage', footprint: FOOTPRINT.full },
  { key: 'main', title: 'Main level', subtitle: 'Kitchen, great room, terrace', footprint: FOOTPRINT.full },
  { key: 'upper', title: 'Upper level', subtitle: "Owner's suite, bedrooms, laundry", footprint: FOOTPRINT.upper },
  { key: 'penthouse', title: 'Penthouse', subtitle: 'Loft, bedroom 5, terraces', footprint: FOOTPRINT.full },
];
const OUTDOOR = new Set(['main.terrace', 'penthouse.sunTerrace', 'penthouse.diningTerrace', 'penthouse.livingTerrace']);
const SCALE = 9;
const PAD = 14;
const MARKER_COLORS = { speaker: '#445947', tv: '#2b4a6b', display: '#6b4a8a', camera: '#8a4a2b', lock: '#8a4a2b', heat: '#b8532c', water: '#2b6b8a', bev: '#2b6b8a', rack: '#333', ev: '#8a7a2b', gym: '#445947', gas: '#8a7a2b' };

const bounds = (shape) => {
  const xs = shape.map((p) => p[0]); const zs = shape.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
};
const px = (feet) => PAD + feet * SCALE;
const polygon = (shape, attrs) => `<polygon points="${shape.map(([x, z]) => `${px(x).toFixed(1)},${px(z).toFixed(1)}`).join(' ')}" ${attrs}/>`;

function markerGlyph(marker) {
  const legend = plan.markers.legend.find((entry) => entry.kind === marker.kind);
  return marker.kind === 'speaker' ? String(marker.zone) : (legend?.glyph ?? '•');
}
function markerTitle(marker) {
  const legend = plan.markers.legend.find((entry) => entry.kind === marker.kind);
  const base = marker.kind === 'speaker' ? `Sonos zone ${marker.zone}` : legend?.label ?? marker.kind;
  return marker.label ? `${base}: ${marker.label}` : base;
}

export function floorPlanSvg(level) {
  const rooms = ROOMS[level.key];
  const width = HOUSE.width * SCALE + PAD * 2;
  const height = HOUSE.depth * SCALE + PAD * 2;
  const parts = [polygon(level.footprint, 'class="fp-footprint"')];
  for (const [key, def] of Object.entries(rooms)) {
    const id = `${level.key}.${key}`;
    const shapes = def.regions ?? [def.bounds];
    const cls = OUTDOOR.has(id) ? 'fp-room fp-outdoor' : 'fp-room';
    for (const shape of shapes) parts.push(polygon(shape, `class="${cls}"`));
    const name = ROOM_NAMES[level.key]?.[key] ?? key;
    const box = bounds(def.bounds);
    const markers = plan.markers.rooms[id] ?? [];
    const cx = (box.x0 + box.x1) / 2; const cz = (box.z0 + box.z1) / 2;
    const narrow = (box.x1 - box.x0) < 5 || (box.z1 - box.z0) < 4;
    if (name && !(narrow && markers.length)) {
      const labelZ = markers.length ? cz - 1.2 : cz;
      parts.push(`<text class="fp-label" x="${px(cx).toFixed(1)}" y="${px(labelZ).toFixed(1)}">${esc(name)}</text>`);
    }
    if (markers.length) {
      const r = 7; const gap = 17;
      const perRow = Math.max(1, Math.min(markers.length, Math.floor(((box.x1 - box.x0) * SCALE - 6) / gap)));
      const rows = Math.ceil(markers.length / perRow);
      markers.forEach((marker, index) => {
        const row = Math.floor(index / perRow); const col = index % perRow;
        const inRow = row === rows - 1 ? markers.length - row * perRow : perRow;
        const x = px(cx) + (col - (inRow - 1) / 2) * gap;
        const y = px(cz) + (name && !narrow ? 6 : -((rows - 1) * gap) / 2) + row * gap;
        const fill = MARKER_COLORS[marker.kind] ?? '#333';
        parts.push(`<g class="fp-marker fp-${marker.kind}" tabindex="0"><title>${esc(markerTitle(marker))}</title><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${fill}"/><text x="${x.toFixed(1)}" y="${(y + 2.6).toFixed(1)}">${esc(markerGlyph(marker))}</text></g>`);
      });
    }
  }
  return `<svg class="floor-plan" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(level.title)} floor plan with remodel markers"><text class="fp-edge" x="${width / 2}" y="9">Street side</text>${parts.join('')}<text class="fp-edge" x="${width / 2}" y="${height - 3}">Rear</text></svg>`;
}

// ---------- Timeline ----------
function monthIndex(iso, origin) {
  const [y, m, d] = iso.split('-').map(Number);
  return (y - origin.y) * 12 + (m - origin.m) + (d - 1) / 30;
}
export function timelineSvg() {
  const origin = { y: 2026, m: 11 };
  const months = ['Nov', 'Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug'];
  const years = { 0: '2026', 2: '2027' };
  const colW = 86; const labelW = 230; const rowH = 34; const headH = 40;
  const width = labelW + colW * months.length + 10;
  const height = headH + rowH * plan.phases.length + 30;
  const x = (iso) => labelW + monthIndex(iso, origin) * colW;
  const parts = [];
  months.forEach((month, index) => {
    const left = labelW + index * colW;
    parts.push(`<rect class="tl-month ${index % 2 ? 'tl-alt' : ''}" x="${left}" y="${headH - 6}" width="${colW}" height="${height - headH - 18}"/>`);
    parts.push(`<text class="tl-head" x="${left + colW / 2}" y="${headH - 14}">${month}${years[index] ? ` <tspan class="tl-year">${years[index]}</tspan>` : ''}</text>`);
  });
  plan.phases.forEach((phase, index) => {
    const y = headH + index * rowH;
    const left = x(phase.start); const right = x(phase.end);
    parts.push(`<a href="#phase-${phase.id}"><text class="tl-label" x="${labelW - 14}" y="${y + 21}">${phase.number}. ${esc(phase.title)}</text>`);
    parts.push(`<rect class="tl-bar tl-${phase.priority}" x="${left.toFixed(1)}" y="${y + 7}" width="${(right - left).toFixed(1)}" height="20" rx="4"><title>${esc(phase.title)}: ${esc(phase.window)}</title></rect></a>`);
  });
  const offerX = x('2026-12-31'); const moveX = x('2027-07-01');
  parts.push(`<line class="tl-mark" x1="${offerX}" x2="${offerX}" y1="${headH - 6}" y2="${height - 18}"/><text class="tl-mark-label" x="${offerX - 6}" y="${height - 6}" text-anchor="end">Wolf offer ends Dec 31</text>`);
  parts.push(`<line class="tl-mark tl-move" x1="${moveX}" x2="${moveX}" y1="${headH - 6}" y2="${height - 18}"/><text class="tl-mark-label tl-move" x="${moveX + 6}" y="${height - 6}">Move in, summer 2027</text>`);
  return `<svg class="timeline" viewBox="0 0 ${width} ${height}" role="img" aria-label="Proposed timeline of the remodel phases from November 2026 to August 2027">${parts.join('')}</svg>`;
}

// ---------- HTML pieces ----------
const priority = (id) => plan.priorities.find((entry) => entry.id === id);
const chip = (id) => `<span class="chip chip-${esc(id)}">${esc(priority(id)?.short ?? id)}</span>`;

function phaseSection(phase) {
  const tasks = phase.tasks.map((task) => {
    const links = (task.links ?? []).map((link) => `<a href="${esc(link.href)}" target="_blank" rel="noopener">${esc(link.label)} ↗</a>`).join(' · ');
    const refs = (task.products ?? []).filter((id) => CATEGORIES[id]).map((id) => `<a class="task-ref" href="#product-${esc(id)}">${esc(CATEGORIES[id].title)}</a>`).join('');
    return `<li class="task"><label><input type="checkbox" data-task="${esc(task.id)}"><span class="task-text">${esc(task.text)}${links ? ` <span class="task-links">${links}</span>` : ''}</span></label><span class="task-meta">${chip(task.priority)}${refs}</span></li>`;
  }).join('');
  return `<section class="phase" id="phase-${esc(phase.id)}" data-phase="${esc(phase.id)}"><div class="phase-heading"><div><p class="eyebrow">Phase ${phase.number} · ${esc(phase.window)}</p><h3>${esc(phase.title)}</h3><p class="phase-summary">${esc(phase.summary)}</p></div><p class="phase-progress" data-progress="${esc(phase.id)}" aria-live="polite"></p></div><ul class="tasks">${tasks}</ul></section>`;
}

function productCard(item) {
  // Stored copies are preferred; a card falls back to the manufacturer's image until one is fetched.
  const src = item.image || item.imageUrl;
  const image = src
    ? `<img src="${esc(src)}" alt="${esc(item.name)}" loading="lazy" decoding="async" width="640" height="480"${item.image ? '' : ' referrerpolicy="no-referrer"'}>`
    : `<span class="product-image-empty">No image yet</span>`;
  const tier = item.role ?? TIER_LABEL[item.tier] ?? item.tier;
  const apple = item.appleHome ? `<span class="apple apple-${esc(item.appleHome)}">${esc(APPLE_LABEL[item.appleHome] ?? item.appleHome)}</span>` : '';
  const caveats = item.caveats ? `<p class="product-caveat">${esc(item.caveats)}</p>` : '';
  const price = `<strong>${esc(money(item.price))}</strong>${item.priceNote ? `<small>${esc(item.priceNote)}</small>` : ''}`;
  return `<article class="product tier-${esc(item.tier)}${item.currentPick ? ' product-pick' : ''}"><div class="product-image">${image}<span class="tier-badge">${esc(tier)}</span>${item.optional ? '<span class="optional-badge">Optional</span>' : item.shared ? '<span class="optional-badge">Shared with the whole kitchen</span>' : ''}${item.currentPick ? '<span class="pick-badge">Your pick</span>' : ''}</div><div class="product-copy"><p class="product-brand">${esc(item.brand)}${item.model ? ` · ${esc(item.model)}` : ''}</p><h5>${esc(item.name)}</h5><p class="product-price">${price}</p><p class="product-blurb">${esc(item.blurb)}</p>${caveats}${apple}${item.url ? `<a class="product-link" href="${esc(item.url)}" target="_blank" rel="noopener">View product ↗</a>` : ''}</div></article>`;
}

/** The appliances the owner is actively choosing get their own expandable panels ahead of everything else. */
export const FEATURED = [
  { id: 'rangetop', title: 'Rangetop', categories: ['rangetop'] },
  { id: 'ovens', title: 'Ovens', categories: ['double-oven'] },
  { id: 'laundry', title: 'Washer and dryer', categories: ['washer', 'dryer'] },
  { id: 'fridge', title: 'Fridge', categories: ['refrigerator'] },
  { id: 'beverage', title: 'Beverage fridges', categories: ['beverage-fridge-kitchen', 'beverage-fridge-owner', 'beverage-fridge-penthouse'] },
  { id: 'dishwasher', title: 'Dishwasher', categories: ['dishwasher'] },
];
const FEATURED_CATEGORIES = new Set(FEATURED.flatMap((entry) => entry.categories));
const TIER_ORDER = { good: 0, better: 1, best: 2, considered: 3 };
const sortTiers = (items) => [...items].sort((a, b) => (TIER_ORDER[a.tier] ?? 9) - (TIER_ORDER[b.tier] ?? 9));

function pickThumb(item) {
  const src = item && (item.image || item.imageUrl);
  return src ? `<img class="pick-thumb" src="${esc(src)}" alt="" loading="lazy" decoding="async" width="96" height="72"${item.image ? '' : ' referrerpolicy="no-referrer"'}>` : '<span class="pick-thumb pick-thumb-empty"></span>';
}

/** One line on how the three tiers were split, naming the brands, with the owner's pick called out. */
function tierLine(items) {
  const bundles = bundleGroups(items);
  if (bundles.length) {
    return `<p class="tier-line">${bundles.map((bundle, index) => `<b>Option ${index + 1}</b> ${esc(bundle.title)}${bundle.pick ? ' <em>(your pick)</em>' : ''}`).join(' · ')}</p>`;
  }
  const parts = sortTiers(items).filter((item) => item.tier !== 'considered').map((item) => `<b>${esc(TIER_LABEL[item.tier] ?? item.tier)}</b> ${esc(item.brand)}${item.currentPick ? ' <em>(your pick)</em>' : ''}`);
  return `<p class="tier-line">${parts.join(' · ')}</p>`;
}

function tierRow(id, items, heading) {
  const meta = CATEGORIES[id];
  const qty = meta.qty > 1 ? `<span class="qty">× ${meta.qty}</span>` : '';
  const note = meta.note ? `<p class="category-note">${esc(meta.note)}</p>` : '';
  const title = heading ? `<h5 class="tier-row-title">${esc(heading)} ${qty}<span class="status status-${esc(meta.status)}">${esc(STATUS_LABEL[meta.status])}</span></h5>` : '';
  return `<div class="tier-row" id="product-${esc(id)}">${title}${note}${tierLine(items)}<div class="tiers">${sortTiers(items).map((item) => productCard(item)).join('')}</div></div>`;
}

function bundleRows(items) {
  const bundles = bundleGroups(items);
  if (!bundles.length) return '';
  return bundles.map((bundle, index) => {
    const parts = bundle.items.map((item) => productCard(item)).join('');
    return `<section class="bundle${bundle.pick ? ' bundle-pick' : ''}" id="bundle-${esc(bundle.id)}"><div class="bundle-heading"><div><p class="eyebrow">Option ${index + 1}${bundle.pick ? ' · your pick' : ''}</p><h5>${esc(bundle.title)}</h5><p class="bundle-subtitle">${esc(bundle.subtitle ?? '')}</p></div><p class="bundle-total"><strong>${esc(money(bundle.total))}</strong><small>${esc(bundle.totalNote ?? 'for the set')}</small></p></div><div class="tiers tiers-bundle">${parts}</div></section>`;
  }).join('');
}

function pickSummary(items) {
  const item = selectedItem(items);
  if (!item) return '';
  return `<span class="pick-summary">${item.currentPick ? 'Your pick' : 'Default until you choose'}: ${esc(item.name)} · ${esc(money(item.price))}</span>`;
}

function applianceSection(entry, byCategory) {
  const categories = entry.categories.filter((id) => byCategory.has(id));
  const status = categories.length ? CATEGORIES[categories[0]].status : 'proposed';
  const thumbs = categories.map((id) => pickThumb(selectedItem(byCategory.get(id)))).join('');
  const picks = categories.map((id) => pickSummary(byCategory.get(id))).join('');
  const body = categories.length
    ? categories.map((id) => tierRow(id, byCategory.get(id), categories.length > 1 ? CATEGORIES[id].title : '')).join('')
    : '<p class="summary-note">Research for this appliance is still being merged.</p>';
  return `<details class="appliance" id="appliance-${esc(entry.id)}"><summary><span class="pick-thumbs">${thumbs}</span><span class="appliance-title"><span class="appliance-name">${esc(entry.title)}<span class="status status-${esc(status)}">${esc(STATUS_LABEL[status])}</span></span>${picks}</span><span class="chevron" aria-hidden="true">›</span></summary><div class="appliance-body">${body}</div></details>`;
}

function categorySection(id, items) {
  const meta = CATEGORIES[id];
  const qty = meta.qty > 1 ? `<span class="qty">× ${meta.qty}</span>` : '';
  const note = meta.note ? `<p class="category-note">${esc(meta.note)}</p>` : '';
  const loose = sortTiers(items.filter((item) => !item.bundle));
  const looseHtml = loose.length ? `<div class="tiers">${loose.map((item) => productCard(item)).join('')}</div>` : '';
  return `<details class="category" id="product-${esc(id)}"><summary><span class="pick-thumbs">${pickThumb(selectedItem(items))}</span><span class="appliance-title"><span class="appliance-name">${esc(meta.title)} ${qty}<span class="status status-${esc(meta.status)}">${esc(STATUS_LABEL[meta.status])}</span></span>${pickSummary(items)}</span><span class="chevron" aria-hidden="true">›</span></summary><div class="appliance-body">${note}${tierLine(items)}${bundleRows(items)}${looseHtml}</div></details>`;
}

function groupSection(group, byCategory) {
  const categories = group.categories.filter((id) => byCategory.has(id) && !FEATURED_CATEGORIES.has(id));
  if (!categories.length) return '';
  const notes = products.notes?.[group.id] ?? [];
  const notesHtml = notes.length ? `<details class="group-notes"><summary>What the research turned up</summary><ul>${notes.map((note) => `<li>${esc(note)}</li>`).join('')}</ul></details>` : '';
  const phase = plan.phases.find((entry) => entry.id === group.phase);
  return `<section class="product-group" id="group-${esc(group.id)}"><div class="group-heading"><h3>${esc(group.title)}</h3>${phase ? `<a class="group-phase" href="#phase-${esc(phase.id)}">Phase ${phase.number} · ${esc(phase.title)}</a>` : ''}</div>${notesHtml}${categories.map((id) => categorySection(id, byCategory.get(id))).join('')}</section>`;
}

export function shoppingSummary(byCategory) {
  const rows = []; let total = 0; let unpriced = 0;
  for (const group of GROUPS) {
    for (const id of group.categories) {
      const items = byCategory.get(id); if (!items) continue;
      const meta = CATEGORIES[id]; const item = selectedItem(items);
      const line = item.price != null && !meta.unit ? item.price * meta.qty : null;
      if (line != null) total += line; else unpriced += 1;
      rows.push({ group: group.title, category: meta.title, item, qty: meta.qty, unit: Boolean(meta.unit), line, status: meta.status });
    }
  }
  return { rows, total, unpriced };
}

function summaryTable(summary) {
  if (!summary.rows.length) return '';
  const body = summary.rows.map((row) => `<tr><td>${esc(row.category)}</td><td>${esc(row.item.name)}<small>${row.item.currentPick ? 'Your pick' : 'Proposed default (Better tier)'}</small></td><td class="num">${row.qty}</td><td class="num">${esc(money(row.item.price))}${row.unit ? '<small>per unit</small>' : ''}</td><td class="num">${row.line == null ? '—' : esc(money(row.line))}</td></tr>`).join('');
  return `<div class="table-wrap"><table class="summary"><thead><tr><th>Item</th><th>Selection</th><th class="num">Qty</th><th class="num">Each</th><th class="num">Line</th></tr></thead><tbody>${body}</tbody><tfoot><tr><td colspan="4">Priced lines so far</td><td class="num">${esc(money(summary.total))}</td></tr></tfoot></table></div><p class="summary-note">${summary.unpriced} line${summary.unpriced === 1 ? '' : 's'} still need a quote or a per-square-foot measure. Prices are list or street prices gathered in November 2026, not quotes.</p>`;
}

// ---------- Page ----------
export function buildPage() {
  const byCategory = new Map();
  for (const item of products.items ?? []) {
    if (!CATEGORIES[item.category]) continue;
    if (!byCategory.has(item.category)) byCategory.set(item.category, []);
    byCategory.get(item.category).push(item);
  }
  const summary = shoppingSummary(byCategory);
  const dates = plan.dates.map((date) => `<dt>${esc(date.label)}</dt><dd${date.emphasis ? ' class="move-date"' : ''}>${esc(date.value)}${date.note ? ` <small>${esc(date.note)}</small>` : ''}</dd>`).join('');
  const priorities = plan.priorities.map((entry) => `<li>${chip(entry.id)}<strong>${esc(entry.label)}</strong><span>${esc(entry.description)}</span></li>`).join('');
  const floors = LEVELS.map((level) => `<figure class="floor" id="floor-${esc(level.key)}"><figcaption><strong>${esc(level.title)}</strong><span>${esc(level.subtitle)}</span></figcaption>${floorPlanSvg(level)}</figure>`).join('');
  const legend = plan.markers.legend.map((entry) => `<li><i style="background:${MARKER_COLORS[entry.kind] ?? '#333'}">${esc(entry.kind === 'speaker' ? '1' : entry.glyph)}</i>${esc(entry.label)}</li>`).join('');
  const zones = plan.sonosZones.zones.map((zone) => `<tr><td>${esc(zone.level)}</td><td class="num">${zone.zone}</td><td>${esc(zone.areas)}</td></tr>`).join('');
  const groups = GROUPS.map((group) => groupSection(group, byCategory)).join('');
  const why = plan.why.map((entry) => `<article><h3>${esc(entry.title)}</h3><p>${esc(entry.text)}</p></article>`).join('');
  const tradeoffs = plan.tradeoffs.map((entry) => `<li><strong>${esc(entry.title)}.</strong> ${esc(entry.text)}</li>`).join('');
  const shops = plan.shops.map((shop) => `<article><h3>${esc(shop.group)}</h3><ul>${shop.items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></article>`).join('');
  const checklist = plan.dealerChecklist.map((item) => `<li>${esc(item)}</li>`).join('');
  const taskCount = plan.phases.reduce((sum, phase) => sum + phase.tasks.length, 0);
  const jump = [['timeline', 'Timeline'], ['phases', 'Phases'], ['floor-plans', 'Floor plans'], ['shopping', 'What to buy'], ['sonos', 'Sonos zones'], ['shops', 'Where to shop']].map(([id, label]) => `<a href="#${id}">${label}</a>`).join('');

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#f5f2ec"><title>Remodeling · Home 708</title><link rel="stylesheet" href="remodeling-plan-assets/remodeling-plan.css"><script src="remodeling-plan-assets/remodeling-plan.js" defer></script></head><body>
<a class="skip" href="#main">Skip to plan</a>
<main id="main" class="remodel">
<section class="hero"><div><p class="eyebrow">${esc(plan.version)} · updated ${esc(plan.updated)} · before furniture</p><h1>${esc(plan.headline)}<br><em>${esc(plan.headlineEm)}</em></h1><p class="lead">${esc(plan.lead)}</p><p class="hero-source">Seeded from <a href="${esc(plan.source.url)}" target="_blank" rel="noopener">${esc(plan.source.title)} ↗</a>. Tick tasks here; this browser remembers them.</p><nav class="jump" aria-label="Sections">${jump}</nav><button id="print-plan" class="button" type="button">Print / save PDF</button></div><aside><p class="eyebrow">The dates that matter</p><dl>${dates}</dl></aside></section>

<section class="priorities" aria-label="Priority tiers"><ul>${priorities}</ul></section>

<section class="section" id="timeline"><div class="section-heading"><div><p class="eyebrow">Visual</p><h2>One pass through the house</h2></div><p>Proposed windows. The contractor sets real dates; the order is what matters.</p></div>${timelineSvg()}</section>

<section class="section" id="phases"><div class="section-heading"><div><p class="eyebrow">Plan</p><h2>${taskCount} tasks in ${plan.phases.length} phases</h2></div><p class="overall-progress" id="overall-progress" aria-live="polite"></p></div>${plan.phases.map(phaseSection).join('')}</section>

<section class="section" id="floor-plans"><div class="section-heading"><div><p class="eyebrow">Visual</p><h2>Where the wire goes</h2></div><p>Markers follow the Sonos zone plan and the wiring list. Hover or focus a marker for its note.</p></div><ul class="legend">${legend}</ul><div class="floors">${floors}</div><ul class="plain-notes">${plan.markers.notes.map((note) => `<li>${esc(note)}</li>`).join('')}</ul></section>

<section class="section" id="shopping"><div class="section-heading"><div><p class="eyebrow">What to buy</p><h2>Picks by tier</h2></div><p>Good, Better and Best for every item. Your decided picks are outlined in green; the rest default to Better until you choose. Open any row to compare the three.</p></div>
<div class="appliances" id="appliances"><h3>Appliances</h3><p class="muted">The six you are choosing now. Each row opens to show every tier with pictures, prices and links.</p>${FEATURED.map((entry) => applianceSection(entry, byCategory)).join('')}</div>
<div class="summary-block"><h3>Current selections</h3>${summaryTable(summary) || '<p class="summary-note">Product research has not been merged yet.</p>'}<div class="appliance-budget"><h3>Appliance budget</h3><p>${esc(plan.budget.appliances.note)}</p><p class="muted">${esc(plan.budget.appliances.caveat)}</p></div></div>
${groups || '<p class="summary-note">Product cards appear here once the research file is in place.</p>'}
</section>

<section class="section" id="why"><div class="section-heading"><div><p class="eyebrow">Reasoning</p><h2>Why these picks</h2></div></div><div class="why">${why}</div><h3 class="sub">Known tradeoffs to watch</h3><ul class="tradeoffs">${tradeoffs}</ul></section>

<section class="section" id="sonos"><div class="section-heading"><div><p class="eyebrow">Audio</p><h2>Sonos zone plan</h2></div><p>${esc(plan.sonosZones.intro)}</p></div><div class="table-wrap"><table class="zones"><thead><tr><th>Level</th><th class="num">Zone</th><th>Areas</th></tr></thead><tbody>${zones}</tbody></table></div><ul class="plain-notes">${plan.sonosZones.notes.map((note) => `<li>${esc(note)}</li>`).join('')}</ul></section>

<section class="section" id="shops"><div class="section-heading"><div><p class="eyebrow">Buying</p><h2>Where to shop and deals</h2></div><p>${esc(plan.shopsNote)}</p></div><div class="shops">${shops}</div><h3 class="sub">Dealer call checklist</h3><ol class="checklist">${checklist}</ol><p class="muted sources">${esc(plan.sources)}</p></section>
</main>
<footer class="site-footer"><span>Home 708 · Remodeling</span><span>Prices change; nothing here is a quote.</span></footer>
</body></html>`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await fs.mkdir(assets, { recursive: true });
  for (const file of ['remodeling-plan.css', 'remodeling-plan.js']) {
    await fs.copyFile(path.join(root, 'scripts/design-library', file), path.join(assets, file));
  }
  await fs.writeFile(path.join(docs, 'remodeling-plan.html'), buildPage());
  const count = (products.items ?? []).length;
  console.log(`remodeling-plan.html written with ${plan.phases.length} phases and ${count} product tiers`);
}
