import { describe, expect, it } from 'vitest';
import type { BattleCard, BattleTurn } from '@vtt/shared/table/battle.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import { intent, placeOf, pointPick, ready, shapeFor, wallOutline } from './battle.ts';

describe('Один прицел мастера и игрока', () => {
  it('выбранное место видно сразу: клетка, всё место крупного, край карты, отказ стола', () => {
    const view = { grid: { cols: 8, rows: 8 } } as View, summon = { kind: 'point', range: 30, free: true } as const, at = { x: 3, y: 3 };
    const no = { query: 'q', legal: false, reason: 'Место занято', costs: [], targets: [] }, yes = { ...no, legal: true, reason: undefined };
    expect(placeOf(summon, {}, undefined, view)).toEqual({ cells: [], bad: false });
    expect(placeOf(summon, { point: at }, undefined, view)).toEqual({ cells: [at], bad: false });
    const square = [at, { x: 4, y: 3 }, { x: 3, y: 4 }, { x: 4, y: 4 }], large = { ...summon, width: 2 };
    expect(placeOf(large, { point: at }, undefined, view)).toEqual({ cells: square, bad: false });
    expect(placeOf(large, { point: at }, no, view)).toEqual({ cells: square, bad: true });
    // Конь здесь не встанет, а пони встанет.
    expect(placeOf(large, { point: at }, { ...yes, width: 1 }, view)).toEqual({ cells: [at], bad: false });
    expect(placeOf(large, { point: { x: 7, y: 7 } }, undefined, view).cells).toEqual([{ x: 7, y: 7 }]);
    expect(placeOf({ kind: 'cells', max: 3 }, { cells: [at] }, no, view)).toEqual({ cells: [at], bad: true });
  });
  const aim = { kind: 'target', strike: true, targets: ['a'], min:1, max:1 } as const;
  const at = { x:5, y:6 };
  it('ударить по пустой клетке или стене, затем снова выбрать видимую фигуру', () => {
    const attack = { ...aim, targets:['a'] };
    const wall = pointPick(attack,{}, {at,place:'ice'})!;
    expect(wall).toEqual({ point: at, place:'ice' });
    expect(ready(attack,wall)).toBe(true);
    expect(pointPick(attack,wall,{token:'a',at})).toEqual({targets:['a']});
    expect(pointPick(attack,wall,{at})).toEqual({point:at});
    expect(pointPick(attack,wall,{token:'b',at})).toBeUndefined();
    expect(pointPick({ ...attack,strike:undefined },{}, {at})).toBeUndefined();
  });
  it('исключить союзника из направленной области, вернуть его, не выйти за предел', () => {
    const area = { kind:'area', spare:1, direction:true } as const;
    const pos = { point:at, direction:{x:3,y:2} };
    const pick = pointPick(area,pos,{token:'a',at})!;
    expect(pick).toEqual({...pos,spare:['a']});
    expect(pointPick(area,pick,{token:'b',at})).toBeUndefined();
    expect(pointPick(area,pick,{token:'a',at})).toEqual({...pos,spare:[]});
    expect(pointPick(area,pick,{token:'b',at},true)).toEqual(pick);
    expect(pointPick(area,pick,{at})).toEqual({point:at,direction:at});
  });
  it('несколько лучей могут сходиться на одной цели', () => {
    const beam={kind:'target',repeat:true,max:3,min:3,targets:['a','b']} as const;
    const target={...beam,targets:['a','b']};
    const two=pointPick(target,{targets:['a']},{token:'a'})!;
    expect(ready(target,two)).toBe(false);
    expect(pointPick(target,two,{token:'b'})).toEqual({targets:['a','a','b']});
  });
});

it('Обвод на телефоне, в команде и у мастера совпадает для произвольной длины стены и кольца', () => {
  const source = { id:'wall', aim:{ kind:'area', direction:true, shape:{s:'wall', size:60, thick:1, maxRing:20} } } as BattleCard;
  const turn = { id:'hero', revision:2, initiativeRevision:4 } as BattleTurn;
  const line = shapeFor(source,{ring:false,size:25}), point = {x:6,y:5};
  const first = pointPick(line.aim,{}, {at:point})!;
  expect(ready(line.aim,first)).toBe(false);
  const end = pointPick(line.aim,first, {at:{x:6,y:2}})!;
  expect(ready(line.aim,end)).toBe(true);
  const strip = wallOutline(line.aim,end);
  expect(strip).toEqual({ kind:'line',width:5,size:25,angle:270,origin:point });
  expect(intent(turn,line,end).pick).toEqual({area:strip});
  const ring = shapeFor(source,{ring:true,size:20});
  expect(ready(ring.aim,first)).toBe(true);
  expect(intent(turn,ring,first).pick.area).toEqual({ kind:'cylinder',width:5,size:10,angle:0,origin:point,hollow:true });
  expect(source.aim.shape?.size).toBe(60);
});

it('Размер области по выбору не выходит из границ правила и уходит в команде', () => {
  const source = { id:'water', aim:{ kind:'area', shape:{ s:'cube', size:100, least:5 } } } as BattleCard;
  const turn = { id:'hero', revision:2, initiativeRevision:4 } as BattleTurn;
  const small = shapeFor(source,{ ring:false, size:50 });
  expect(small.aim.shape?.size).toBe(50);
  expect(shapeFor(source,{ ring:false, size:500 }).aim.shape?.size).toBe(100);
  expect(intent(turn,small,pointPick(small.aim,{},{ at:{ x:6, y:4 } })!).pick).toEqual({ point:{ x:6, y:4 }, size:50 });
});
it('Обычную вещь без фигуры указывают клеткой', () => {
  const fire = { kind:'object', loose:true, targets:['torch'] } as const, aim = { ...fire, targets:['torch'] };
  const pick = pointPick(aim,{},{ at:{ x:3, y:3 } })!;
  expect([pick,ready(aim,pick)]).toEqual([{ point:{ x:3, y:3 } },true]);
  expect(pointPick(aim,{},{ token:'torch', at:{ x:3, y:3 } })).toEqual({ targets:['torch'] });
});
