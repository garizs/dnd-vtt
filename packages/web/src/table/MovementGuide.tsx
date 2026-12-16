import { useEffect, useRef, useState } from 'react';
import type { MovementMode } from '@vtt/shared/table/movement-speed.ts';
import { Modal } from './Modal.tsx';

type Topic = { title: string; text: string; source: string; terms?: string; mode?: MovementMode };

// Offline prompts for the GM. No token data, rule outcomes or table commands.
const topics: Topic[] = [
  {
    title: 'Прыжки', mode: 'walk', terms: 'ходьба прыжок длина высота пропасть',
    text: 'Был ли разбег? Сверьте дальность или высоту прыжка с Силой и остатком движения. Проверьте место приземления.',
    source: 'PHB 2014, с. 182',
  },
  {
    title: 'Полёт и высота', mode: 'fly', terms: 'высоте летит воздух',
    text: 'Уточните высоту в начале и конце пути. Достаёт ли противник до летящего существа, когда тот проходит над ним?',
    source: 'PHB 2014, с. 191, 195',
  },
  {
    title: 'Падение', mode: 'fly', terms: 'полёт высота падает зависание',
    text: 'Если существо сбили с ног или лишили движения в воздухе, проверьте зависание и поддержку магией. Уточните высоту падения и последствия приземления.',
    source: 'PHB 2014, с. 183, 191',
  },
  {
    title: 'Плавание и течение', mode: 'swim', terms: 'вода под водой нырнуть',
    text: 'Нужна ли проверка Атлетики из-за волн или течения? При погружении уточните, кто может дышать под водой.',
    source: 'PHB 2014, с. 182–183',
  },
  {
    title: 'Лазание по стене', mode: 'climb', terms: 'лазанье высота подъём спуск',
    text: 'Есть ли опоры, скользит ли поверхность? Решите, нужна ли проверка Атлетики, и отметьте высоту, на которой существо остановилось.',
    source: 'PHB 2014, с. 182',
  },
  {
    title: 'Копание сквозь камень', mode: 'burrow', terms: 'рытьё туннель тоннель земля',
    text: 'Из чего состоит преграда? Для прохода сквозь сплошную скалу найдите в описании существа особое свойство, которое это позволяет.',
    source: 'SRD 5.1, с. 256',
  },
  {
    title: 'Верховая езда', terms: 'верхом лошадь всадник скакун',
    text: 'Кто управляет скакуном? Сверьте инициативу и доступные действия скакуна. Учтите движение всадника на посадку или спешивание.',
    source: 'PHB 2014, с. 198',
  },
  {
    title: 'Протискивание', terms: 'узкий проход размер теснота',
    text: 'Сравните размер существа и ширину прохода. Если оно протискивается, учтите лишний расход движения, помехи и преимущество атакующих.',
    source: 'PHB 2014, с. 192',
  },
  {
    title: 'Телепортация', terms: 'перенос перемещение атаки по возможности',
    text: 'Сверьте дальность, видимость и свободное место с описанием эффекта. Для смены позиции без прохождения промежуточных клеток есть «Перенести без затрат».',
    source: 'PHB 2014, с. 195',
  },
  {
    title: 'Толчки и вынужденное перемещение', terms: 'толчок отталкивание принудительное атаки по возможности',
    text: 'Уточните исход толчка. Цель сбита с ног или сдвинута? Для атак по возможности важно, тратила ли цель своё движение, действие или реакцию.',
    source: 'PHB 2014, с. 195–196',
  },
  {
    title: 'Захваты', terms: 'схвачен тащит перетаскивание вырваться',
    text: 'Проверьте досягаемость, размеры и исход состязания. При переносе пленника отметьте «Схвачен» у цели и «Тащит существо» у того, кто её держит.',
    source: 'PHB 2014, с. 195, 290',
  },
  {
    title: 'Укрытие наполовину и на три четверти', terms: 'половинное преграда защита',
    text: 'Посмотрите от источника эффекта к цели. Какая её часть закрыта? При нескольких преградах выберите самое сильное укрытие и учтите его в КД и спасбросках Ловкости.',
    source: 'PHB 2014, с. 196 · DMG 2014, с. 251',
  },
  {
    title: 'Полное укрытие', terms: 'область заклинание стена',
    text: 'Преграда целиком закрывает цель? Проверьте, может ли область эффекта обойти препятствие, даже если нельзя выбрать цель напрямую.',
    source: 'PHB 2014, с. 196, 204',
  },
  {
    title: 'Скрытность и освещение', terms: 'спрятаться свет тьма тёмное зрение шум восприятие',
    text: 'Кто может видеть или слышать существо? Учтите свет, особые чувства и шум при проверке Восприятия. Туман карты сам этого не определяет.',
    source: 'PHB 2014, с. 177, 183',
  },
  {
    title: 'Внезапность', terms: 'засада скрытность застигнут врасплох',
    text: 'Кто заметил угрозу до начала боя? Сопоставьте Скрытность с пассивным Восприятием каждого противника. Проверьте, когда снова доступны реакции.',
    source: 'PHB 2014, с. 189',
  },
  {
    title: 'Легендарные действия', terms: 'монстр чужой ход',
    text: 'В конце чужого хода проверьте доступные варианты и оставшийся запас. В начале хода существа сверьте восстановление с его описанием.',
    source: 'MM 2014, с. 11',
  },
  {
    title: 'Действия логова', terms: 'логово монстр инициатива',
    text: 'Встреча проходит в логове? Сверьте момент срабатывания, допустимые эффекты и ограничения на повторы с описанием существа.',
    source: 'MM 2014, с. 11',
  },
  {
    title: 'Гексы и редакция 2024', terms: 'шестиугольники сетка',
    text: 'Стол проверяет путь по квадратам в редакции 2014 года. При игре на гексах согласуйте способ измерения и проверьте дистанцию вручную.',
    source: 'Настройки стола',
  },
];

const normalize = (value: string) => value.toLowerCase().replaceAll('ё', 'е');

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

  return <Modal title="Памятка мастера" close={close}>
    <div className="movement-guide">
      <input type="search" aria-label="Поиск по темам" placeholder="Поиск по темам" data-testid="movement-search"
        ref={search} value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') results.current?.focus();
          if (event.key === 'Escape' && query) { event.preventDefault(); setQuery(''); }
        }} />
      <small role="status">{!query.trim() ? 'Сначала темы для режима «' + label + '»'
        : matches.length ? 'Найдено тем — ' + matches.length : 'Совпадений нет. Попробуйте «прыжок» или «укрытие».'}</small>
      {matches.length > 0 && <ul ref={results} tabIndex={0} aria-label="Темы памятки" data-testid="movement-topics">
        {matches.map(topic => <li key={topic.title}>
          <h3>{topic.title}</h3>
          <p>{topic.text}</p>
          <small>{topic.source}</small>
        </li>)}
      </ul>}
    </div>
  </Modal>;
}
