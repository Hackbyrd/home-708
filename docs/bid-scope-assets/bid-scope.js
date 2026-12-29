const byId = (id) => document.getElementById(id);
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

// Floor-plan explorer
document.querySelectorAll('[data-floor-tab]').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('[data-floor-tab]').forEach((entry) => entry.setAttribute('aria-pressed', String(entry === tab)));
    document.querySelectorAll('[data-floor-panel]').forEach((panel) => { panel.hidden = panel.dataset.floorPanel !== tab.dataset.floorTab; });
  });
});

// Master searchable scope
const dataElement = byId('bid-scope-data');
const items = JSON.parse(dataElement?.textContent || '[]');
if (byId('bid-items')) {
  const fill = (id, key, label) => {
    const values = [...new Set(items.map((item) => item[key]))].sort();
    byId(id).innerHTML = `<option value="">All ${label}</option>` + values.map((value) => `<option>${escapeHtml(value)}</option>`).join('');
  };
  fill('bid-room', 'room', 'rooms'); fill('bid-floor', 'floor', 'floors'); fill('bid-timeline', 'timeline', 'timelines');
  fill('bid-contractor', 'contractor', 'contractors'); fill('bid-package', 'bid', 'bid packages');
  const render = () => {
    const query = byId('bid-search').value.toLowerCase();
    const filters = { room: byId('bid-room').value, floor: byId('bid-floor').value, timeline: byId('bid-timeline').value, contractor: byId('bid-contractor').value, bid: byId('bid-package').value };
    const rows = items.filter((item) => (!query || JSON.stringify(item).toLowerCase().includes(query)) && Object.entries(filters).every(([key, value]) => !value || item[key] === value));
    byId('bid-count').textContent = `${rows.length} of ${items.length} scope items`;
    byId('bid-items').innerHTML = rows.map((item) => `<article class="item"><p class="eyebrow">Bid ${escapeHtml(item.bid)} · ${escapeHtml(item.room)}</p><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.detail)}</p><div class="meta"><span class="tag">${escapeHtml(item.floor)}</span><span class="tag">${escapeHtml(item.timeline)}</span><span class="tag">${escapeHtml(item.contractor)}</span><span class="tag">${escapeHtml(item.status)}</span></div></article>`).join('');
  };
  document.querySelectorAll('.filters input, .filters select').forEach((element) => element.addEventListener('input', render));
  render();
}

// Contractor scope checklist: search, count and remember checks in this browser.
const scopeCards = [...document.querySelectorAll('.scope-card')];
if (scopeCards.length) {
  const updateScope = () => {
    const query = (byId('scope-search')?.value || '').toLowerCase();
    let visible = 0; let checked = 0;
    for (const card of scopeCards) {
      const show = !query || card.dataset.search.includes(query);
      card.hidden = !show;
      if (show) visible += 1;
      if (card.querySelector('[data-scope-check]')?.checked) checked += 1;
    }
    if (byId('scope-count')) byId('scope-count').textContent = `${visible} shown · ${checked} checked for proposal`;
  };
  for (const box of document.querySelectorAll('[data-scope-check]')) {
    const key = `home708-${box.dataset.scopeCheck}`;
    try { box.checked = localStorage.getItem(key) === '1'; } catch { /* private mode */ }
    box.addEventListener('change', () => {
      try { localStorage.setItem(key, box.checked ? '1' : '0'); } catch { /* private mode */ }
      updateScope();
    });
  }
  byId('scope-search')?.addEventListener('input', updateScope);
  updateScope();
}

// Proposal form total + copyable summary
const priceInputs = [...document.querySelectorAll('[data-proposal-price]')];
function proposalTotal() {
  return priceInputs.reduce((sum, input) => sum + (Number(String(input.value).replace(/[^0-9.]/g, '')) || 0), 0);
}
function updateProposalTotal() {
  const total = byId('proposal-total');
  if (total) total.textContent = proposalTotal().toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
}
priceInputs.forEach((input) => input.addEventListener('input', updateProposalTotal));
updateProposalTotal();

document.querySelector('[data-copy-proposal]')?.addEventListener('click', async () => {
  const lines = [document.title, ''];
  document.querySelectorAll('.proposal tbody tr').forEach((row) => {
    const room = row.cells[0]?.textContent.trim();
    const price = row.querySelector('[data-proposal-price]')?.value.trim();
    const note = row.cells[2]?.querySelector('input')?.value.trim();
    if (price || note) lines.push(`${room}: ${price || 'TBD'}${note ? ` (${note})` : ''}`);
  });
  lines.push(`Total: ${byId('proposal-total')?.textContent || '$0'}`);
  document.querySelectorAll('[data-proposal-field]').forEach((input) => {
    if (input.value.trim()) lines.push(`${input.dataset.proposalField}: ${input.value.trim()}`);
  });
  const status = document.querySelector('.copy-status');
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    if (status) status.textContent = 'Proposal summary copied. Paste it into your email or proposal.';
  } catch {
    if (status) status.textContent = lines.join(' · ');
  }
});

document.querySelectorAll('[data-print]').forEach((button) => button.addEventListener('click', () => window.print()));
