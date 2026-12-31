import { useState } from "react";
import type { Character } from "../../rules/character";
import type { Sheet } from "../../rules/derive";
import { catalogFor } from "../../data/personal";
import { applySet, freeName, matches, preparedNow, setsOf, type SpellSet } from "../../rules/spellSets";
import { useStore } from "../../state/store";
import { Art } from "../Art";
import { Balance } from "../Cost";
import { Button, IconButton } from "../library/Button";
import { TextField } from "../library/Fields";
import { ApplyButton, MechanicCard } from "../library/Mechanics";
import { SystemMessage } from "../library/Notice";
import { SystemSymbol } from "../library/SystemSymbol";
import { RestPreparation } from "./SpellBook";
import "./SpellSets.css";

const save = (id: string, f: (l: SpellSet[]) => SpellSet[], label: string) => useStore.getState().update(id, x => { (x as Character & { spellSets?: SpellSet[] }).spellSets = f(setsOf(x)); }, label);
const words = (c: Character, ids: string[]) => { const known = ids.flatMap(id => catalogFor(c).spells[id]?.name ?? []), lost = ids.length - known.length; return [...known, ...(lost ? ["нет в каталоге: " + lost] : [])].join(", "); };

/** Наборы заклинаний. На отдыхе нажатие подставляет набор в подготовку, вне отдыха открывает его для правки. */
export function SpellSets({ c, sheet, spells, onPick }: { c: Character; sheet: Sheet; spells?: Character["spells"]; onPick?: (s: Character["spells"]) => void }) {
  const [edit, open] = useState<SpellSet>(), [note, say] = useState(""), casters = sheet.casting.filter(k => k.prepared), sets = setsOf(c), draft = spells ? { ...c, spells } : c;
  if (!casters.length) return null;
  const add = (classId: string) => { const now = preparedNow(draft, sheet, classId); open({ id: "set" + Date.now(), classId, name: freeName(sets, "Новый набор"), spells: now }); };
  return <section className="spell-sets" aria-label="Наборы заклинаний">{casters.map(k => { const own = sets.filter(s => s.classId === k.classId); return <div key={k.classId}>
    <h3>Наборы{casters.length > 1 && " · " + k.className}</h3>
    <div className="set-list">{own.map(s => { const r = applySet(draft, sheet, k, s), on = matches(draft, sheet, k, s), bad = r.missing.length + r.over.length > 0; return <article key={s.id} className={"spell-set" + (on ? " on" : "")} data-set={s.id}>
      <button className="set-main" aria-pressed={onPick ? on : undefined} aria-label={(onPick ? "Подготовить набор. " : "Открыть набор. ") + s.name} onClick={() => { if (!onPick) return open(s); onPick(r.spells); say([r.over.length && "Не хватило мест: " + words(c, r.over), r.missing.length && "Сейчас недоступно: " + words(c, r.missing)].filter(Boolean).join(". ")); }}>
        <span className="set-name"><b>{s.name}</b>{on && <SystemSymbol id="system:check" size={18} />}<Balance left={r.take.length} max={r.limit} /></span>{s.goal && <small>{s.goal}</small>}
        <span className="set-arts">{[...r.take, ...r.over, ...r.missing].map(id => <span key={id} className={r.take.includes(id) ? "" : "out"} title={catalogFor(c).spells[id]?.name}><Art art={"spell:" + id} size={32} /></span>)}</span>
        {bad && <em>{r.over.length ? "Лишних: " + r.over.length : ""}{r.over.length && r.missing.length ? " · " : ""}{r.missing.length ? "Недоступно: " + r.missing.length : ""}</em>}</button>
      {onPick && <IconButton variant="ghost" aria-label={"Изменить набор. " + s.name} onClick={() => open(s)}><SystemSymbol id="system:edit" size={18} /></IconButton>}</article>; })}</div>
    <Button variant="ghost" onClick={() => add(k.classId)}><SystemSymbol id="system:plus" size={17} />{preparedNow(draft, sheet, k.classId).length ? "Сохранить выбранное как набор" : "Новый набор"}</Button></div>; })}
    {note && <SystemMessage role="status" className="set-note">{note}</SystemMessage>}
    {edit && <SetEditor c={c} sheet={sheet} set={edit} fresh={!sets.some(s => s.id === edit.id)} close={() => open(undefined)} />}</section>;
}

/** Правка набора не меняет сегодняшнюю подготовку, поэтому доступна в любой момент. */
function SetEditor({ c, sheet, set, fresh, close }: { c: Character; sheet: Sheet; set: SpellSet; fresh: boolean; close: () => void }) {
  const caster = sheet.casting.find(k => k.classId === set.classId)!, start = applySet(c, sheet, caster, set), [name, setName] = useState(set.name), [goal, setGoal] = useState(set.goal ?? ""), [spells, change] = useState(start.spells), [sure, ask] = useState(false);
  // Недоступные сейчас заклинания остаются в наборе: персонаж ещё может дорасти до них или вернуть книгу.
  const chosen = preparedNow({ ...c, spells }, sheet, set.classId), ids = [...set.spells.filter(id => chosen.includes(id)), ...chosen.filter(id => !set.spells.includes(id)), ...start.missing], result = { ...set, name: name.trim() || set.name, goal: goal.trim() || undefined, spells: ids };
  return <MechanicCard open kind="spell" mode="choose" title={fresh ? "Новый набор" : "Набор"} onClose={close} className="set-editor" footer={<div className="set-foot"><ApplyButton disabled={!ids.length} onClick={() => { save(c.id, l => l.some(s => s.id === set.id) ? l.map(s => s.id === set.id ? result : s) : [...l, result], "Набор заклинаний · " + result.name); close(); }}>Сохранить · {chosen.length} из {start.limit}</ApplyButton>
      {!fresh && <div><Button variant="ghost" onClick={() => { save(c.id, l => [...l, { ...result, id: "set" + Date.now(), name: freeName(l, result.name) }], "Копия набора"); close(); }}><SystemSymbol id="system:duplicate" size={17} />Копия</Button><Button variant="ghost" onClick={() => sure ? (save(c.id, l => l.filter(s => s.id !== set.id), "Набор удалён"), close()) : ask(true)}><SystemSymbol id="system:remove" size={17} />{sure ? "Точно удалить" : "Удалить"}</Button></div>}</div>}>
    <TextField aria-label="Название набора" value={name} maxLength={40} onChange={e => setName(e.target.value)} /><TextField aria-label="Для чего" placeholder="Для чего этот набор" value={goal} maxLength={90} onChange={e => setGoal(e.target.value)} />
    {start.missing.length > 0 && <p className="set-lost">Сейчас недоступно, но останется в наборе: {words(c, start.missing)}</p>}
    <RestPreparation c={c} sheet={sheet} spells={spells} onChange={change} /></MechanicCard>;
}
