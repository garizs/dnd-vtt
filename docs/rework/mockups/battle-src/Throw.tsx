import { useState, type CSSProperties } from "react";
import { IconBackspace, IconDice5, IconHandStop, IconMathSymbols, IconSum } from "@tabler/icons-react";
import { rollDie } from "../rules/dice";
import { impliedFace, rollBounds } from "../rules/rollBounds";
import { useStore, type PhysicalPrompt } from "../state/store";
import { Art } from "../ui/Art";
import { damageColor } from "../ui/library/damage";
import { chooseDice, useB, type Dice } from "./model";

const SHAPE: Record<number, string> = { 4: "M50 6 L95 88 L5 88 Z", 6: "M14 14 H86 V86 H14 Z", 8: "M50 3 L94 50 L50 97 L6 50 Z", 10: "M50 3 L94 42 L50 97 L6 42 Z", 12: "M50 3 L95 36 L78 92 H22 L5 36 Z", 20: "M50 2 L93 26 V74 L50 98 L7 74 V26 Z" };
const signed = (n: number) => (n < 0 ? "−" : "+") + Math.abs(n);
/** Сколько таких костей взять: «2к6 + 1к4». */
export const take = (dice: { d: number }[]) => [...dice.reduce((m, x) => m.set(x.d, (m.get(x.d) ?? 0) + 1), new Map<number, number>())].map(([d, n]) => n + "к" + d).join(" + ");

/** Бросок живыми костями. На экране ровно те кости, которые нужно взять, каждая в цвете своего урона. Прибавки считает стол. */
export function Throw({ prompt }: { prompt: PhysicalPrompt }) {
  const mode = useB(s => s.dice[s.hero]), check = prompt.face, groups = check && mode === "self" ? [{ ...prompt.groups![0], dice: prompt.groups!.flatMap(x => x.dice) }] : prompt.groups!, all = groups.flatMap((g, i) => g.dice.map(x => ({ ...x, g: i })));
  const [vals, setVals] = useState<(number | null)[]>(() => all.map(() => null)), [sums, setSums] = useState<string[]>(() => groups.map(() => "")), [bulk, setBulk] = useState<boolean[]>(() => groups.map(g => mode === "self" || g.dice.length > 6));
  const [cur, setCur] = useState<[number, number]>([0, bulk[0] ? -1 : 0]), [natural, setNatural] = useState<number | undefined>();
  const first = (g: number) => groups.slice(0, g).reduce((n, x) => n + x.dice.length, 0), own = (g: number) => vals.slice(first(g), first(g) + groups[g].dice.length);
  const self = mode === "self", range = (g: number): [number, number] => rollBounds(groups[g].dice, self ? groups[g].flat : 0, check, self ? natural : undefined);
  const right = (g: number) => { if (!bulk[g]) return own(g).every(v => v != null); if (!sums[g]) return false; const v = +sums[g], [lo, hi] = range(g); return v >= lo && v <= hi; }, ready = groups.every((_, g) => right(g));
  const kept = (g: number) => { const l = own(g) as number[]; return check && g === 0 && l.length === 2 ? prompt.mode === "advantage" ? Math.max(...l) : Math.min(...l) : l.reduce((a, b, i) => a + (groups[g].dice[i].negative ? -b : b), 0); }, total = (g: number) => (bulk[g] ? +sums[g] : kept(g)) + (self ? 0 : groups[g].flat);
  const next = (v: (number | null)[], b = bulk, s = sums) => { for (let g = 0; g < groups.length; g++) { if (b[g]) { if (!s[g]) return setCur([g, -1]); continue; } const k = v.slice(first(g), first(g) + groups[g].dice.length).indexOf(null); if (k >= 0) return setCur([g, k]); } };
  const face = (n: number) => { const v = [...vals]; v[first(cur[0]) + cur[1]] = n; setVals(v); next(v); };
  const digit = (d: string) => setSums(s => s.map((x, i) => i === cur[0] ? (d === "<" ? x.slice(0, -1) : (x + d).replace(/^0+(?=\d)/, "").slice(0, String(range(i)[1]).length)) : x));
  const swap = (g: number) => { const b = bulk.map((x, i) => i === g ? !x : x); setBulk(b); setCur([g, b[g] ? -1 : Math.max(0, own(g).indexOf(null))]); };
  const clear = () => useStore.setState({ physicalPrompt: null });
  const done = () => { if (!ready) return; clear(); if (bulk.some(Boolean)) prompt.submitTotals!(groups.map((_, g) => total(g)), check ? natural ?? ([1, 20].includes(impliedFace(groups[0].dice, groups[0].flat, total(0))!) ? impliedFace(groups[0].dice, groups[0].flat, total(0)) : undefined) : undefined); else prompt.submitDice!(vals as number[]); };
  const byTable = () => { clear(); prompt.submitDice!(prompt.groups!.flatMap(x => x.dice).map(x => rollDie(x.d)), true); };
  const g = cur[0], d = cur[1] >= 0 ? groups[g].dice[cur[1]].d : 0, [lo, hi] = range(g), wrong = bulk[g] && !!sums[g] && !right(g);
  return <section className="throw" role="dialog" aria-label={"Свои кубики. " + prompt.label}>
    <header><h2>{prompt.label}</h2>{prompt.mode && prompt.mode !== "normal" && <b className={prompt.mode}>{prompt.mode === "advantage" ? "Преимущество: две кости, лучшая" : "Помеха: две кости, худшая"}</b>}{prompt.crit && <b className="crit">Крит: костей вдвое больше</b>}<button className="by-table" onClick={byTable}><IconDice5 size={20} />Пусть кинет стол</button></header>
    <div className="heaps">{groups.map((x, i) => <div key={i} className={"heap" + (i === g ? " on" : "")} style={{ "--ink": x.type ? damageColor(x.type) : "var(--mobile-gold)" } as CSSProperties} data-heap={i}>
      <div className="need">{x.type && <Art art={"damage:" + x.type} size={24} />}{check && i > 0 && <small>{x.label}</small>}<strong>{check ? take(x.dice) : take(x.dice)}</strong>{!self && x.flat !== 0 && <span>{signed(x.flat)}</span>}{!check && !self && <button className="how" aria-label={bulk[i] ? "Вводить каждую кость" : "Ввести сумму костей"} aria-pressed={bulk[i]} onClick={() => swap(i)}><IconSum size={18} /></button>}</div>
      <div className="slots">{bulk[i] ? <button className={"sum-slot" + (i === g ? " now" : "") + (i === g && wrong ? " wrong" : "")} aria-label={self ? "Итог" : "Сумма костей"} onClick={() => setCur([i, -1])}>{sums[i] || "?"}</button> : x.dice.map((y, k) => { const v = own(i)[k], now = i === g && cur[1] === k; return <button key={k} className={"slot" + (now ? " now" : "") + (v == null ? "" : " set")} aria-label={"к" + y.d + (v == null ? ", не введено" : ": " + v)} onClick={() => setCur([i, k])}><svg viewBox="0 0 100 100"><path d={SHAPE[y.d] ?? SHAPE[20]} /></svg><b>{v ?? "?"}</b></button>; })}
        {right(i) && !self && (x.flat !== 0 || x.dice.length > 1) && <em>= {total(i)}</em>}</div></div>)}</div>
    {d > 0 ? <div className="faces" data-d={d} role="group" aria-label={"Что выпало на к" + d}>{Array.from({ length: d }, (_, i) => <button key={i} aria-pressed={own(g)[cur[1]] === i + 1} onClick={() => face(i + 1)}>{i + 1}</button>)}</div>
      : <div className="digits" role="group" aria-label={self ? "Итог с прибавками" : "Сумма костей"}>{["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"].map(x => <button key={x} onClick={() => digit(x)}>{x}</button>)}<button aria-label="Стереть" onClick={() => digit("<")}><IconBackspace size={22} /></button>{check && self && [20, 1].map(n => <button key={n} className="nat" aria-pressed={natural === n} onClick={() => setNatural(v => v === n ? undefined : n)}>На к20 выпало {n}</button>)}</div>}
    {wrong && <p className="hint" role="alert">{self ? "С твоими прибавками" : "На " + take(groups[g].dice)} бывает от {lo} до {hi}</p>}
    <button className="throw-ok" disabled={!ready} aria-label={ready ? "Готово, " + groups.reduce((n, _, i) => n + total(i), 0) : "Введи все кости"} onClick={done}><b>{ready ? groups.reduce((n, _, i) => n + total(i), 0) : "…"}</b><span>Готово</span></button>
  </section>;
}

const WAYS: [Dice, string, string, typeof IconDice5][] = [["table", "Кидает стол", "Бросает и считает сам", IconDice5], ["hand", "Кидаю сам", "Вводишь, что выпало. Прибавки, КД и урон считает стол", IconHandStop], ["self", "Считаю сам", "Вводишь готовый итог. Стол только сравнивает и применяет", IconMathSymbols]];
/** Личная настройка в карточке героя. */
export function DiceChoice() {
  const s = useB(), now = s.dice[s.hero];
  return <div className="dice-choice" role="radiogroup" aria-label="Кубики">{WAYS.map(([k, n, about, I]) => <button key={k} role="radio" aria-checked={now === k} onClick={() => chooseDice(k)}><I size={24} stroke={1.6} /><b>{n}</b><small>{about}</small></button>)}</div>;
}
