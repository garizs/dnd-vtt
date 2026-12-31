import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { blankCharacter, type Character } from "../rules/character";
import { derive } from "../rules/derive";
import type { SpellSet } from "../rules/spellSets";
import { useStore } from "../state/store";
import { MagicTab } from "../ui/tabs/MagicTab";
import "../styles.css";
import "../mobile.css";
import "../battle/battle.css";

// Герой и наборы вымышлены. Последнего заклинания «Социального» в каталоге нет: так проверяется замечание о недоступном.
const SETS: [string, string, string[]][] = [
  ["Против босса", "Держать одного сильного врага", ["hold-person", "bane", "shield-of-faith", "guiding-bolt", "silence", "cure-wounds"]],
  ["Против толпы", "Усиливать своих, прикрывать отход", ["bless", "sanctuary", "aid", "healing-word", "mass-healing-word", "spirit-guardians"]],
  ["Социальный", "Разговоры и расспросы", ["detect-evil-and-good", "zone-of-truth", "augury", "tongues", "borrowed-knowledge"]],
  ["Лечение", "Поднимать союзников", ["cure-wounds", "healing-word", "prayer-of-healing", "lesser-restoration", "revivify", "aid"]],
];
const spells = (list: string[]) => list.map(id => ({ id, classId: "cleric", prepared: true }));
const hero = { ...blankCharacter(), id: "sample", created: true, name: "Норин", raceId: "human", base: { str: 14, dex: 8, con: 13, int: 10, wis: 15, cha: 12 }, asi: { "cleric:4": { kind: "asi", abilities: { wis: 2 } } }, classes: [{ classId: "cleric", subclassId: "life", level: 5, hpRolls: [] }], hp: { current: 38, temp: 0, maxOverride: null }, slotsUsed: [3, 2, 1, 0, 0, 0, 0, 0, 0],
  spells: spells(["sacred-flame", "light", "guidance", "thaumaturgy", ...SETS[1][2]]), spellSets: SETS.map(([name, goal, list], i): SpellSet => ({ id: "s" + i, classId: "cleric", name, goal, spells: list })) } as unknown as Character;
useStore.setState({ chars: { [hero.id]: structuredClone(hero) }, currentId: hero.id });
declare global { interface Window { PHONE?: boolean } }
function Tab() { const c = useStore(s => s.chars[hero.id]), notice = useStore(s => s.notice); return <div className="app sets-app"><header className="sets-head"><h1>{c.name}</h1></header><MagicTab c={c} sheet={derive(c)} />{notice && <div className="toast" role="status">{notice.text}</div>}</div>; }
const source = () => '<!doctype html><html lang="ru" data-theme="dark"><head>' + document.head.innerHTML + '<script>window.PHONE=true</' + 'script></head><body><div id="root"></div><script>' + document.getElementById("app")!.textContent + "</" + "script></body></html>";
function Desk() { const [room, set] = useState(innerHeight), [page] = useState(source), ref = useRef<HTMLIFrameElement>(null), k = Math.min(1, (room - 74) / 844); useEffect(() => { const f = () => set(innerHeight); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []);
  return <main className="desk"><header><h1>Наборы заклинаний</h1></header><div className="device" style={{ width: 390 * k, height: 844 * k }}><iframe ref={ref} title="Лист, магия" srcDoc={page} style={{ width: 390, height: 844, transform: `scale(${k})` }} /></div></main>; }
const phone = !!window.PHONE || matchMedia("(pointer: coarse)").matches; document.documentElement.classList.add(phone ? "is-sheet" : "is-desk"); createRoot(document.getElementById("root")!).render(phone ? <Tab /> : <Desk />);
