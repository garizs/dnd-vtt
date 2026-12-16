import type { WaitingRoom } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import './waiting-room.css';

export function WaitingForGM({ waiting, send, disabled }: {
  waiting: WaitingRoom; send: Send; disabled: boolean;
}) {
  return <section className="table-waiting" data-testid="lobby-waiting">
    <h2 role="status">Ждём решения мастера</h2>
    <p>{waiting.recovery
      ? 'Мастер сверит героя и передаст сюда его место. Ход и ресурсы сохранятся.'
      : 'Заявка отправлена. Стол откроется здесь после подтверждения.'}</p>
    {waiting.choices.length > 0 && <label>Каким героем играть
      <select data-testid="lobby-choice" disabled={disabled} value={waiting.hero ?? ''}
        onChange={e => send({ type: 'chooseHero', hero: e.target.value || null })}>
        <option value="">Новый герой</option>
        {waiting.choices.map(hero => <option key={hero.id} value={hero.id}>{hero.name}</option>)}
      </select>
    </label>}
    <button type="button" data-testid="lobby-withdraw" disabled={disabled}
      onClick={() => send({ type: 'withdraw' })}>Отозвать заявку</button>
  </section>;
}
