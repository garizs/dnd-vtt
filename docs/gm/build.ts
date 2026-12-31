// Собирает руководство мастера из src/*.md в готовые страницы: node docs/gm/build.ts
// Разметка: [[Кнопка]], {{Клавиша}}, **важно**, [текст](страница#раздел), «> » совет, «! » важно, ![кадр|подпись].
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Page = { id: string; title: string; group: string; lead: string; body: string; heads: { id: string; text: string }[]; found: { t: string; id: string; x: string }[] };
const here = import.meta.dirname, src = join(here, 'src');
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const slug = (s: string) => s.toLowerCase().replace(/[«»"?!.,:()]/g, '').trim().replace(/\s+/g, '-');
const link = (to: string) => /^https?:/.test(to) ? to : to.startsWith('#') ? to : to.replace(/^([\w-]+)/, '$1.html');
const inline = (s: string) => escape(s)
  .replace(/\[\[(.+?)\]\]/g, '<span class="ui">$1</span>').replace(/\{\{(.+?)\}\}/g, '<kbd>$1</kbd>')
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, text, to) => `<a href="${link(to)}">${text}</a>`);
const plain = (s: string) => s.replace(/\[\[|\]\]|\{\{|\}\}|\*\*/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

function read(file: string): Page {
  const [head, ...rest] = readFileSync(join(src, file), 'utf8').split('\n---\n'), meta = Object.fromEntries(head!.split('\n').map(l => l.split(/: (.*)/s) as [string, string]));
  const page: Page = { id: file.replace(/^\d+-|\.md$/g, ''), title: meta.title!, group: meta.group!, lead: meta.lead!, body: '', heads: [], found: [{ t: meta.title!, id: '', x: meta.lead! }] };
  const out: string[] = [];
  for (const block of rest.join('\n---\n').trim().split(/\n{2,}/)) {
    const lines = block.split('\n'), first = lines[0]!;
    const note = (kind: string, name: string) => out.push(`<aside class="${kind}"><b>${name}</b> ${inline(lines.map(l => l.slice(2)).join(' '))}</aside>`);
    let m: RegExpMatchArray | null;
    if (first.startsWith('<')) { out.push(block); if (/legend/.test(first)) page.found.at(-1)!.x += ' ' + block.replace(/<i>\d+<\/i>|<[^>]+>/g, ' '); continue; }
    if ((m = first.match(/^(##+) (.+)$/))) {
      const id = slug(m[2]!), h = m[1]!.length;
      out.push(`<h${h} id="${id}">${inline(m[2]!)}</h${h}>`);
      if (h === 2) page.heads.push({ id, text: plain(m[2]!) });
      page.found.push({ t: plain(m[2]!), id, x: '' });
      continue;
    }
    if ((m = first.match(/^!\[([\w-]+)\|(.+)\]$/))) {
      out.push(`<figure><button class="shot" type="button" data-big="${m[1]}"><img src="img/${m[1]}.webp" alt="${escape(m[2]!)}" loading="lazy"></button><figcaption>${inline(m[2]!)}</figcaption></figure>`);
    } else if (first.startsWith('> ')) note('tip', 'Совет.');
    else if (first.startsWith('! ')) note('warn', 'Важно.');
    else if (first.startsWith('- ')) out.push('<ul>' + lines.map(l => `<li>${inline(l.slice(2))}</li>`).join('') + '</ul>');
    else if (/^\d+\. /.test(first)) out.push('<ol>' + lines.map(l => `<li>${inline(l.replace(/^\d+\. /, ''))}</li>`).join('') + '</ol>');
    else if (first.startsWith('|')) {
      const rows = lines.map(l => l.slice(1, -1).split('|').map(c => inline(c.trim())));
      out.push('<div class="scroll"><table><thead><tr>' + rows[0]!.map(c => `<th>${c}</th>`).join('') + '</tr></thead><tbody>'
        + rows.slice(1).map(r => '<tr>' + r.map((c, i) => i ? `<td>${c}</td>` : `<th>${c}</th>`).join('') + '</tr>').join('') + '</tbody></table></div>');
    } else out.push(`<p>${inline(lines.join(' '))}</p>`);
    page.found.at(-1)!.x += ' ' + plain(block.replace(/^!\[[\w-]+\|/, '').replace(/\]$/, '')).replace(/\||^[-!>] |^\d+\. /gm, ' ');
  }
  page.body = out.join('\n');
  return page;
}

const pages = readdirSync(src).filter(f => f.endsWith('.md')).sort().map(read), groups = [...new Set(pages.map(p => p.group))].filter(g => g !== '-');
const menu = (now: string) => groups.map(g => `<h2>${g}</h2><ul>` + pages.filter(p => p.group === g).map(p => `<li><a href="${p.id}.html"${p.id === now ? ' aria-current="page"' : ''}>${p.title}</a></li>`).join('') + '</ul>').join('');
const shell = (p: Page, body: string) => `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${p.id === 'index' ? 'Стол ГМа: руководство мастера' : p.title + ' · Стол ГМа'}</title>
<meta name="description" content="${escape(plain(p.lead))}"><meta name="theme-color" content="#0a1017">
<link rel="stylesheet" href="style.css">
</head>
<body>
<a class="skip" href="#text">К тексту</a>
<header class="bar"><a class="brand" href="index.html">Стол ГМа</a>
<button class="find" type="button" data-find><span>Найти в руководстве</span><kbd>/</kbd></button>
<a class="get" href="https://github.com/garizs/dnd-vtt/releases/latest">Скачать</a>
<button class="burger" type="button" data-menu aria-expanded="false">Меню</button></header>
<div class="page"><nav class="side" aria-label="Руководство">${menu(p.id)}</nav>
<main id="text">${body}</main></div>
<dialog id="ask" aria-label="Поиск"><form method="dialog"><input type="search" placeholder="Например: туман, спасбросок, отменить" aria-label="Что найти" autocomplete="off"><button class="close" aria-label="Закрыть">×</button></form><ul></ul><p class="none" hidden>Ничего не нашлось. Попробуйте одно слово: туман, дверь, ход, отдых.</p></dialog>
<dialog id="big" aria-label="Кадр крупно"><form method="dialog"><button class="close" aria-label="Закрыть">×</button></form><img alt=""></dialog>
<script src="search.js" defer></script><script src="app.js" defer></script>
</body>
</html>
`;

for (const f of readdirSync(here)) if (f.endsWith('.html')) rmSync(join(here, f));
pages.forEach((p, i) => {
  if (p.id === 'index') {
    const all = groups.map(g => `<section><h2>${g}</h2><ul class="cards">` + pages.filter(o => o.group === g).map(o => `<li><a href="${o.id}.html"><b>${o.title}</b><span>${inline(o.lead)}</span></a></li>`).join('') + '</ul></section>').join('');
    writeFileSync(join(here, 'index.html'), shell(p, p.body.replace('<!-- разделы -->', all)));
    return;
  }
  const near = (o: Page | undefined, word: string) => o && o.group !== '-' ? `<a href="${o.id}.html"><span>${word}</span>${o.title}</a>` : '<span></span>';
  const toc = p.heads.length > 2 ? `<nav class="toc" aria-label="На этой странице"><b>На странице</b><ul>${p.heads.map(h => `<li><a href="#${h.id}">${escape(h.text)}</a></li>`).join('')}</ul></nav>` : '';
  writeFileSync(join(here, p.id + '.html'), shell(p, `<div class="cols"><article><p class="crumb">${p.group}</p><h1>${p.title}</h1><p class="lead">${inline(p.lead)}</p>\n${p.body}\n<nav class="near" aria-label="Соседние страницы">${near(pages[i - 1], 'Раньше')}${near(pages[i + 1], 'Дальше')}</nav></article>${toc}</div>`));
});
writeFileSync(join(here, 'search.js'), 'window.WIKI=' + JSON.stringify(pages.filter(p => p.group !== '-').flatMap(p => p.found.map(f => ({ p: p.id, n: p.title, ...f, x: f.x.trim().replace(/\s+/g, ' ') })))) + ';\n');

// Битые ссылки и кадры не пускаем
const bad: string[] = [], ids = new Map(pages.map(p => [p.id, new Set(p.found.map(f => f.id))])), shots = new Set(readdirSync(join(here, 'img')));
for (const p of pages) {
  for (const [, to] of p.body.matchAll(/href="([^"]+)"/g)) { if (/^https?:/.test(to!)) continue; const [f, hash] = to!.split('#'), id = f ? f.replace('.html', '') : p.id; if (!ids.has(id) || hash && !ids.get(id)!.has(decodeURI(hash))) bad.push(`${p.id}: ${to}`); }
  for (const [, img] of p.body.matchAll(/src="img\/([^"]+)"/g)) if (!shots.has(img!)) bad.push(`${p.id}: нет кадра ${img}`);
}
if (bad.length) { console.error('Битое:\n' + bad.join('\n')); process.exit(1); }
console.log(`Страниц ${pages.length}, разделов ${pages.reduce((n, p) => n + p.found.length, 0)}, слов ${pages.reduce((n, p) => n + p.found.reduce((k, f) => k + f.x.split(/\s+/).length, 0), 0)}`);
