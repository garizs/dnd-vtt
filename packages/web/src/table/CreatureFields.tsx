import { msg } from './i18n.ts';
import { useId, useRef, useState } from 'react';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import { sizeNames, type Creature } from '@vtt/shared/table/bestiary.ts';
import './creature-fields.css';

type Attack = Creature['attacks'][number];
type Props = {
  value?: Creature;
  onChange: (value: Creature) => void;
  issues?: { path: PropertyKey[] }[];
};

// Keep old mobs free of optional stats until the GM actually changes a field.
const empty: Creature = { type: '', size: 'medium', initiative: 0, darkvision: 0, speeds: {}, attacks: [] };
const speeds = { fly: msg('Полёт'), swim: msg('Плавание'), climb: msg('Лазание'), burrow: msg('Копание') };
const speedKeys = Object.keys(speeds) as (keyof typeof speeds)[];
const distance = { type: 'number', min: 0, max: 999, inputMode: 'numeric' } as const;
const modifier = { type: 'number', min: -99, max: 99, required: true } as const;
const optional = (el: HTMLInputElement) => el.value === '' ? undefined : el.valueAsNumber;

function issueMessage([part, index, field]: PropertyKey[]) {
  if (part === 'attacks' && typeof index === 'number') {
    if (field === 'name') return msg('Укажите название атаки №') + (index + 1) + '.';
    if (field === 'damage') return msg('Проверьте урон атаки №') + (index + 1) + msg('. Введите число до 9999 или формулу вроде 1d6+2.');
    if (field === 'hit') return msg('Бонус попадания для атаки №') + (index + 1) + msg(' должен быть целым числом от −99 до 99.');
  }
  if (part === 'initiative') return msg('Введите целое число от −99 до 99 для бонуса инициативы.');
  if (part === 'type') return msg('Проверьте тип существа.');
  return msg('Укажите целое расстояние от 0 до 999 фт.');
}

export function CreatureFields({ value = empty, onChange, issues }: Props) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const focusNew = useRef(false);
  const { attacks } = value;
  const update = (fields: Partial<Creature>) => onChange({ ...value, ...fields });
  const edit = (index: number, patch: Partial<Attack>) =>
    update({ attacks: attacks.map((a, i) => index === i ? { ...a, ...patch } : a) });
  const invalid = (...path: PropertyKey[]) => issues?.some(issue => path.every((key, i) => issue.path[i] === key));

  return <div className="creature-fields">
    <button type="button" className="creature-toggle" aria-controls={panelId} aria-expanded={open}
      data-testid="creature-toggle" onClick={() => setOpen(!open)}>
      <ChevronDown />{msg('Характеристики и атаки')}{attacks.length > 0 && ' · ' + attacks.length}
      {value.srd && <small>{msg('SRD 5.1 · Изменения только в копии')}</small>}
    </button>
    {issues?.[0] && <small role="alert">{issueMessage(issues[0].path)}</small>}
    {open && <section className="creature-panel" id={panelId} aria-label={msg("Характеристики и атаки")}>
      <div className="creature-properties">
        <label>{msg('Тип существа')}
          <input data-testid="creature-type" placeholder={msg("Гуманоид")} maxLength={50} value={value.type}
            aria-invalid={invalid('type')} onChange={e => update({ type: e.target.value })} />
        </label>
        <label>{msg('Размер')}
          <select data-testid="creature-size" value={value.size}
            onChange={e => update({ size: e.target.value as Creature['size'] })}>
            {Object.entries(sizeNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
        </label>
        <label>{msg('Бонус инициативы')}
          <input {...modifier} data-testid="creature-initiative" value={Number.isNaN(value.initiative) ? '' : value.initiative}
            aria-invalid={invalid('initiative')} onChange={e => update({ initiative: e.target.valueAsNumber })} />
        </label>
        <label>{msg('Тёмное зрение, фт')}
          <input {...distance} required data-testid="creature-darkvision" value={Number.isNaN(value.darkvision) ? '' : value.darkvision}
            aria-invalid={invalid('darkvision')} onChange={e => update({ darkvision: e.target.valueAsNumber })} />
        </label>
      </div>
      <div className="creature-speeds" role="group" aria-label={msg("Другие скорости, фт")}>
        {speedKeys.map(key => <label key={key}>{speeds[key]}{msg(', фт')}
          <input {...distance} data-testid={'creature-' + key} value={value.speeds[key] ?? ''} placeholder="—"
            aria-invalid={invalid('speeds', key)}
            onChange={e => update({ speeds: { ...value.speeds, [key]: optional(e.target) } })} />
        </label>)}
      </div>
      <div className="creature-edit-attacks">
        <strong>{msg('Атаки')}</strong>
        <button type="button" data-testid="creature-add-attack" disabled={attacks.length >= 24} onClick={() => {
          focusNew.current = true;
          update({ attacks: [...attacks, { name: '', hit: 0, damage: '' }] });
        }}><Plus />{msg('Добавить атаку')}</button>
      </div>
      <small>{msg('Урон можно задать формулой вроде 1d6+2 или числом. Для атаки без урона оставьте поле пустым.')}</small>
      {attacks.map((attack, index) => <div className="creature-attack" role="group" key={index}
        aria-label={msg('Атака ') + (index + 1)}>
        <label>{msg('Название атаки')}
          <input data-testid="creature-attack-name" maxLength={80} required value={attack.name}
            ref={el => {
              if (el && focusNew.current && index === attacks.length - 1) {
                focusNew.current = false;
                el.focus();
              }
            }}
            aria-invalid={invalid('attacks', index, 'name')} onChange={e => edit(index, { name: e.target.value })} />
        </label>
        <button type="button" className="icon danger" data-testid="creature-attack-remove"
          aria-label={msg('Удалить атаку ') + (attack.name.trim() || index + 1)}
          onClick={() => update({ attacks: attacks.filter((_, i) => index !== i) })}><Trash2 /></button>
        <label>{msg('Бонус попадания')}
          <input {...modifier} data-testid="creature-attack-hit" value={Number.isNaN(attack.hit) ? '' : attack.hit}
            aria-invalid={invalid('attacks', index, 'hit')} onChange={e => edit(index, { hit: e.target.valueAsNumber })} />
        </label>
        <label>{msg('Урон')}
          <input data-testid="creature-attack-damage" maxLength={64} placeholder="—" value={attack.damage}
            aria-invalid={invalid('attacks', index, 'damage')} onChange={e => edit(index, { damage: e.target.value })} />
        </label>
        <label>{msg('Досягаемость, фт')}
          <input {...distance} data-testid="creature-attack-reach" placeholder="—" value={attack.reach ?? ''}
            aria-invalid={invalid('attacks', index, 'reach')} onChange={e => edit(index, { reach: optional(e.target) })} />
        </label>
      </div>)}
    </section>}
  </div>;
}
