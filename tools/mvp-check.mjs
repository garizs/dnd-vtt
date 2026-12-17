/** Проверка полноты реестра MVP. Смысл доказательств проверяет принимающий. */
import { createHash } from 'node:crypto'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export function requirements(source) {
  const rows = new Map()
  const sections = ['ORG', ...Array.from({ length: 10 }, (_, i) => 'B' + String(i + 1).padStart(2, '0')), 'RC']
  let section = ''
  const counts = new Map()
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '## Организация работы') section = 'ORG'
    if (line.startsWith('# ')) section = line === '# Промежуточные контрольные точки' ? 'RC' : ''
    const match = /^## (\d+)\. /.exec(line)
    if (match) section = 'B' + match[1].padStart(2, '0')
    if (!section || !line || line.startsWith('#') || line.endsWith(':')) continue
    const order = 1 + (counts.get(section) ?? 0)
    counts.set(section, order)
    const id = section + '-' + String(order).padStart(2, '0')
    rows.set(id, line.replace(/^(-|\d+\.) /, ''))
  }
  if ([...counts.keys()].join() !== sections.join()) throw Error('Проверьте разделы и порядок в docs/mvp-1.md')
  return { rows, counts, scope: createHash('sha256').update(source.replaceAll('\r', '').trim()).digest('hex') }
}

const nonempty = s => typeof s === 'string' && !!s.trim()
const version = s => typeof s === 'string' && /^[0-9a-f]{7,40}$/.test(s)
function exists(file, base) {
  if (!nonempty(file)) return false
  const info = statSync(isAbsolute(file) ? file : resolve(base, file), { throwIfNoEntry: false })
  return !!info?.isFile() && info.size > 0
}

export function check(doc, data, base) {
  const errors = []
  if (data.scope !== doc.scope) errors.push('Изменилась редакция цели. Сверьте исходный объём и перенесите доказательства явно.')
  if (!version(data.vtt) || !version(data.sheet)) errors.push('Не указаны хеши обоих проектов')
  if (!Array.isArray(data.checks)) throw Error('Нужен массив checks')
  const covered = new Set()
  for (const [i, item] of data.checks.entries()) {
    const ref = 'checks[' + i + ']'
    if (!Array.isArray(item.ids) || !item.ids.length) {
      errors.push(ref + ' — отсутствуют номера требований')
      continue
    }
    const problems = []
    if (item.status !== 'passed') problems.push('результат не подтверждён')
    if (![item.scenario, item.expected, item.observed, item.location].every(nonempty)) problems.push('нужны сценарий, ожидание, наблюдение и место в доказательстве')
    if (!exists(item.file, base)) problems.push('нет файла с результатом')
    if (!version(item.vtt) || !version(item.sheet)) problems.push('нет проверенной пары')
    if ((item.vtt !== data.vtt || item.sheet !== data.sheet) && !nonempty(item.reuse)) problems.push('нет обоснования для другой пары')
    if (problems.length) errors.push(ref + ' — ' + problems.join(', '))
    for (const id of item.ids) {
      if (!doc.rows.has(id)) errors.push(ref + ' — неизвестный пункт ' + id)
      else if (covered.has(id)) errors.push(ref + ' — повтор пункта ' + id)
      else if (!problems.length) covered.add(id)
    }
  }
  const missing = [...doc.rows.keys()].filter(id => !covered.has(id))
  return { errors, missing }
}

function main([command, file]) {
  const source = readFileSync(new URL('../docs/mvp-1.md', import.meta.url), 'utf8')
  const doc = requirements(source)
  console.log([...doc.counts].map(([name, count]) => name + ' ' + count).join(' · '), 'Всего', doc.rows.size)
  if (command === 'list') {
    for (const [id, text] of doc.rows) console.log(id, text)
    return
  }
  if (command === 'init' && file) {
    writeFileSync(file, JSON.stringify({ scope: doc.scope, vtt: '', sheet: '', checks: [] }, null, 2) + '\n', { flag: 'wx' })
    return
  }
  if (command !== 'check' || !file) throw Error('node tools/mvp-check.mjs list | init ФАЙЛ | check ФАЙЛ')
  const data = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  const { errors, missing } = check(doc, data, dirname(resolve(file)))
  for (const error of errors) console.error(error)
  if (missing.length) console.error('Без подтверждения (' + missing.length + ')', missing.join(' '))
  if (errors.length || missing.length) process.exitCode = 1
  else console.log('Все ссылки учтены. Содержание файлов и соответствие требованиям нужно сверить отдельно.')
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
