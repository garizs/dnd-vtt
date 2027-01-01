/** Телефон в бою: свои кубики, итог одним числом, а рядом с к20 стоит к4 «Благословения». Стол просит назвать грань к20. */
import type { Command } from '@vtt/shared/table/protocol.ts';
import { asGm, curtain, makeCampaign, makeLocation } from './hero-live.ts';
import { beginFight, bringHeroes, deed, ownDice, rollInitiative, takePlaces, tokenOf, turnTo } from './battle-table.ts';
import { mara } from './sim-heroes.ts';
import { play } from './sim-steps.ts';

const heroes = [mara(4)], name = 'Мара';
await play({ name: 'Проба: свой итог', trial: true, heroes,
  async build(s) {
    await makeCampaign(s.stand, 'Проба своих кубиков');
    await makeLocation(s.stand, { name: 'Поляна', cols: 12, rows: 8, entry: [{ x: 1, y: 2 }, { x: 4, y: 6 }], enemies: [['ogre', { x: 5, y: 2 }]] }, true);
    await curtain(s.stand, false);
    await bringHeroes(s, heroes);
  },
  steps: [
    { n: '1.1', who: name, does: 'В бою, кидает сама и говорит итог, благословлена', async run(s) {
      await takePlaces(s, 'Поляна', [[name]]);
      await rollInitiative(s, name);
      await beginFight(s);
      await ownDice(s, name, 'self');
      const { id } = tokenOf(s, name);
      await asGm(s.stand, line => line.send({ type: 'effect', change: { kind: 'add', targets: [id], from: id, what: { known: 'bless' }, concentration: true } } as Command));
      await turnTo(s, name);
    } },
    { n: '1.2', who: name, does: 'Божественное оружие бьёт огра', run: s => deed(s, { use: 'spiritual-weapon', level: 2, to: 'foe', shot: 'прицел' }) },
  ] });
