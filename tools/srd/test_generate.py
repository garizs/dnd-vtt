"""Authoring checks for the hash-pinned SRD 5.1 source, pp. 261–403."""

import re
import unittest

from generate import catalogue, pymupdf, render, source, verified
from translate import check_pair, russian_dice


class Bestiary(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with pymupdf.open(stream=source(False), filetype="pdf") as doc:
            rows = catalogue(doc)
            cls.entries = {m["id"]: m for m in rows}
            cls.module = render(doc, rows)

    def test_source_and_notice(self):
        with self.assertRaises(ValueError):
            verified(b"not the pinned SRD")
        # SRD p. 1. Attribution belongs in the UI and distribution as well.
        self.assertIn("https://creativecommons.org/licenses/by/4.0/legalcode.", self.module)
        self.assertIn("Changes:", self.module)
        self.assertNotIn("import ", self.module)

    def test_complete_blocks(self):
        self.assertEqual(len(self.entries), 317)
        rows = self.entries.values()
        self.assertEqual(sum(m["page"] <= 357 for m in rows), 201)
        self.assertEqual(sum(366 <= m["page"] <= 394 for m in rows), 95)
        self.assertEqual(sum(m["page"] >= 395 for m in rows), 21)
        self.assertEqual(sum("\nLegendary Actions\n" in m["text"] for m in rows), 30)
        self.assertEqual(sum("\nReactions\n" in m["text"] for m in rows), 12)
        for ident, row in self.entries.items():
            with self.subTest(id=ident):
                self.assertRegex(ident, r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
                text = row["text"]
                self.assertTrue(text.startswith(row["name"] + "\n"))
                self.assertRegex(text, r"[.!?)]$")
                self.assertNotRegex(text, r"System Reference Document|Appendix [A-Z]|[\xad\u2010\u2011]")
                for header in ("Armor Class ", "Hit Points ", "Speed ", "STR DEX CON INT WIS CHA ", "Challenge "):
                    self.assertEqual(text.count("\n" + header), 1)
                self.assertEqual(row["initiative"], (row["stats"][1] - 10) // 2)  # SRD pp. 76, 90
                self.assertRegex(row["cr"], r"^(\d+|1/[248])$")
                self.assertEqual(text.split("Variant:")[0].count("Attack:"), len(row["attacks"]))

    def test_placement_and_line_wraps(self):
        # SRD pp. 261, 307, 315, 320–321, 357–358, 402–403.
        m = self.entries
        self.assertNotIn("Angels", m["aboleth"]["text"])
        self.assertNotIn("Golems", m["goblin"]["text"])
        self.assertNotIn("Half-Dragon", m["sea-hag"]["text"])
        self.assertNotIn("Conditions", m["ogre-zombie"]["text"])
        self.assertIn("Whelm (Recharge", m["water-elemental"]["text"])
        self.assertEqual(m["spy"]["hp"], 27)
        self.assertEqual(m["veteran"]["page"], 403)

    def test_shields_alternate_values_and_senses(self):
        m = self.entries
        self.assertEqual(m["azer"]["ac"], 17)  # SRD p. 265
        self.assertEqual(m["basilisk"]["ac"], 15)  # SRD p. 265
        self.assertEqual(m["lizardfolk"]["ac"], 15)  # SRD p. 326
        self.assertEqual(m["archmage"]["ac"], 12)  # SRD p. 395, before mage armor
        self.assertEqual(m["cult-fanatic"]["hp"], 33)  # SRD p. 398
        self.assertEqual(m["goblin"]["darkvision"], 60)  # SRD p. 315
        self.assertEqual(m["wererat"]["darkvision"], 0)  # SRD p. 327, rat form only
        self.assertIn("rat form only", m["wererat"]["text"])
        self.assertEqual(m["hunter-shark"]["darkvision"], 0)  # SRD p. 382, blindsight
        self.assertIn("blindsight", m["hunter-shark"]["text"])

    def test_speeds_and_variants(self):
        m = self.entries
        self.assertEqual(m["adult-brass-dragon"]["speeds"]["burrow"], 30)  # SRD p. 291
        self.assertEqual(m["werebear"]["speeds"], {"walk": 30})  # SRD p. 326, humanoid form
        self.assertEqual(m["crocodile"]["speeds"]["swim"], 30)  # SRD p. 370
        self.assertEqual(m["giant-wasp"]["speeds"], {"walk": 10, "fly": 50})  # SRD p. 380
        self.assertEqual(m["hunter-shark"]["speeds"], {"walk": 0, "swim": 40})  # SRD p. 382
        self.assertIn("Variant: Diseased Giant Rats", m["giant-rat"]["text"])  # SRD p. 378
        self.assertIn("Variant: Insect Swarms", m["swarm-of-insects"]["text"])  # SRD p. 391
        self.assertNotIn("Variant:", m["swarm-of-ravens"]["text"])

    def test_attacks_and_ranges(self):
        m = self.entries
        attacks = [a for row in m.values() for a in row["attacks"]]
        self.assertEqual(len(attacks), 514)
        self.assertEqual(sum(a["damage"] == "" for a in attacks), 6)
        self.assertTrue(all(re.fullmatch(r"1|\d+d\d+(?:[+-]\d+)?", a["damage"]) for a in attacks if a["damage"]))
        self.assertEqual([a["hit"] for a in m["kraken"]["attacks"]], [17, 17])  # SRD p. 324
        self.assertEqual(m["gynosphinx"]["attacks"][0]["hit"], 8)  # SRD p. 348
        self.assertEqual(m["roper"]["reach"], 50)  # SRD p. 342
        self.assertEqual(m["swarm-of-bats"]["reach"], 0)  # SRD p. 389
        self.assertNotIn("reach", m["goblin"]["attacks"][1])  # SRD p. 315
        self.assertEqual(m["giant-spider"]["attacks"][1]["damage"], "")  # SRD p. 379, Web
        self.assertEqual(m["jackal"]["attacks"][0]["damage"], "1d4-1")  # SRD p. 382
        self.assertEqual(m["basilisk"]["attacks"][0]["damage"], "2d6+3")  # SRD p. 265
        self.assertIn("poison damage", m["basilisk"]["text"])
        self.assertEqual(m["frog"]["attacks"], [])  # SRD p. 372


class TranslationValidation(unittest.TestCase):
    def test_signed_formulas_units_and_bounds(self):
        # SRD p. 261. A number along with the translated unit and lower bound.
        source = 'The target is at least 1 mile away, takes 6 (1d12 - 1) acid damage, and is stunned for 1 minute.'
        ru = 'Цель находится не менее чем в 1 миле, получает 6 (1к12 - 1) урона кислотой и ошеломлена на 1 минуту.'
        self.assertEqual(check_pair(source, ru, check_rules=True), [])
        for old, new, expected in (
            ('- 1', '+ 1', 'numeric tokens'),
            ('1 миле', '1 футе', 'distance (miles)'),
            ('1 минуту', '1 час', 'time (minutes)'),
            ('не менее чем в', 'ровно в', 'lower bound'),
            ('ошеломлена', 'оглохла', 'stunned'),
        ):
            with self.subTest(new=new):
                self.assertTrue(any(expected in issue for issue in check_pair(source, ru.replace(old, new), True)))

    def test_russian_dice_in_rules_text(self):
        source = 'Roll a d6 and take 3 (1d6) damage.'
        ru = russian_dice('Бросьте d6 и получите 3 (1d6) урона.')
        self.assertEqual(ru, 'Бросьте к6 и получите 3 (1к6) урона.')
        self.assertEqual(check_pair(source, ru), [])
        self.assertTrue(check_pair(source, ru.replace('к6', '6', 1)))


if __name__ == "__main__":
    unittest.main()
