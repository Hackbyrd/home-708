import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildPage } from '../scripts/build-bid-scope.mjs';

const scope = JSON.parse(readFileSync(new URL('../docs/bid-scope.json', import.meta.url), 'utf8'));

describe('bid scope page', () => {
  it('keeps the three bid packages and specialist boundary explicit', () => {
    expect(scope.packages.map((entry: { id: string }) => entry.id)).toEqual(['A', 'B', 'C', 'Separate / specialist']);
    expect(scope.items.length).toBeGreaterThan(60);
    for (const item of scope.items) {
      expect(item.room).toBeTruthy();
      expect(item.timeline).toBeTruthy();
      expect(item.contractor).toBeTruthy();
      expect(item.bid).toBeTruthy();
    }
  });

  it('renders decided bidets and appliances without private pricing or security detail', () => {
    const html = buildPage(scope);
    expect(html).toContain('NEOREST LS');
    expect(html).toContain('NEOREST AS');
    expect(html).toContain('DF36650/S/P');
    expect(html).toContain('bid-scope-assets/bid-scope.css');
    expect(html).not.toMatch(/hidden safe|31,200|53,169|56,764|840K|855K/i);
  });
});
