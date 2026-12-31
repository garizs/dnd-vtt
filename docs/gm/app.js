const $ = (s, at = document) => at.querySelector(s), $$ = (s, at = document) => [...at.querySelectorAll(s)];
const big = $('#big');
for (const shot of $$('.shot')) shot.addEventListener('click', () => { const img = $('img', big); img.src = 'img/' + shot.dataset.big + '.webp'; img.alt = $('img', shot).alt; big.showModal(); });
big.addEventListener('click', () => big.close());
$('[data-menu]').addEventListener('click', e => e.currentTarget.setAttribute('aria-expanded', $('.side').classList.toggle('open')));
$('.side [aria-current]')?.scrollIntoView({ block: 'nearest' });

const ask = $('#ask'), field = $('input', ask), list = $('ul', ask), none = $('.none', ask);
const plain = s => s.toLowerCase().replaceAll('ё', 'е'), safe = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
const rows = window.WIKI.map(r => ({ ...r, T: plain(r.t), N: plain(r.n), X: plain(r.x) }));
function search() {
  // Окончание длинного слова не важно: «туманом» найдёт «туман».
  const words = plain(field.value).split(/[^a-zа-я0-9]+/).filter(Boolean).map(w => w.length > 5 ? w.slice(0, -2) : w.length > 3 ? w.slice(0, -1) : w);
  const hits = words.length ? rows.map(r => ({ r, score: words.every(w => (r.T + ' ' + r.N + ' ' + r.X).includes(w)) ? words.reduce((n, w) => n + (r.T.startsWith(w) ? 9 : r.T.includes(w) ? 6 : 0) + (r.N.includes(w) ? 2 : 0) + (r.X.includes(w) ? 1 : 0), 0) : 0 })).filter(h => h.score).sort((a, b) => b.score - a.score).slice(0, 30) : rows.filter(r => !r.id).map(r => ({ r }));
  list.innerHTML = hits.map(({ r }, i) => {
    const at = words.length ? Math.max(0, r.X.indexOf(words.find(w => r.X.includes(w)) ?? '') - 50) : 0, bit = safe((at ? '…' : '') + r.x.slice(at, at + 190));
    const lit = words.length ? bit.replace(new RegExp('(' + words.map(w => w.replaceAll('е', '[её]')).join('|') + ')[а-яё]*', 'gi'), '<mark>$&</mark>') : bit;
    return `<li><a href="${r.p}.html${r.id ? '#' + r.id : ''}"${i ? '' : ' class="on"'}><b>${safe(r.t)}</b>${r.id ? `<small>${safe(r.n)}</small><br>` : ''}${lit}</a></li>`;
  }).join('');
  none.hidden = hits.length > 0;
}
function open() { ask.showModal(); field.value = ''; search(); field.focus(); }
$$('[data-find]').forEach(b => b.addEventListener('click', open));
field.addEventListener('input', search);
field.addEventListener('keydown', e => {
  const all = $$('a', list), now = all.findIndex(a => a.classList.contains('on'));
  if (e.key === 'Enter') { e.preventDefault(); all[now]?.click(); }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const next = Math.min(all.length - 1, Math.max(0, now + (e.key === 'ArrowDown' ? 1 : -1))); all.forEach((a, i) => a.classList.toggle('on', i === next)); all[next]?.scrollIntoView({ block: 'nearest' }); }
});
list.addEventListener('click', e => { if (e.target.closest('a')) ask.close(); });
ask.addEventListener('click', e => { if (e.target === ask) ask.close(); });
addEventListener('keydown', e => { if ((e.key === '/' || e.code === 'Slash') && !e.ctrlKey && !e.metaKey && !$('dialog[open]')) { e.preventDefault(); open(); } });

for (const map of $$('[data-map]')) {
  const pins = $$('.pin', map), lines = $$(`[data-legend=${map.dataset.map}] li`), mark = n => [pins, lines].forEach(l => l.forEach((el, i) => el.classList.toggle('on', i === n)));
  pins.forEach((pin, i) => { pin.setAttribute('aria-label', $('b', lines[i]).textContent); pin.addEventListener('mouseenter', () => mark(i)); pin.addEventListener('click', () => { mark(i); lines[i].scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }); });
  lines.forEach((line, i) => line.addEventListener('mouseenter', () => mark(i)));
}
