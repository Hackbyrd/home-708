const KEY = 'home708-remodel-checks-v1';
const boxes = [...document.querySelectorAll('input[data-task]')];
function load() {
  try { return new Set(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { return new Set(); }
}
function save(done) {
  try { localStorage.setItem(KEY, JSON.stringify([...done])); } catch { /* private mode or blocked storage */ }
}
function refresh(done) {
  for (const box of boxes) {
    box.checked = done.has(box.dataset.task);
    box.closest('.task')?.classList.toggle('done', box.checked);
  }
  let total = 0; let finished = 0;
  for (const phase of document.querySelectorAll('.phase')) {
    const inputs = [...phase.querySelectorAll('input[data-task]')];
    const count = inputs.filter((input) => input.checked).length;
    total += inputs.length; finished += count;
    const label = phase.querySelector('[data-progress]');
    if (label) label.textContent = `${count} of ${inputs.length} done`;
  }
  const overall = document.querySelector('#overall-progress');
  if (overall) overall.textContent = `${finished} of ${total} done · ${Math.round((finished / Math.max(total, 1)) * 100)}%`;
}
const done = load();
refresh(done);
for (const box of boxes) {
  box.addEventListener('change', () => {
    if (box.checked) done.add(box.dataset.task); else done.delete(box.dataset.task);
    save(done); refresh(done);
  });
}
document.querySelector('#print-plan')?.addEventListener('click', () => window.print());
// A link into a collapsed product row opens the row before the browser scrolls to it.
function revealHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  const target = id && document.getElementById(id);
  if (!target) return;
  for (let node = target; node; node = node.parentElement) if (node.tagName === 'DETAILS') node.open = true;
  target.scrollIntoView({ block: 'start' });
}
window.addEventListener('hashchange', revealHash);
revealHash();
window.addEventListener('beforeprint', () => { for (const details of document.querySelectorAll('details')) details.open = true; });
// Wrap the timeline so narrow screens scroll it instead of shrinking it unreadably.
const timeline = document.querySelector('.timeline');
if (timeline && !timeline.parentElement.classList.contains('timeline-wrap')) {
  const wrap = document.createElement('div'); wrap.className = 'timeline-wrap';
  timeline.replaceWith(wrap); wrap.append(timeline);
}
