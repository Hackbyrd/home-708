import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROOMS } from '../data/blueprint.js';
import { CATEGORIES, GROUPS, buildPage, selectedItem } from '../scripts/build-remodeling-plan.mjs';

const plan = JSON.parse(readFileSync(new URL('../docs/remodeling-plan.json', import.meta.url), 'utf8'));
const productsPath = new URL('../docs/remodeling-plan-products.json', import.meta.url);
const products = existsSync(productsPath) ? JSON.parse(readFileSync(productsPath, 'utf8')) : null;
const roomExists = (ref: string) => {
  const [level, room] = ref.split('.');
  return Boolean((ROOMS as Record<string, Record<string, unknown>>)[level]?.[room]);
};

describe('remodeling plan data', () => {
  it('keeps every task on a known priority and product category', () => {
    const priorities = new Set(plan.priorities.map((entry: { id: string }) => entry.id));
    const ids = new Set<string>();
    for (const phase of plan.phases) {
      expect(priorities.has(phase.priority)).toBe(true);
      expect(phase.start < phase.end).toBe(true);
      for (const task of phase.tasks) {
        expect(ids.has(task.id), `duplicate task id ${task.id}`).toBe(false);
        ids.add(task.id);
        expect(priorities.has(task.priority)).toBe(true);
        for (const category of task.products ?? []) expect(CATEGORIES[category], `unknown category ${category} on ${task.id}`).toBeDefined();
      }
    }
    expect(ids.size).toBeGreaterThan(60);
  });

  it('places every floor-plan marker and Sonos zone in a room the model knows', () => {
    const kinds = new Set(plan.markers.legend.map((entry: { kind: string }) => entry.kind));
    for (const [room, markers] of Object.entries(plan.markers.rooms) as [string, { kind: string; zone?: number }[]][]) {
      expect(roomExists(room), `marker room ${room}`).toBe(true);
      for (const marker of markers) {
        expect(kinds.has(marker.kind), `marker kind ${marker.kind}`).toBe(true);
        if (marker.kind === 'speaker') expect(marker.zone).toBeGreaterThan(0);
      }
    }
    expect(plan.sonosZones.zones.map((zone: { zone: number }) => zone.zone)).toEqual(Array.from({ length: 13 }, (_, i) => i + 1));
    for (const zone of plan.sonosZones.zones) for (const room of zone.rooms) expect(roomExists(room), `zone room ${room}`).toBe(true);
  });

  it('covers every product category in exactly one group', () => {
    const seen = new Map<string, number>();
    for (const group of GROUPS) for (const category of group.categories) seen.set(category, (seen.get(category) ?? 0) + 1);
    for (const category of Object.keys(CATEGORIES)) expect(seen.get(category), category).toBe(1);
  });

  it('prefers the owner pick, then the Better tier, in the shopping summary', () => {
    const good = { tier: 'good' }; const better = { tier: 'better' }; const best = { tier: 'best', currentPick: true };
    expect(selectedItem([good, better, best])).toBe(best);
    expect(selectedItem([good, better])).toBe(better);
    expect(selectedItem([good])).toBe(good);
  });

  it('renders the page with the timeline, four floor plans and every phase', () => {
    const html = buildPage();
    expect(html).toContain('<svg class="timeline"');
    expect((html.match(/<svg class="floor-plan"/g) ?? []).length).toBe(4);
    for (const phase of plan.phases) expect(html).toContain(`id="phase-${phase.id}"`);
    expect(html).toContain('Sonos zone plan');
    expect(html).not.toContain('undefined');
  });
});

describe.skipIf(!products)('researched products', () => {
  it('attach to known categories with a tier, a link and a stored image', () => {
    const byCategory = new Map<string, number>();
    for (const item of products.items) {
      expect(CATEGORIES[item.category], item.id).toBeDefined();
      expect(['good', 'better', 'best', 'considered', 'bundle']).toContain(item.tier);
      expect(item.url, item.id).toMatch(/^https?:\/\//);
      expect(item.name, item.id).toBeTruthy();
      if (item.image) expect(existsSync(new URL(`../docs/${item.image}`, import.meta.url)), item.image).toBe(true);
      byCategory.set(item.category, (byCategory.get(item.category) ?? 0) + 1);
    }
    for (const [category, count] of byCategory) expect(count, category).toBeGreaterThanOrEqual(2);
  });

  it('marks the owner picks the doc already decided', () => {
    const picks = products.items.filter((item: { currentPick: boolean }) => item.currentPick);
    const categories = new Set(picks.map((item: { category: string }) => item.category));
    for (const category of ['rangetop', 'double-oven', 'hood', 'refrigerator', 'dishwasher', 'washer', 'dryer', 'beverage-fridge-kitchen', 'beverage-fridge-owner', 'beverage-fridge-penthouse']) {
      expect(categories.has(category), `no owner pick marked for ${category}`).toBe(true);
    }
  });
});
