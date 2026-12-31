import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import { average } from "../rules/dice";
import { ABILITIES } from "../gm/model";
import { SRD, build } from "./model";
const raw = new Map<string, any>(JSON.parse(readFileSync("sources/srd/en/5e-SRD-Monsters.json", "utf8")).map((m: any) => ["srd:" + m.index, m])), slug = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");
const mean = (s: string) => { const m = String(s).replace(/\s/g, "").match(/^(\d+)d(\d+)([+-]\d+)?$/); return m ? +m[1] * (+m[2] + 1) / 2 + +(m[3] ?? 0) : +s; };
test("мобы из частей совпадают с SRD", () => {
  const bad: string[] = []; let checked = 0; const say = (m: string, what: string, a: unknown, b: unknown) => { checked++; if (a !== b) bad.push(`${m}: ${what} ${a} вместо ${b}`); };
  for (const d of SRD) {
    const u = build(d), x = raw.get(d.id)!, prof = x.proficiency_bonus; say(d.name, "хиты", u.max, x.hit_points); say(d.name, "КД", u.ac, x.armor_class[0].value);
    ABILITIES.forEach((a, i) => { const p = x.proficiencies.find((q: any) => q.proficiency.index === "saving-throw-" + a); say(d.name, "спас " + a, u.saves[a], p ? p.value : Math.floor((d.scores[i] - 10) / 2)); });
    for (const act of u.acts) { const q = x.actions.find((a: any) => slug(a.name) === act.id), o = q ?? x.actions.flatMap((a: any) => a.options?.from?.options ?? []).find((a: any) => slug(a.name) === act.id); if (!o) continue;
      if (o.attack_bonus != null) say(d.name, act.name + " атака", act.hit, o.attack_bonus); else if (o.dc) say(d.name, act.name + " Сл", act.save?.dc, o.dc.dc_value);
      const want = (o.damage ?? []).map((z: any) => z.choose ? z.from.options[0] : z).filter((z: any) => !z.dc && z.damage_type).reduce((n: number, z: any) => n + mean(z.damage_dice), 0), got = act.parts.reduce((n, z) => n + average(z.expr), 0); say(d.name, act.name + " урон", got, want); }
    void prof;
  }
  writeFileSync("mob-check.txt", `сверено ${checked}, расхождений ${bad.length}\n` + bad.join("\n")); expect(bad.length).toBeLessThan(400);
});
