import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildBidPage, buildCabinetryPage, buildMasterPage } from '../scripts/build-bid-scope.mjs';

const scope = JSON.parse(readFileSync(new URL('../docs/bid-scope.json', import.meta.url), 'utf8'));

describe('renovation scope pages', () => {
  it('uses generic team roles and one cabinetry proposal page', () => {
    expect(scope.title).toBe('Renovation Scope');
    expect(scope.packages).toHaveLength(1);
    expect(scope.packages[0].href).toBe('cabinetry-proposal.html');
    expect(scope.roles.map((role: { title: string }) => role.title)).toContain('Project coordination');
    const master = buildMasterPage(scope);
    expect(master).toContain('Renovation Scope');
    expect(master).toContain('cabinetry-proposal.html');
    expect(master).toContain('4-door custom bi-fold doors');
    expect(master).toContain('Whole-house water filtration installation (GC)');
    expect(master).toContain('Installed on the construction/GC end');
    expect(master).toContain("construction team's licensed plumber");
    expect(master).toContain('permit/inspection if required and warranty for plumbing work');
    expect(master).not.toMatch(/Option 3|Bid [ABC]\b/);
  });

  it('renders the combined cabinetry page with proposal form and no private details', () => {
    const html = buildCabinetryPage(scope);
    expect(html).toContain('Whole-Home Cabinetry Proposal');
    expect(html).toContain('Cabinetry, Closets, Kitchen &amp; Bath');
    expect(html).toContain('floor-plan');
    expect(html).toContain('room-card');
    expect(html).toContain('data-proposal-price');
    expect(html).toContain('MHIC license');
    expect(html).toContain('Whole-house water filtration installation is construction/GC scope');
    expect(html).toContain('Water filtration boundary');
    expect(html).toContain('NEOREST LS');
    expect(html).toContain('DF36650/S/P');
    expect(html).not.toMatch(/Option 3|Bid [ABC]\b|hidden safe|31,200|53,169|56,764|386,400|840K|855K/i);
  });

  it('keeps legacy bid URLs as redirects', () => {
    expect(buildBidPage(scope, 'A')).toContain('bid-scope.html');
    expect(buildBidPage(scope, 'B')).toContain('cabinetry-proposal.html');
    expect(buildBidPage(scope, 'C')).toContain('cabinetry-proposal.html');
  });
});
