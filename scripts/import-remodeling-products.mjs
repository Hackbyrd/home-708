// Merges the researched product JSON files into docs/remodeling-plan-products.json
// and stores one small webp per product under docs/remodeling-plan-assets/products/.
//
//   npm run import:remodeling-products                 # merge docs/remodeling-plan-research/*.json and fetch images
//   npm run import:remodeling-products -- --skip-images # merge only; cards hotlink until images are fetched
//   npm run import:remodeling-products -- <folder>      # merge research files from another folder
//
// Each research file is { items: [...], notes: [...] }. Items keep their fields;
// `imageUrl` becomes a local `image` path once the picture is fetched and
// resized, and the group's notes are keyed by the group that owns the category.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { CATEGORIES, GROUPS } from './build-remodeling-plan.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const docs = path.join(root, 'docs');
const imageDir = path.join(docs, 'remodeling-plan-assets', 'products');
const args = process.argv.slice(2);
const skipImages = args.includes('--skip-images');
const source = args.find((arg) => !arg.startsWith('--')) ?? path.join(docs, 'remodeling-plan-research');

const existing = await fs.readFile(path.join(docs, 'remodeling-plan-products.json'), 'utf8').then(JSON.parse).catch(() => ({ items: [], notes: {} }));
const groupOf = (category) => GROUPS.find((group) => group.categories.includes(category))?.id;
const slug = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

await fs.mkdir(imageDir, { recursive: true });
const items = new Map(existing.items.map((item) => [item.id, item]));
const notes = { ...existing.notes };
let fetched = 0; let failed = 0; let skipped = 0;

for (const file of (await fs.readdir(source)).filter((name) => name.endsWith('.json')).sort()) {
  const data = JSON.parse(await fs.readFile(path.join(source, file), 'utf8'));
  for (const raw of data.items ?? []) {
    if (!CATEGORIES[raw.category]) { console.warn(`skip ${raw.id ?? raw.name}: unknown category ${raw.category}`); skipped += 1; continue; }
    if (!['good', 'better', 'best', 'considered', 'bundle'].includes(raw.tier)) { console.warn(`skip ${raw.id ?? raw.name}: tier ${raw.tier}`); skipped += 1; continue; }
    const id = slug(raw.id || `${raw.category}-${raw.tier}-${raw.brand}`);
    const item = {
      id, category: raw.category, tier: raw.tier, currentPick: Boolean(raw.currentPick),
      name: raw.name, brand: raw.brand ?? '', model: raw.model ?? '',
      price: typeof raw.price === 'number' ? raw.price : null, priceNote: raw.priceNote ?? '',
      url: raw.url ?? '', blurb: raw.blurb ?? '', caveats: raw.caveats ?? '',
      ...(raw.appleHome ? { appleHome: raw.appleHome } : {}),
      ...(raw.bundle ? { bundle: raw.bundle, role: raw.role ?? '', optional: Boolean(raw.optional), shared: Boolean(raw.shared) } : {}),
      image: items.get(id)?.image ?? null,
      imageUrl: raw.imageUrl ?? items.get(id)?.imageUrl ?? null,
    };
    if (!item.image && raw.imageUrl && !skipImages) {
      const target = path.join(imageDir, `${id}.webp`);
      try {
        const response = await fetch(raw.imageUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh) home-708 plan builder', Accept: 'image/*,*/*;q=0.8' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const type = response.headers.get('content-type') ?? '';
        if (!type.startsWith('image/')) throw new Error(`not an image: ${type}`);
        const buffer = Buffer.from(await response.arrayBuffer());
        await sharp(buffer, { failOn: 'none' }).flatten({ background: '#ffffff' }).resize({ width: 640, height: 480, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toFile(target);
        item.image = `remodeling-plan-assets/products/${id}.webp`;
        fetched += 1;
      } catch (error) {
        console.warn(`image failed for ${id}: ${error.message}`);
        failed += 1;
      }
    }
    items.set(id, item);
    const group = groupOf(raw.category);
    if (group && Array.isArray(data.notes)) notes[group] = [...new Set([...(notes[group] ?? []), ...data.notes])];
  }
}

const output = { updated: new Date().toISOString().slice(0, 10), items: [...items.values()], notes };
await fs.writeFile(path.join(docs, 'remodeling-plan-products.json'), JSON.stringify(output, null, 2) + '\n');
console.log(`${output.items.length} products merged; ${fetched} images fetched, ${failed} failed, ${skipped} items skipped`);
