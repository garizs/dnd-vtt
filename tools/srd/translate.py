"""Recreate Russian SRD 5.1 entries from the pinned English stat blocks."""
import argparse
import collections
import csv
import hashlib
import json
import pathlib
import re

from translation_terms import (ALIGNMENTS, ATTACK_NAMES, ATTACK_NAME_OVERRIDES, ATTACK_NOTES, ATTACK_REACH, COMMON_FIELDS,
                               DAMAGE, FIELD_NAMES, LANGUAGES, PROTECTIONS, SIZES, SPELL_NOTES,
                               TAGS, TYPE_GENDER)

HERE = pathlib.Path(__file__).resolve().parent
SERVER = HERE.parents[1] / 'packages/server/src/srd'
WORK = HERE.parents[2] / 'work/srd'
MONSTERS = [json.loads(line.strip().rstrip(',')) for line in
            (SERVER / 'monsters.ts').read_text(encoding='utf8').splitlines()
            if line.strip().startswith('{"id":')]

# Keep segment numbering stable. If upstream changes, compare the old and new
# English segment lists before reusing numbered translations.
SEGMENT_HASHES = {
    'early': '6ab4fc8c5aa96beea94f2dd2f37acf46b122ccda690944e189dc0f2a0542921e',
    'late': 'dbde9c37a386982412e87183b267c61b6a1c453e4e24c23c0aa0676fbf3a0c63',
    'other': '08071ff0b713450f3fb41a98ee163e653857e41ba51d7694380bfbd9c37b11dd',
}
ATTACK = re.compile(r'^(.+?)\. ((?:Melee|Ranged|Melee or Ranged) (?:Weapon|Spell)) Attack: (.+?) Hit: ')
HIT = re.compile(r'^\d+(?: \([\dd+ –-]+\))? (?:\w+)(?: or \w+)? damage(?: plus \d+(?: \([\dd+ –-]+\))? \w+(?: or \w+)? damage)?')
SPELLS = re.compile(r'^(?:\d/day|At will|Cantrips|[1-9](?:st|nd|rd|th) level|Constant:)')
HEADINGS = {'Actions': 'Действия', 'Reactions': 'Реакции', 'Legendary Actions': 'Легендарные действия'}
SEGMENTS = collections.defaultdict(dict)


def split(line):
    attack = ATTACK.match(line)
    if attack:
        line = line[attack.end():]
        hit = HIT.match(line)
        if hit:
            line = line[hit.end():]
    return line


def group(m):
    p = m['page']
    return 'late' if 325 <= p <= 357 else 'early' if p < 280 or 304 <= p <= 324 else 'other'


def pieces(m):
    lines = m['text'].splitlines()
    i = next(i for i, line in enumerate(lines) if line.startswith('Challenge '))
    return lines[:i + 1], lines[i + 1:]


for m in MONSTERS:
    bucket = SEGMENTS[group(m)]
    for line in pieces(m)[1]:
        if line in HEADINGS or SPELLS.match(line):
            continue
        text = split(line)
        if text not in ('', '.'):
            bucket.setdefault(text, (len(bucket) + 1, m['id']))


def source_segments(bucket):
    return ''.join(f'{n} [{tag}] {text}\n' for text, (n, tag) in bucket.items())


def translations(group_name):
    path = HERE / f'{group_name}.ru.txt'
    result = {}
    for number, line in enumerate(path.read_text(encoding='utf-8-sig').splitlines(), 1):
        if not line.strip():
            continue
        match = re.fullmatch(r'([1-9]\d*) (\S.*)', line.rstrip())
        if not match or int(match[1]) in result:
            raise ValueError(f'{path.name}:{number}: invalid or duplicate numbered translation')
        result[int(match[1])] = match[2]
    return result


def ts_terms(name):
    source = (SERVER / 'russian.ts').read_text(encoding='utf8')
    body = source.split(f'const {name}: Record<string, string> = {{\n', 1)[1].split('\n};', 1)[0]
    return {key.replace("\\'", "'"): value.replace("\\'", "'") for key, value in
            re.findall(r"^  '((?:\\'|[^'])+)': '((?:\\'|[^'])+)',$", body, re.M)}


def substitute(text, words):
    pattern = r'(?<![A-Za-z])(?:' + '|'.join(map(re.escape, sorted(words, key=len, reverse=True))) + r')(?![A-Za-z])'
    return re.sub(pattern, lambda match: words[match[0]], text)


def identity(text, m, monster_types):
    match = re.fullmatch(r'\w+ ([A-Za-z ]+?)(?: \(([^()]+)\))?, (.+)', text)
    type_en, tags, alignment = match.groups()
    expected_type = 'swarm of tiny beasts' if m['type'] == 'swarm' else m['type']
    if type_en.lower() != expected_type:
        raise ValueError(f'{m["id"]}: unexpected printed type {type_en}')
    size = SIZES[m['size']][TYPE_GENDER.get(m['type'], 0)]
    type_name = monster_types[m['type']].lower()
    if tags:
        type_name += ' (' + ', '.join(TAGS[key] for key in tags.split(', ')) + ')'
    return f'{size.capitalize()} {type_name}, {ALIGNMENTS[alignment]}'


def header(line):
    name = next(key for key in FIELD_NAMES if line.startswith(key + ' '))
    value = line[len(name) + 1:]
    separator = ' '
    if name == 'Languages':
        value = substitute(value, LANGUAGES)
        value = value.replace(', и ', ' и ').replace(' но не говорит', ', но не говорит')
    elif name.startswith(('Damage', 'Condition')):
        separator = ' — '
        value = '; '.join(PROTECTIONS[clause] if clause in PROTECTIONS else
                          ', '.join(PROTECTIONS[item] for item in clause.split(', '))
                          for clause in value.split('; '))
    else:
        value = substitute(value, COMMON_FIELDS)
    return FIELD_NAMES[name] + separator + value


ATTACK_TYPES = {
    'Melee Weapon': 'Рукопашная атака оружием',
    'Ranged Weapon': 'Дальнобойная атака оружием',
    'Melee or Ranged Weapon': 'Рукопашная или дальнобойная атака оружием',
    'Melee Spell': 'Рукопашная атака заклинанием',
    'Ranged Spell': 'Дальнобойная атака заклинанием',
}


def attack_name(ident, title):
    label, _, note = title.removesuffix(')').partition(' (')
    translated = ATTACK_NAME_OVERRIDES.get(ident, {}).get(label, ATTACK_NAMES[label])
    return translated + (f' ({ATTACK_NOTES[note]})' if note else '')


def attack_line(name, attack, line, tail):
    _, attack_type, reach = attack.groups()
    reach = reach.rstrip('.').replace('ft. one', 'ft., one')
    start = f'{name}. {ATTACK_TYPES[attack_type]}: {substitute(reach, ATTACK_REACH)}. Попадание:'
    hit = HIT.match(line[attack.end():])
    if not hit:
        return start + ' ' + tail
    damages = re.sub(r'([a-z]+(?: or [a-z]+)?) damage', lambda match: DAMAGE[match[1]], hit[0])
    line = start + ' ' + damages.replace(' plus ', ' плюс ')
    if not tail:
        return line + '.'
    return line + (tail if tail[0] in '.,;:' else ' ' + tail)


def spell_line(line, spell_names):
    usage, _, spells = line.partition(': ')
    if usage == 'At will':
        label = 'Неограниченно'
    elif usage == 'Cantrips (at will)':
        label = 'Заговоры (неограниченно)'
    elif usage == 'Constant':
        label = 'Постоянно'
    elif match := re.fullmatch(r'(\d)/day( each)?', usage):
        count = 'раза' if match[1] in ('2', '3', '4') else 'раз'
        label = f'{match[1]} {count} в день' + (' каждое' if match[2] else '')
    else:
        match = re.fullmatch(r'(\d)(?:st|nd|rd|th) level \((\d) slots?\)', usage)
        count = {'1': 'ячейка', '2': 'ячейки', '3': 'ячейки', '4': 'ячейки'}[match[2]]
        label = f'{match[1]}-й уровень ({match[2]} {count})'
    spells, note, _ = spells.replace(',* ', '*, ').partition(' The archmage casts these spells on itself before combat.')
    items = []
    for item in spells.split(', '):
        name, _, qualifier = item.removesuffix(')').partition(' (')
        ru = '«' + spell_names[name.removesuffix('*').lower()] + '»'
        if name.endswith('*'):
            ru += '*'
        items.append(ru + (f' ({SPELL_NOTES[qualifier]})' if qualifier else ''))
    return f'{label}: {", ".join(items)}' + ('. * Архимаг накладывает эти заклинания на себя перед боем.' if note else '')


DICE = re.compile(r'(?<![\w])(?P<count>\d[\d,]*)?d(?=\d+\b)')
NUMBER = re.compile(r'(?<!\w)(?:\d[\d,]*)?[dк]\d+(?: *[+\-−–] *\d+)?|[+\-−]?\d+(?:\s?[/–]\s?\d+|,\d{3})*%?')
LATIN = re.compile(r'[A-Za-z]+')
MEASURES = (
    ('distance (feet)', r'feet|ft|foot', r'фт|фут\w*'),
    ('distance (inches)', r'inch\w*', r'дюйм\w*'),
    ('distance (miles)', r'miles?', r'мил\w*'),
    ('time (seconds)', r'seconds?', r'секунд\w*'),
    ('time (minutes)', r'minutes?', r'минут\w*'),
    ('time (hours)', r'hours?', r'час(?:а|ов)?'),
    ('time (days)', r'days?', r'день|дня|дней|сут\w*'),
    ('time (years)', r'years?', r'год\w*|лет'),
    ('time (rounds)', r'rounds?', r'раунд\w*'),
    ('level', r'levels?', r'уров\w*'),
)
CONDITION_EN = re.compile(r"\b(?:if|unless|only|instead|without|until|while|otherwise|at least|"
                          r"no more|no longer|succeed|fail(?:ed|ure|s)?|success(?:ful)?|"
                          r"not|can\x27t|cannot|isn\x27t|doesn\x27t)\b", re.I)
CONDITION_RU = re.compile(r'\b(?:если|иначе|только|лишь|вместо|без|пока|до|кроме|'
                          r'при|когда|находясь|вне|будучи|меньше|больше|ниже|не|'
                          r'преуспе\w*|успе(?:х|ш)\w*|провал\w*)\b', re.I)
RULE_TERMS = (
    ('advantage', r'(?<!Martial )\badvantage\b', r'преимуществ'),
    ('disadvantage', r'\bdisadvantage\b', r'помех'),
    ('bonus action', r'\bbonus actions?\b', r'бонусн\w+ действи'),
    ('reaction', r'\breactions?\b', r'реакци'),
    ('saving throw', r'\bsaving throws?\b', r'спасброс'),
    ('half damage', r'\bhalf (?:as much|the damage|damage)', r'половин|вдвое'),
    ('spell concentration', r'\bconcentrat\w*\b', r'концентрац'),
    ('material components', r'\bmaterial components\b', r'материальн\w+ компонент'),
    ('difficulty class', r'\bDC\b', r'\bСл\b'),
    ('immune', r'\bimmun(?:ity|e)\b', r'иммун|устойчив|неуязв|невосприимч|не действует'),
    ('grappled', r'\bgrappl\w*\b', r'схва|захват|захвачен|удерж'),
    ('restrained', r'\brestrained\b', r'опута|скован|обездвиж|сдерж|удерж|связан'),
    ('paralyzed', r'\bparaly[zs]\w*\b', r'парали'),
    ('stunned', r'\bstunned\b', r'ошелом'),
    ('poisoned', r'\bpoisoned\b', r'отрав|яд'),
    ('charmed', r'\bcharm(?:ed|s)?\b', r'очаров'),
    ('frightened', r'\bfrightened\b', r'испуг|страх|устраш|напуган'),
    ('incapacitated', r'\bincapacitated\b', r'дееспособ'),
    ('blinded', r'\bblinded\b', r'ослеп|слеп'),
    ('deafened', r'\bdeafened\b', r'оглох|глух|лишает\w* слух'),
    ('prone', r'\bprone\b', r'л[её]ж|с ног|падает ничком'),
    ('invisible', r'\binvisible\b', r'невидим'),
    ('exhaustion', r'\bexhaustion\b', r'истощ'),
    ('petrified', r'\bpetrified\b', r'камен'),
    ('unconscious', r'\bunconscious\b', r'без сознани|теря\w* сознани|потер\w* сознани|бессозн'),
    ('lower bound', r'\bat least\b', r'хотя бы|не менее|или более|и более|как минимум|по крайней мере|не реже'),
    ('upper bound', r'\bup to (?=\d|its speed\b)', r'\bдо\b|не больш|не более|не дольше|в пределах'),
    ('exception', r'\bexcept(?:ions?)?\b', r'за исключен|кроме|исключен|помимо|если не|только'),
    ('exception condition', r'\bunless\b', r'если|пока|кроме|когда|только в случае|без \w+ согласия'),
    ('exclusive condition', r'\bonly\b', r'\bтолько\b|\bлишь\b|единствен|огранич|одновременно|нельзя|не действ'),
    ('long rest', r'\blong rest\b', r'продолжительн\w+ отдых'),
    ('short rest', r'\bshort (?:or long )?rest\b', r'коротк\w+.{0,35}\bотдых'),
    ('negative permission', r"\b(?:can't|cannot)\b",
     r'\bне\b|невозмож|лиш[её]н|лишае|запрещ|нельзя|без возможности|доступен только'),
)


def numbers(line):
    line = re.sub(r'(?<=\d)[\u202f\u00a0](?=\d{3}\b)', '', line)
    line = re.sub(r'(?<=\d) (?=\d{3}\b)', ',', line)
    line = re.sub(r'(?<=\d)-(?=\d)', '–', line)
    return [re.sub(r'[ ,]', '', match).replace('к', 'd').replace('−', '-').replace('–', '-')
            for match in NUMBER.findall(line.lower())]


def measure(line, units):
    line = re.sub(r'(?<=\d)(?:st|nd|rd|th|-(?:й|го|е))\b', '', line)
    values = re.findall(r'(\d+(?:[/–dк]\d+)*)[\s-]*(?:' + units + r')\b', line, re.I)
    return [value.lower().replace('к', 'd') for value in values]


def frequencies(line):
    return re.findall(r'(\d+)(?:/(?:day|день)| раз(?:а)? в день)\b', line, re.I)


def russian_dice(line):
    return DICE.sub(lambda match: (match['count'] or '') + 'к', line)


def check_pair(source, translated, check_rules=False):
    issues = []
    if numbers(source) != numbers(translated):
        issues.append(f'numeric tokens {numbers(source)} ≠ {numbers(translated)}')
    for label, en, ru in MEASURES:
        if measure(source, en) != measure(translated, ru):
            issues.append(f'{label}: {measure(source, en)} ≠ {measure(translated, ru)}')
    if frequencies(source) != frequencies(translated):
        issues.append(f'uses per day: {frequencies(source)} ≠ {frequencies(translated)}')
    if check_rules:
        for label, en, ru in RULE_TERMS:
            if re.search(en, source, re.I) and not re.search(ru, translated, re.I):
                issues.append(f'missing term: {label}')
    if LATIN.search(translated):
        issues.append('Latin text in Russian card')
    if bool(source.strip()) != bool(translated.strip()):
        issues.append('blank paragraph mismatch')
    return issues


def source_record(m, line_number, source, ru, segment):
    return (m['id'], m['page'], line_number, segment, source, ru,
            ', '.join(CONDITION_EN.findall(source)), ', '.join(CONDITION_RU.findall(ru)))


def catalogue(translation, audit):
    names, types = ts_terms('monsterNames'), ts_terms('monsterTypes')
    spell_names = json.loads((HERE / 'spell-names.json').read_text(encoding='utf8'))
    cards = []
    errors = []
    for m in MONSTERS:
        heading, body = pieces(m)
        group_name = group(m)
        source_bucket, ru_bucket = SEGMENTS[group_name], translation[group_name]
        lines = [names[m['name']], identity(heading[1], m, types)]
        lines.extend(russian_dice(header(line)) for line in heading[2:])
        attack_names = []
        variant = False
        for line_number, line in enumerate(body, len(heading) + 1):
            variant |= line.startswith('Variant:')
            segment = ''
            if line in HEADINGS:
                translated = HEADINGS[line]
            elif SPELLS.match(line):
                translated = spell_line(line, spell_names)
            elif not line:
                translated = ''
            else:
                fragment = split(line)
                if fragment in ('', '.'):
                    tail = ''
                else:
                    index, _ = source_bucket[fragment]
                    segment = f'{group_name}:{index}'
                    tail = ru_bucket[index]
                attack = ATTACK.match(line)
                if attack:
                    name = attack_name(m['id'], attack[1])
                    translated = attack_line(name, attack, line, tail)
                    if not variant:
                        attack_names.append(name)
                else:
                    translated = tail
            translated = russian_dice(translated)
            lines.append(translated)
            audit.append(source_record(m, line_number, line, translated, segment))
        for index, (source, ru) in enumerate(zip(heading, lines), 1):
            audit.append(source_record(m, index, source, ru, ''))
        for index, (source, ru) in enumerate(zip(heading + body, lines, strict=True), 1):
            check_rules = index > len(heading) and source not in HEADINGS and not SPELLS.match(source)
            if found := check_pair(source, ru, check_rules):
                errors.append(f'{m["id"]} (p. {m["page"]}, line {index}): {", ".join(found)}')
        if len(attack_names) != len(m['attacks']):
            raise ValueError(f'{m["id"]}: expected {len(m["attacks"])} attack names, got {len(attack_names)}')
        cards.append((m['id'], {'text': '\n'.join(lines), 'attacks': attack_names}))
    return cards, errors


NOTICE = """// Generated by tools/srd/translate.py. Do not edit by hand.
// This work includes material taken from the System Reference Document 5.1 (“SRD 5.1”) by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document.
// The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.
// Russian translation adapted from © 2026 Petr Radilov (OmnisGM), https://rules.omnisgm.com, CC BY 4.0.
// Changes: selected monster blocks, normalized structure and terminology and corrected the translation against the SRD 5.1.
"""


def render(cards):
    lines = [NOTICE, 'export const russianCards: Record<string, { text: string; attacks: string[] }> = {']
    for key, entry in cards:
        lines.append('  ' + json.dumps(key) + ': ' + json.dumps(entry, ensure_ascii=False, separators=(',', ':')) + ',')
    return '\n'.join(lines + ['};', ''])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--segments', action='store_true', help='export numbered English paragraphs for reference')
    mode.add_argument('--check', action='store_true', help='check the committed Russian module without changing it')
    parser.add_argument('--audit', type=pathlib.Path, help='write a side-by-side TSV for human review')
    args = parser.parse_args()
    if args.segments:
        WORK.mkdir(exist_ok=True, parents=True)
        for name, bucket in SEGMENTS.items():
            (WORK / f'{name}.en.txt').write_text(source_segments(bucket), encoding='utf8', newline='\n')
            print(f'{name}: {len(bucket)} source segments')
        return
    translation = {}
    for name, bucket in SEGMENTS.items():
        if hashlib.sha256(source_segments(bucket).encode()).hexdigest() != SEGMENT_HASHES[name]:
            raise SystemExit(f'{name}: the English segment numbering changed')
        result = translations(name)
        expected = set(range(1, len(bucket) + 1))
        if expected != result.keys():
            raise SystemExit(f'{name}: missing numbers {sorted(expected - result.keys())}, '
                             f'unexpected numbers {sorted(result.keys() - expected)}')
        translation[name] = result
    audit = []
    cards, errors = catalogue(translation, audit)
    if args.audit:
        with args.audit.open('w', encoding='utf-8-sig', newline='') as out:
            writer = csv.writer(out, delimiter='\t')
            writer.writerow(('id', 'page', 'line', 'segment', 'English', 'Russian', 'conditions (EN)', 'conditions (RU)'))
            writer.writerows(sorted(audit, key=lambda row: (row[0], row[2])))
    if errors:
        raise SystemExit('\n'.join(errors))
    path = SERVER / 'localized.ts'
    module = render(cards)
    if args.check:
        if path.read_text(encoding='utf8') != module:
            raise SystemExit(f'{path}: regenerate with tools/srd/translate.py')
    else:
        path.write_text(module, encoding='utf8', newline='\n')
    print(f'Checked {len(cards)} Russian cards, {len(audit)} aligned lines and {sum(map(len, translation.values()))} unique segments.')


if __name__ == '__main__':
    main()
