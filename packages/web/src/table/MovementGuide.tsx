import { msg } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import type { MovementMode } from '../../../shared/src/table/movement-speed.ts';
import { Modal } from './Modal.tsx';

type Topic = { title: string; text: string; source: string; terms?: string; mode?: MovementMode };

// Offline prompts for the GM. No token data, rule outcomes or table commands.
const topics: Topic[] = [
  {
    title: msg('Прыжки'), mode: 'walk', terms: msg('ходьба прыжок длина высота пропасть'),
    text: msg('Был ли разбег? Сверьте дальность или высоту прыжка с Силой и остатком движения. Проверьте место приземления.'),
    source: msg('PHB 2014, с. 182'),
  },
  {
    title: msg('Полёт и высота'), mode: 'fly', terms: msg('высоте летит воздух'),
    text: msg('Уточните высоту в начале и конце пути. Достаёт ли противник до летящего существа, когда тот проходит над ним?'),
    source: msg('PHB 2014, с. 191, 195'),
  },
  {
    title: msg('Падение'), mode: 'fly', terms: msg('полёт высота падает зависание'),
    text: msg('Если существо сбили с ног или лишили движения в воздухе, проверьте зависание и поддержку магией. Уточните высоту падения и последствия приземления.'),
    source: msg('PHB 2014, с. 183, 191'),
  },
  {
    title: msg('Плавание и течение'), mode: 'swim', terms: msg('вода под водой нырнуть'),
    text: msg('Нужна ли проверка Атлетики из-за волн или течения? При погружении уточните, кто может дышать под водой.'),
    source: msg('PHB 2014, с. 182–183'),
  },
  {
    title: msg('Лазание по стене'), mode: 'climb', terms: msg('лазанье высота подъём спуск'),
    text: msg('Есть ли опоры, скользит ли поверхность? Решите, нужна ли проверка Атлетики, и отметьте высоту, на которой существо остановилось.'),
    source: msg('PHB 2014, с. 182'),
  },
  {
    title: msg('Копание сквозь камень'), mode: 'burrow', terms: msg('рытьё туннель тоннель земля'),
    text: msg('Из чего состоит преграда? Для прохода сквозь сплошную скалу найдите в описании существа особое свойство, которое это позволяет.'),
    source: msg('SRD 5.1, с. 256'),
  },
  {
    title: msg('Верховая езда'), terms: msg('верхом лошадь всадник скакун'),
    text: msg('Кто управляет скакуном? Сверьте инициативу и доступные действия скакуна. Учтите движение всадника на посадку или спешивание.'),
    source: msg('PHB 2014, с. 198'),
  },
  {
    title: msg('Протискивание'), terms: msg('узкий проход размер теснота'),
    text: msg('Сравните размер существа и ширину прохода. Если оно протискивается, учтите лишний расход движения, помехи и преимущество атакующих.'),
    source: msg('PHB 2014, с. 192'),
  },
  {
    title: msg('Телепортация'), terms: msg('перенос перемещение атаки по возможности'),
    text: msg('Сверьте дальность, видимость и свободное место с описанием эффекта. Для смены позиции без прохождения промежуточных клеток есть «Перенести без затрат».'),
    source: msg('PHB 2014, с. 195'),
  },
  {
    title: msg('Толчки и вынужденное перемещение'), terms: msg('толчок отталкивание принудительное атаки по возможности'),
    text: msg('Уточните исход толчка. Цель сбита с ног или сдвинута? Для атак по возможности важно, тратила ли цель своё движение, действие или реакцию.'),
    source: msg('PHB 2014, с. 195–196'),
  },
  {
    title: msg('Захваты'), terms: msg('схвачен тащит перетаскивание вырваться'),
    text: msg('Проверьте досягаемость, размеры и исход состязания. При переносе пленника отметьте «Схвачен» у цели и «Тащит существо» у того, кто её держит.'),
    source: msg('PHB 2014, с. 195, 290'),
  },
  {
    title: msg('Укрытие наполовину и на три четверти'), terms: msg('половинное преграда защита'),
    text: msg('Посмотрите от источника эффекта к цели. Какая её часть закрыта? При нескольких преградах выберите самое сильное укрытие и учтите его в КД и спасбросках Ловкости.'),
    source: msg('PHB 2014, с. 196 · DMG 2014, с. 251'),
  },
  {
    title: msg('Полное укрытие'), terms: msg('область заклинание стена'),
    text: msg('Преграда целиком закрывает цель? Проверьте, может ли область эффекта обойти препятствие, даже если нельзя выбрать цель напрямую.'),
    source: msg('PHB 2014, с. 196, 204'),
  },
  {
    title: msg('Скрытность и освещение'), terms: msg('спрятаться свет тьма тёмное зрение шум восприятие'),
    text: msg('Кто может видеть или слышать существо? Учтите свет, особые чувства и шум при проверке Восприятия. Туман карты сам этого не определяет.'),
    source: msg('PHB 2014, с. 177, 183'),
  },
  {
    title: msg('Внезапность'), terms: msg('засада скрытность застигнут врасплох'),
    text: msg('Кто заметил угрозу до начала боя? Сопоставьте Скрытность с пассивным Восприятием каждого противника. Проверьте, когда снова доступны реакции.'),
    source: msg('PHB 2014, с. 189'),
  },
  {
    title: msg('Легендарные действия'), terms: msg('монстр чужой ход'),
    text: msg('В конце чужого хода проверьте доступные варианты и оставшийся запас. В начале хода существа сверьте восстановление с его описанием.'),
    source: msg('MM 2014, с. 11'),
  },
  {
    title: msg('Действия логова'), terms: msg('логово монстр инициатива'),
    text: msg('Встреча проходит в логове? Сверьте момент срабатывания, допустимые эффекты и ограничения на повторы с описанием существа.'),
    source: msg('MM 2014, с. 11'),
  },
  {
    title: msg('Гексы и редакция 2024'), terms: msg('шестиугольники сетка'),
    text: msg('Стол проверяет путь по квадратам в редакции 2014 года. При игре на гексах согласуйте способ измерения и проверьте дистанцию вручную.'),
    source: msg('Настройки стола'),
  },
];

const normalize = (value: string) => value.toLowerCase().replaceAll(/* i18n-data */ 'ё', /* i18n-data */ 'е');

export function guideTopics(mode: MovementMode, query: string) {
  const words = normalize(query).split(/[^\p{L}\d]+/u).filter(Boolean);
  return topics.filter(topic => {
    const search = normalize([topic.title, topic.terms, topic.text, topic.source].join(' '));
    return words.every(word => search.includes(word));
  }).sort((a, b) => Number(b.mode === mode) - Number(a.mode === mode));
}

export function MovementGuide({ mode, label, close }: { mode: MovementMode; label: string; close: () => void }) {
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);
  const matches = guideTopics(mode, query);
  useEffect(() => { search.current?.focus(); }, []);
  useEffect(() => { if (results.current) results.current.scrollTop = 0; }, [query, mode]);

  return <Modal title={msg("Памятка мастера")} close={close}>
    <div className="movement-guide">
      <input type="search" aria-label={msg("Поиск по темам")} placeholder={msg("Поиск по темам")} data-testid="movement-search"
        ref={search} value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') results.current?.focus();
          if (event.key === 'Escape' && query) { event.preventDefault(); setQuery(''); }
        }} />
      <small role="status">{!query.trim() ? msg('Сначала темы для режима «') + label + '»'
        : matches.length ? msg('Найдено тем — ') + matches.length : msg('Совпадений нет. Попробуйте «прыжок» или «укрытие».')}</small>
      {matches.length > 0 && <ul ref={results} tabIndex={0} aria-label={msg("Темы памятки")} data-testid="movement-topics">
        {matches.map(topic => <li key={topic.title}>
          <h3>{topic.title}</h3>
          <p>{topic.text}</p>
          <small>{topic.source}</small>
        </li>)}
      </ul>}
    </div>
  </Modal>;
}
