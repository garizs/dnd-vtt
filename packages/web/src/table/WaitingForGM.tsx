import { msg } from './i18n.ts';
import type { WaitingRoom } from '../../../shared/src/table/protocol.ts';
import type { Send } from './connection.ts';
import './waiting-room.css';

export function WaitingForGM({ waiting, send, disabled }: {
  waiting: WaitingRoom; send: Send; disabled: boolean;
}) {
  return <section className="table-waiting" data-testid="lobby-waiting">
    <h2 role="status">{msg('Ждём решения мастера')}</h2>
    {waiting.verification && <p>{msg('Покажите мастеру номер заявки')} <strong data-testid="return-verification">{waiting.verification}</strong></p>}
    <p>{waiting.recovery
      ? msg('Мастер сверит героя и передаст сюда его место. Ход и ресурсы сохранятся.')
      : msg('Заявка отправлена. Стол откроется здесь после подтверждения.')}</p>
    {waiting.choices.length > 0 && <label>{msg('Каким героем играть')}
      <select data-testid="lobby-choice" disabled={disabled} value={waiting.hero ?? ''}
        onChange={e => send({ type: 'chooseHero', hero: e.target.value || null })}>
        <option value="">{msg('Новый герой')}</option>
        {waiting.choices.map(hero => <option key={hero.id} value={hero.id}>{hero.name}</option>)}
      </select>
    </label>}
    <button type="button" data-testid="lobby-withdraw" disabled={disabled}
      onClick={() => send({ type: 'withdraw' })}>{msg('Отозвать заявку')}</button>
  </section>;
}
