const dataElement = document.getElementById('bid-scope-data');
const items = JSON.parse(dataElement?.textContent || '[]');
const byId = (id) => document.getElementById(id);
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function fill(id, key, label) {
  const values = [...new Set(items.map((item) => item[key]))].sort();
  byId(id).innerHTML = `<option value="">All ${label}</option>` + values.map((value) => `<option>${escapeHtml(value)}</option>`).join('');
}

fill('bid-room', 'room', 'rooms');
fill('bid-floor', 'floor', 'floors');
fill('bid-timeline', 'timeline', 'timelines');
fill('bid-contractor', 'contractor', 'contractors');
fill('bid-package', 'bid', 'bid packages');

function render() {
  const query = byId('bid-search').value.toLowerCase();
  const filters = {
    room: byId('bid-room').value,
    floor: byId('bid-floor').value,
    timeline: byId('bid-timeline').value,
    contractor: byId('bid-contractor').value,
    bid: byId('bid-package').value,
  };
  const rows = items.filter((item) => (!query || JSON.stringify(item).toLowerCase().includes(query))
    && Object.entries(filters).every(([key, value]) => !value || item[key] === value));
  byId('bid-count').textContent = `${rows.length} of ${items.length} scope items`;
  byId('bid-items').innerHTML = rows.map((item) => `<article class="item"><h3>${escapeHtml(item.title)}</h3><div class="meta"><span class="tag bid">Bid ${escapeHtml(item.bid)}</span><span class="tag">${escapeHtml(item.room)}</span><span class="tag">${escapeHtml(item.floor)}</span><span class="tag">${escapeHtml(item.timeline)}</span><span class="tag">${escapeHtml(item.contractor)}</span><span class="tag">${escapeHtml(item.status)}</span></div><p>${escapeHtml(item.detail)}</p></article>`).join('');
}

document.querySelectorAll('.filters input, .filters select').forEach((element) => element.addEventListener('input', render));
document.getElementById('print-bid-scope')?.addEventListener('click', () => window.print());
render();
