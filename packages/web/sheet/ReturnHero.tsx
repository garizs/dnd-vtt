import { useEffect, useState } from 'react';
import { nickname as nicknameRule, type Admission, type View, type WaitingRoom } from '@vtt/shared/table/protocol.ts';
import { campaignHero, installCampaignHero } from '@sheet/table/transfer';
import type { Character } from '@sheet/rules/character';
import { msg } from '../src/table/i18n.ts';
import { proofFor, savedSeats } from '../src/table/saved-seats.ts';
import { WaitingForGM } from '../src/table/WaitingForGM.tsx';
import type { Send } from '../src/table/connection.ts';
import { GameDialog } from './GameTransfer.tsx';
import { localBuild } from './checkpoint.ts';
import './ReturnHero.css';

export function Nickname({ value, change }: { value: string; change: (value: string) => void }) {
  return <label className="game-nickname">{msg('Ваш ник за столом')}
    <input type="text" data-testid="sheet-nickname" maxLength={32} value={value} autoComplete="nickname"
      onChange={e => change(e.target.value)} placeholder={msg('Например, Сова')} />
  </label>;
}

type Props = {
  invite: string; borrow: boolean; admission?: Admission; view?: View; send: Send;
  waiting?: WaitingRoom; busy: boolean; ready: boolean; error: string;
  close: () => void; select: (hero: Character) => void;
};

export function ReturnHero({ invite, borrow, admission, view, send, waiting, busy, ready, error, close, select }: Props) {
  const [code, setCode] = useState(invite);
  const [nickname, setNickname] = useState(() => borrow ? '' : savedSeats()[0]?.nickname ?? '');
  const [choice, setChoice] = useState<string>();
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState('');
  const rows = !borrow && nickname.trim() ? savedSeats(nickname) : [];
  const saved = choice === undefined ? rows[0] : rows.find(row => row.record === choice);
  const available = !reading && !busy && ready && code.length === 4 && nicknameRule.safeParse(nickname).success;

  async function submit() {
    if (!available) return;
    setReading(true);
    const proof = saved ? await proofFor(saved) : undefined;
    setReading(false);
    send({ type: 'returnHero', code, nickname, borrow, proof });
  }

  useEffect(() => {
    if (!admission || !view?.self || !view.sheet || problem) return;
    const token = view.tokens.find(t => t.id === view.self);
    if (!token || view.sheet.transferId !== admission.transferId) return;
    try {
      const hero = campaignHero(admission, {
        ...view.sheet, self: view.self, token, turn: view.turn, inCombat: !!view.initiative,
      });
      if (!localBuild(hero)) throw Error();
      select(installCampaignHero(hero, admission.exportedAt));
    } catch (e) {
      const message = e instanceof Error && e.name !== 'ZodError' ? e.message : '';
      setProblem(message || msg('Не удалось открыть героя. Сверьте версию листа с мастером.'));
    }
  }, [admission, view, problem, select]);

  return <GameDialog title={borrow ? msg('Взять героя у мастера') : msg('Вернуться за стол')} close={close}>
    {waiting ? <WaitingForGM waiting={waiting} disabled={busy || !ready} send={send} />
      : admission ? <section className="session-card" role="status">
        {problem || (view?.paused ? msg('Попросите мастера открыть вашу позицию на карте.') : msg('Открываем героя…'))}
      </section> : <form className="session-card" onSubmit={e => { e.preventDefault(); void submit(); }}>
        <p>{borrow ? msg('Мастер выберет свободный лист в этой кампании. Он увидит ваш ник и номер заявки.')
          : msg('Введите ник с прошлой встречи. Этот телефон может хранить доступ. При необходимости мастер подтвердит возврат.')}</p>
        <Nickname value={nickname} change={value => { setNickname(value); setChoice(undefined); }} />
        <label>{msg('Код с экрана стола')}
          <input data-testid="return-code" value={code} inputMode="numeric" autoComplete="off" maxLength={4}
            onChange={e => setCode(e.target.value.replace(/\D/g, ''))} placeholder="0000" />
        </label>
        {!!rows.length && <label>{msg('Сохранённый доступ на этом телефоне')}
          <select data-testid="return-access" value={saved?.record ?? ''} onChange={e => setChoice(e.target.value)}>
            {rows.map(row => <option key={row.record} value={row.record}>
              {row.name} · {row.campaign} · {row.characterId.slice(-6)}
            </option>)}
            <option value="">{msg('Другой герой · через мастера')}</option>
          </select>
        </label>}
        {error && <p role="alert">{error}</p>}
        <button type="submit" data-testid="return-confirm" className="primary" disabled={!available}>
          {saved ? msg('Подтвердить и продолжить') : msg('Отправить заявку мастеру')}
        </button>
      </form>}
  </GameDialog>;
}
