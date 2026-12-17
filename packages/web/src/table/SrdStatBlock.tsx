import './bestiary.css';

const scoresHeading = /* i18n-data */ 'СИЛ ЛОВ ТЕЛ ИНТ МДР ХАР';
const sections = /^(Действия|Реакции|Легендарные действия|Бонусные действия|Вариант[.:].+)$/u;

function StatLine({ line, heading: Heading }: { line: string; heading: 'h3' | 'h4' }) {
  if (sections.test(line)) return <Heading>{line}</Heading>;
  if (line.startsWith(scoresHeading)) {
    const scores = line.match(/\d+ \([+-]?\d+\)/g);
    if (scores?.length === 6) return <dl className="bestiary-scores">
      {scoresHeading.split(' ').map((key, i) => <div key={key}><dt>{key}</dt><dd>{scores[i]}</dd></div>)}
    </dl>;
  }
  return line ? <p>{line}</p> : null;
}

export function SrdStatBlock({ text, heading = 'h3' }: { text: string; heading?: 'h3' | 'h4' }) {
  // The parent card already names the creature.
  return <div className="srd-stat-block" data-testid="srd-stat-block" lang="ru">
    {text.split('\n').slice(1).map((line, i) => <StatLine key={i} line={line} heading={heading} />)}
  </div>;
}
