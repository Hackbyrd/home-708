import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildBidPage, buildMasterPage } from '../scripts/build-bid-scope.mjs';

const scope = JSON.parse(readFileSync(new URL('../docs/bid-scope.json', import.meta.url), 'utf8'));

describe('bid scope pages', () => {
  it('keeps the master and three contractor packages explicit', () => {
    expect(scope.packages.map((entry: { id: string }) => entry.id)).toEqual(['A', 'B', 'C', 'Separate / specialist']);
    expect(scope.items.length).toBeGreaterThan(60);
    const master = buildMasterPage(scope);
    expect(master).toContain('bid-a.html');
    expect(master).toContain('bid-b.html');
    expect(master).toContain('bid-c.html');
    expect(master).toContain('floor-plan');
    expect(master).toContain('room-card');
  });

  it('renders visual contractor pages with proposal forms and no private pricing', () => {
    for (const id of ['A', 'B', 'C']) {
      const html = buildBidPage(scope, id);
      expect(html).toContain(`Bid ${id}`);
      expect(html).toContain('floor-plan');
      expect(html).toContain('room-card');
      expect(html).toContain('Proposal form');
      expect(html).toContain('data-proposal-price');
      expect(html).not.toMatch(/hidden safe|31,200|53,169|56,764|840K|855K/i);
    }
    expect(buildBidPage(scope, 'B')).toContain('NEOREST LS');
    expect(buildBidPage(scope, 'B')).toContain('DF36650/S/P');
  });
});
