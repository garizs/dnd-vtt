"""Build the offline 2014 bestiary at authoring time. See README.md."""

import argparse
import hashlib
import json
from pathlib import Path
import re
from typing import NamedTuple
import urllib.request

import pymupdf

URL = "https://media.dndbeyond.com/compendium-images/srd/5.1/SRD_CC_v5.1.pdf"
SHA256 = "2504d2a0abb0a4d491a939be4f17910a2dde0312570ab8d208080225ccf0a1f0"
WORK = Path(__file__).resolve().parents[3] / "work" / "srd"
PDF = WORK / "SRD_CC_v5.1.pdf"

# SRD 5.1 p. 95 (PHB 2014 p. 195), ordinary reach only if no melee entry.
DEFAULT_REACH = 5
# The two sidebars are not additional stat blocks. On p. 391 the insect
# variants are printed AFTER Swarm of Ravens, not immediately after Insects.
VARIANTS = {
    (378, "Variant: Diseased Giant Rats"): "giant-rat",
    (391, "Variant: Insect Swarms"): "swarm-of-insects",
}


def verified(data: bytes) -> bytes:
    if hashlib.sha256(data).hexdigest() != SHA256:
        raise ValueError("Unexpected SRD PDF hash. Check the source and page layout.")
    return data


def source(fetch: bool) -> bytes:
    if fetch and not PDF.exists():
        with urllib.request.urlopen(URL, timeout=30) as response:
            data = verified(response.read())
        WORK.mkdir(exist_ok=True, parents=True)
        PDF.write_bytes(data)
    return verified(PDF.read_bytes())


class Span(NamedTuple):
    page: int
    font: str
    size: float
    text: str


def read_spans(doc):
    # PyMuPDF returns the file's reading order, including column changes.
    # Sorting by screen coordinates would interleave both columns. Skip the
    # running footer and the non-bestiary PH appendices (SRD pp. 358–365).
    for page in [*range(261, 358), *range(366, 404)]:
        for block in doc[page - 1].get_text("dict")["blocks"]:
            for line in block.get("lines", []):
                for span in line["spans"]:
                    text = " ".join(span["text"].split())
                    if not text or span["bbox"][1] >= 735:
                        continue
                    # Some hyphens are encoded as three or four code points.
                    text = re.sub(r"-\xad\u2010\u2011?", "-", text)
                    text = text.replace("’", "'").replace("−", "-")
                    yield Span(page, span["font"], round(span["size"], 1), text)


def sections(doc):
    groups = []
    current = None
    for span in read_spans(doc):
        if span.font == "Calibri-Bold" and span.size == 12:
            current = []
            groups.append((None, current))
        elif (span.page, span.text) in VARIANTS:
            current = []
            groups.append((VARIANTS[span.page, span.text], current))
        elif not span.font.startswith(("Calibri", "ScalaSansOffc")):
            # Cambria narrative or Gill Sans section heading/template.
            current = None
        if current is not None:
            current.append(span)
    return groups


def identity(title, category):
    ident = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")
    if title == "Elf, Drow":
        ident = "drow"
    elif title == "Gnome, Deep (Svirfneblin)":
        ident = "deep-gnome-svirfneblin"
    size, kind = category.lower().split()[:2]
    return dict(id=ident, name=title, type=kind.rstrip(","), size=size)


def join_words(words):
    text = " ".join(words)
    text = re.sub(r" +([.,;:)*])", r"\1", text)
    text = re.sub(r"(\d+)- foot", r"\1-foot", text)
    # In this PDF the font occasionally changes inside a word.
    return (text.replace("Point s ", "Points ").replace("Sense s ", "Senses ")
            .replace("H it:", "Hit:").replace("s uggestion", "suggestion"))


def paragraphs_with_pages(spans):
    words = []
    pages = []
    for i, (page, font, size, text) in enumerate(spans):
        if words and (
            i == 1 or size >= 10.8 or spans[i - 1].size >= 10.8
            or (font == "Calibri-BoldItalic" and not text.startswith(("(", ".")))
            or (font == "Calibri-Bold" and text not in {"DEX", "CON", "INT", "WIS", "CHA", "Resistances"})
            or re.match(r"^(At will:|\d/day|Cantrips|[1-9](st|nd|rd|th)[ -]level)", text)
        ):
            yield join_words(words), tuple(dict.fromkeys(pages))
            words = []
            pages = []
        words.append(text)
        pages.append(page)
    if words:
        yield join_words(words), tuple(dict.fromkeys(pages))


def paragraphs(spans):
    return (text for text, _ in paragraphs_with_pages(spans))


def attack(line):
    # Only actions with an explicit attack roll. Never infer a DC, damage
    # roll or additional target from another action in the same stat block.
    m = re.match(r"(.+?)\. (Melee or Ranged|Melee|Ranged) (?:Weapon|Spell) Attack: ([+-]\d+) to hit", line)
    if not m:
        raise ValueError(f"Unrecognised attack: {line[:60]}")
    name, mode, hit = m.groups()
    if "Hit:" not in line:
        raise ValueError(f"Missing hit text for {name}")
    result = dict(name=name, hit=int(hit), damage="")
    if mode.startswith("Melee"):
        result["reach"] = int(re.search(r"reach (\d+) ft\.", line)[1])
    # Take just the first guaranteed damage term. Additional damage types,
    # alternate grips, saving throws and other effects remain in the text.
    amount = re.search(r"Hit: (\d+)(?: \((\d+d\d+(?: [–+-] \d+)?)\))? [a-z]+ damage", line)
    if amount:
        result["damage"] = (amount[2] or amount[1]).replace(" ", "").replace("–", "-")
    elif re.search(r"Hit: \d", line):
        raise ValueError(f"Unrecognised damage for {name}")
    return result


def monster(spans):
    if spans[1].font != "Calibri-Italic":
        raise ValueError(f"Missing creature type on p. {spans[0].page}")
    entry = identity(spans[0].text, spans[1].text)
    lines = list(paragraphs(spans))
    text = "\n".join(lines)
    header = " ".join(lines).split("Challenge ", 1)[0]
    # Printed base values. Omit movement or sight granted only by a form.
    speed_line = re.search(r"Speed (.+?) STR ", header)[1].split(" (")[0]
    speeds = {"walk": int(re.match(r"(\d+) ft\.", speed_line)[1])}
    for mode, speed in re.findall(r", (climb|burrow|fly|swim) (\d+) ft\.", speed_line):
        speeds[mode] = int(speed)
    dark = re.search(r"darkvision (\d+) ft\.(?! \(rat form only\))", header)
    # SRD 5.1 pp. 76, 90. Initiative uses the listed Dexterity modifier.
    scores = re.findall(r"(\d+) \(([+-]\d+)\)", header.split("STR DEX CON INT WIS CHA ")[1])
    if len(scores) != 6 or any((int(value) - 10) // 2 != int(mod) for value, mod in scores):
        raise ValueError(f"Invalid ability table for {entry['name']}")
    attacks = [attack(line) for line in lines if "Attack:" in line]
    return dict(
        **entry, page=spans[0].page,
        ac=int(re.search(r"Armor Class (\d+)", header)[1]),
        hp=int(re.search(r"Hit Points (\d+)", header)[1]),
        speeds=speeds, initiative=int(scores[1][1]), darkvision=int(dark[1]) if dark else 0,
        reach=max((a["reach"] for a in attacks if "reach" in a), default=DEFAULT_REACH),
        cr=re.search(r"Challenge ([\d/]+) ", text)[1],
        stats=[int(value) for value, _ in scores], attacks=attacks, text=text,
    )


def catalogue(doc):
    records = {}
    variants = {}
    for target, spans in sections(doc):
        if target:
            variants[target] = "\n".join(paragraphs(spans))
        else:
            entry = monster(spans)
            if entry["id"] in records:
                raise ValueError(f"Duplicate id {entry['id']}")
            records[entry["id"]] = entry
    if len(records) != 317 or set(variants) != set(VARIANTS.values()):
        raise ValueError("Incomplete monster catalogue")
    if sum(len(r["attacks"]) for r in records.values()) != 514:
        raise ValueError("Unexpected attack count")
    for ident, text in variants.items():
        records[ident]["text"] += "\n\n" + text
    return list(records.values())


DECLARATIONS = """export type SrdMonster = {
  id: string;
  name: string;
  page: number;
  size: 'tiny' | 'small' | 'medium' | 'large' | 'huge' | 'gargantuan';
  type: string;
  ac: number;
  hp: number;
  speeds: { walk: number; fly?: number; climb?: number; swim?: number; burrow?: number };
  initiative: number;
  darkvision: number;
  reach: number;
  cr: string;
  stats: number[];
  attacks: { name: string; hit: number; damage: string; reach?: number }[];
  text: string;
};

export const monsters: SrdMonster[] = [
"""


def render(doc, records):
    # Include the official attribution verbatim from Legal Information.
    page = " ".join(doc[0].get_text().split())
    notice = re.search(r"This work includes material .*?legalcode\.", page)[0]
    header = (
        "// Generated by tools/srd/generate.py. Do not edit by hand.\n"
        f"// {notice}\n"
        "// Changes: selected monster blocks, normalized typography and extracted game values.\n"
        f"// {URL}\n\n"
    )
    rows = [json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in records]
    return header + DECLARATIONS + "".join("  " + row + ",\n" for row in rows) + "];\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--fetch", action="store_true", help="Fetch the official PDF if missing")
    parser.add_argument("--check", type=Path, metavar="FILE", help="Compare generated TypeScript without writing")
    args = parser.parse_args()
    with pymupdf.open(stream=source(args.fetch), filetype="pdf") as doc:
        records = catalogue(doc)
        ts = render(doc, records)
    if args.check:
        if ts != args.check.read_text(encoding="utf-8"):
            raise SystemExit("Generated bestiary differs from " + str(args.check))
    else:
        names = [{k: r[k] for k in ("id", "name", "type", "size")} for r in records]
        labels = json.dumps(names, ensure_ascii=False, indent=2) + "\n"
        (WORK / "names.json").write_text(labels, encoding="utf-8", newline="\n")
        (WORK / "monsters.ts").write_text(ts, encoding="utf-8", newline="\n")
    print(f"{len(records)} SRD monsters, {sum(len(r['attacks']) for r in records)} attack rolls")


if __name__ == "__main__":
    main()
