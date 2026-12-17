"""Write the shipped bestiary fields alongside their exact SRD 5.1 pages."""

import argparse
import csv
from pathlib import Path

import generate
import translate


def pdf_lines(doc):
    cards = {}
    variants = {}
    for target, spans in generate.sections(doc):
        rows = list(generate.paragraphs_with_pages(spans))
        if target:
            variants[target] = rows
        else:
            ident = generate.identity(spans[0].text, spans[1].text)['id']
            cards[ident] = rows
    for ident, rows in variants.items():
        cards[ident].extend([('', ()), *rows])
    return cards


def field_rows(doc):
    sources = pdf_lines(doc)
    audit = []
    russian = {group: translate.translations(group) for group in translate.SEGMENTS}
    cards, errors = translate.catalogue(russian, audit)
    if errors:
        raise ValueError('\n'.join(errors))
    committed = (translate.SERVER / 'localized.ts').read_text(encoding='utf8')
    if translate.render(cards) != committed:
        raise ValueError('The Russian module differs from its translation sources')
    if generate.render(doc, generate.catalogue(doc)) != (translate.SERVER / 'monsters.ts').read_text(encoding='utf8'):
        raise ValueError('The English module differs from the pinned PDF')
    attacks = {ident: card['attacks'] for ident, card in cards}
    attack_counts = dict.fromkeys(attacks, 0)
    variant = set()
    for ident, _, line, segment, source, ru, conditions_en, conditions_ru in sorted(
        audit, key=lambda row: (row[0], row[2])
    ):
        extracted, pages = sources[ident][line - 1]
        if extracted != source:
            raise ValueError(f'{ident} line {line} differs from PDF extraction')
        page = ','.join(map(str, pages))
        kind = 'separator' if not source else 'prose' if segment else 'dictionary'
        yield (ident, f'text.{line}', kind, page, segment, source, ru, conditions_en, conditions_ru)
        if source.startswith('Variant:'):
            variant.add(ident)
        if attack := translate.ATTACK.match(source):
            if ident not in variant:
                index = attack_counts[ident]
                label = attacks[ident][index]
                if not ru.startswith(label + '. '):
                    raise ValueError(f'{ident} attack {index} label differs from the printed card')
                yield (ident, f'attacks.{index}.name', 'dictionary', page, '', attack[1], label, '', '')
                attack_counts[ident] += 1
    if any(attack_counts[ident] != len(labels) for ident, labels in attacks.items()):
        raise ValueError('Incomplete coverage of attack labels')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    with generate.pymupdf.open(stream=generate.source(False), filetype='pdf') as doc:
        rows = list(field_rows(doc))
    with args.output.open('w', encoding='utf-8-sig', newline='') as out:
        writer = csv.writer(out, delimiter='\t')
        writer.writerow(('id', 'field', 'kind', 'pages', 'segment', 'English', 'Russian', 'conditions (EN)', 'conditions (RU)'))
        writer.writerows(rows)
    print(f'{len({row[0] for row in rows})} cards, {len(rows)} rows including {sum(row[2] == "separator" for row in rows)} separators')


if __name__ == '__main__':
    main()
