import { randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import type { BattlePick, Token } from '@vtt/shared/table/protocol.ts';
import { portableCampaign } from '../src/archive.ts';
import { parseCampaign } from '../src/validate-campaign.ts';
import { customActor, customBook } from '../src/battle-custom.ts';
import { battleBook } from '../src/battle-world.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { arena } from '@garizs/dnd-core/engine/arena';
import { cards, forecast } from '@garizs/dnd-core/engine/forecast';
import { ack, database, setup, withoutIds } from './table-fixture.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { commandFor, answer, play } from './battle-play.ts';
import { answerRoll, fighter, game, hand, list, mob, next, run, use } from './battle-cases.ts';
import { playBattle } from '../src/battle-run.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<(min:number,max:number)=>number>;
const standard=random.getMockImplementation()!;
afterEach(()=>random.mockImplementation(standard));
const dice = (...faces:number[])=>{for(const n of faces)random.mockReturnValueOnce(n)};
async function fight(options: Parameters<typeof battle>[0]={}) {
  const g=await battle({hp:{current:100,max:100,temp:0},...options});
  const {gm,hero,foe}=g;
  await g.turn(foe);
  const cmd=(name:string|RegExp,pick:BattlePick={targets:[hero]})=>commandFor(gm,foe,name,pick);
  const act=(name:string|RegExp,pick?:BattlePick,client:Client=gm)=>client.send(cmd(name,pick));
  const hp=(id=hero)=>token(gm,id).health!.current;
  const undo=async()=>ack(await gm.send({type:'undo',id:gm.view.undo!.id}));
  const available=(name:string)=>gm.view.battle!.find(r=>r.id===foe)!.cards.some(c=>c.name===name && !c.reason);
  return {...g,act,cmd,hp,undo,available};
}
// 317 фигур и запрет прямой команды реакции проверяются в creature-turns.
// Отдельный каталог с 514 ударами и соответствием исходным карточкам — combat-creatures.
const entry=(srd:string):Token=>{
  const {mob:m}=monsterDetails(srd)!;
  return {id:srd,name:m.name,color:m.color,kind:'mob',x:0,y:0,portrait:null,
    stats:{note:'',ac:m.ac,creature:structuredClone(m.creature)}};
};
function custom(token:Token) {
  const book=customBook(battleBook,[token]),actor=customActor(book,token,'red')!;
  expect(actor).toBeDefined();
  return arena(book,[actor,fighter('hero',1)]);
}
it('Облики крысолюда разрешают только свои удары и сохраняют имена',()=>{
  const t=battleBook.creatures.get('creature:wererat')!;
  const names:[string,string[]][]=[[t.type==='humanoid'?'Гуманоид':t.type,t.card!.actions.map(a=>a.name)],...t.card!.forms!.map((f):[string,string[]]=>[f.name,(f.actions??[]).map(a=>a.name)])];
  const forms=(attack:string)=>names.filter(([,acts])=>acts?.includes(attack)).map(([name])=>name);
  expect(forms('Укус')).toEqual(expect.arrayContaining(['Крыса','Гибрид']));
  for(const name of ['Короткий меч','Ручной арбалет'])expect(forms(name)).toEqual(expect.arrayContaining(['Гуманоид','Гибрид']));
  expect(t.card!.actions.every(a=>!/[()]/.test(a.name))).toBe(true);
});
it('Удар мастера меняет имя, бонус, дальность, кости, сохраняет огонь и допускает новый хвост',()=>{
  const h=entry('hell-hound'),attacks=h.stats!.creature!.attacks;
  Object.assign(attacks[0]!,{name:'Пасть',hit:9,reach:10,damage:'3d6+1d4+2'});
  attacks.push({name:'Хвост',hit:5,reach:5,damage:'1d6'});
  const w=custom(h),shot=use(w,h.id,'Пасть',{targets:['hero']});
  expect(list(w,h.id).find(c=>c.name==='Пасть')?.aim.range).toBe(10);
  expect(forecast(w,shot).targets[0]?.bonus).toBe(9);
  expect(list(w,h.id).some(c=>c.name==='Хвост')).toBe(true);
  const result=run(w,shot);
  expect(result.path.flatMap(q=>q.kind==='roll' && q.purpose==='damage'?[[q.count,q.sides,q.damageType]]:[])).toEqual([
    [3,6,'piercing'],[1,4,'piercing'],[2,6,'fire'],
  ]);
  expect(w.state.actors.hero!.hp).toBe(86);
});
it('У кинжала единый бонус, изменение длины руки не меняет дальность броска. Снятый скимитар исчезает',()=>{
  const d=entry('cult-fanatic');
  Object.assign(d.stats!.creature!.attacks[0]!,{hit:6,reach:10});
  const w=custom(d), dagger=cards(w,d.id).filter(c=>c.name==='Кинжал');
  expect(dagger.map(c=>[c.aim.range,c.aim.long])).toEqual([[10,undefined],[20,60]]);
  for(const c of dagger)expect(forecast(w,{...c.command,targets:['hero']}).targets[0]!.bonus).toBe(6);
  const g=entry('goblin');
  g.stats!.creature!.attacks.shift();
  const names=list(custom(g),g.id).map(c=>c.name);
  expect(names).not.toContain('Скимитар');
  expect(names).toContain('Короткий лук');
  expect(names).toContain('Уклонение');
});
it('Гончая наносит два вида урона, отказ и отмена возвращают всё',async()=>{
  const {gm,tv,player,foe,hero,hp,act,cmd,undo,available}=await fight({kind:'hell-hound'});
  const request=cmd('Укус');
  for(const client of [tv,player])expect((await client.send(request)).type).toBe('reject');
  dice(15,4,3,5);
  ack(await gm.send(request));
  expect(gm.view.outcome!.results[0]).toMatchObject({id:hero,hit:true,amount:15,types:[{type:'piercing',amount:7},{type:'fire',amount:8}],attack:{total:20}});
  expect(hp()).toBe(85);
  expect(player.view.outcome!.results[0]).toMatchObject({id:hero,hit:true,amount:15});
  expect(player.view.outcome!.results[0]!.attack?.kind).not.toBe('digital');
  expect(token(gm,foe).actions!.action).toBe('used');
  expect((await gm.send(request)).type).toBe('reject');
  expect((await act('Укус')).type).toBe('reject');
  expect((await act('Уклонение',{})).type).toBe('reject');
  await undo();
  expect(hp()).toBe(100);
  expect(token(gm,foe).actions?.action??null).toBeNull();
  expect(available('Укус')).toBe(true);
});
it('Волк сбивает с ног, сложность известна только ГМу',async()=>{
  const {gm,player,hero,act,hp}=await fight({kind:'wolf'});
  ack(await player.send({type:'habit',id:hero,dice:'hand'}));
  dice(15,1,1);
  ack(await act('Укус'));
  expect(gm.view.prompts![0]).toMatchObject({kind:'save',to:hero,dc:11,ability:'str'});
  expect(JSON.stringify(player.view.prompts)).not.toContain('"dc"');
  ack(await answer(player,'roll',{roll:{by:'hand',faces:[5]}}));
  expect(hp()).toBe(96);
  expect(token(gm,hero).effects!.some(e=>e.conditions?.includes('prone'))).toBe(true);
});
it('Тактика стаи учитывает оглушение союзника',async()=>{
  const {gm,act,turn,foe}=await fight({kind:'wolf'});
  const second=ack(await gm.send({...monsterDetails('wolf')!.mob,type:'add',hidden:false,at:{x:1,y:4}})).id!;
  dice(1,2);
  ack(await act('Укус'));
  expect(gm.view.outcome!.results[0]!.attack).toMatchObject({mode:'advantage',natural:2});
  ack(await gm.send({type:'effect',change:{kind:'add',targets:[second],what:{condition:'stunned'}}}));
  await turn(foe);
  dice(1);
  ack(await act('Укус'));
  expect(gm.view.outcome!.results[0]!.attack).toMatchObject({mode:'normal',natural:1});
});
it('Ветеран проводит два удара длинным мечом и один коротким. Отмена возвращает полную серию',()=>{
  const w=game(mob('veteran'),fighter('hero',0));
  const cmd=use(w,'m','Мультиатака');
  let hits=0;
  const result=run(w,cmd,q=>{
    if(q.kind==='choose' && !q.min)return [q.options[0]!.id];
    if(q.kind==='roll' && q.purpose==='damage')return [++hits===3?2:5];
    return answerRoll(q,{attack:15});
  });
  expect(w.state.actors.hero!.hp).toBe(79);
  expect(w.state.actors.m!.turn.action).toBe(0);
  for(const id of ['heavy-crossbow','longsword'])expect(playBattle(w,{type:'use',actor:'m',skill:'skill:mob:'+id,targets:['hero']},hand()).kind).toBe('reject');
  expect(result.notices.filter(n=>n.kind==='hit')).toHaveLength(3);
  next(w);next(w);
  expect(list(w,'m').some(c=>c.name==='Мультиатака' && !c.reason)).toBe(true);
});

it('Имя скимитара у гоблина меняется без потери рубящего урона',async()=>{
  const {creature,...goblin}=monsterDetails('goblin')!.mob;
  const {gm,act}=await fight({foe:{...goblin,creature:{...creature!,attacks:[{...creature!.attacks[0]!,name:'Ржавый клинок'},creature!.attacks[1]!]}}});
  dice(15,3);
  ack(await act('Ржавый клинок'));
  expect(gm.view.outcome).toMatchObject({label:'Ржавый клинок',results:[{hit:true,types:[{type:'slashing',amount:5}]}]});
});
const cone = {point:{x:3,y:4},direction:{x:2,y:4}};
it('Двое с листами спасаются от одного дыхания, перезапуск сохраняет вопросы и результат, отмена возвращает обоих',async()=>{
  const path=database(),game=await fight({kind:'hell-hound',path,other:{...profile,characterId:'ivar',name:'Ивар'}});
  const {gm,friend,hero,foe,act,player,guest,tv}=game;
  await game.put(friend,1,4);
  await game.put(foe,3,4);
  for(const [client,id] of [[player,hero],[guest,friend]] as const)ack(await client.send({type:'habit',id,dice:'hand'}));
  const from=random.mock.calls.length;
  dice(1,2,3,4,5,6);
  ack(await act('Огненное дыхание',cone));
  const before=gm.view.prompts!;
  expect(before[0]).toMatchObject({kind:'save',dc:12,ability:'dex'});
  expect(gm.view.outcome).toMatchObject({waiting:true,results:[]});
  for(const client of [player,guest,tv]){
    const wire=JSON.stringify(client.traffic);
    for(const word of ['"dc":12','recharging','6к6','"thrown"'])expect(wire,word).not.toContain(word);
    expect(withoutIds(wire)).not.toContain('6d6');
    expect(token(client,foe).spent).toBeUndefined();
  }
  await game.app.close();
  const fresh=(await setup(path)).gm;
  expect(fresh.view.prompts).toEqual(before);
  const saved=new Set<string>();
  for(let i=0;i<2;i++){
    const q=fresh.view.prompts![0]!;
    expect(q).toMatchObject({kind:'save',dc:12,ability:'dex'});
    saved.add(q.to);
    ack(await answer(fresh,'roll',{roll:{by:'hand',faces:[q.to===hero?15:2]}}));
    if(!i){
      expect(fresh.view.outcome).toMatchObject({waiting:true,results:[{id:q.to}]});
      expect([hero,friend].map(id=>token(fresh,id).health!.current)).toEqual([100,profile.hp.current]);
    }
  }
  expect(saved).toEqual(new Set([hero,friend]));
  expect(random.mock.calls.length-from).toBe(6);
  expect(new Map(fresh.view.outcome!.results.map(r=>[r.id,r.amount]))).toEqual(new Map([[hero,10],[friend,21]]));
  ack(await fresh.send({type:'undo',id:fresh.view.undo!.id}));
  expect([hero,friend].map(id=>token(fresh,id).health!.current)).toEqual([100,profile.hp.current]);
  expect(fresh.view.battle!.find(r=>r.id===foe)!.cards.find(c=>c.name==='Огненное дыхание')!.reason).toBeUndefined();
});

it('9.2. У дыхания общий урон, за героя без листа отвечает мастер, перезарядка к6 на 5–6',async()=>{
  const {gm,player,guest,tv,foe,act,hero,friend,turn,put,available}=await fight({kind:'hell-hound'});
  await put(friend,1,4);
  await put(foe,3,4);
  ack(await player.send({type:'habit',id:hero,dice:'hand'}));
  const from=random.mock.calls.length;
  dice(1,2,3,4,5,6);
  ack(await act('Огненное дыхание',cone));
  const manual=new Set<string>();
  for(let i=0;i<2;i++){
    const q=gm.view.prompts![0]!;
    if(q.kind==='save'){
      expect(q).toMatchObject({to:hero,ability:'dex',dc:12});
      ack(await answer(player,'roll',{roll:{by:'hand',faces:[12]}}));
      manual.add('hero');
    }else{
      expect(q.choices.map(c=>c.label)).toEqual(['Успех','Провал']);
      expect(guest.view.prompts??[]).toEqual([]);
      ack(await answer(gm,'Провал'));
      manual.add('gm');
    }
  }
  expect(manual.size).toBe(2);
  expect(random.mock.calls.length-from).toBe(6);
  expect(new Map(gm.view.outcome!.results.map(r=>[r.id,r.amount]))).toEqual(new Map([[hero,10],[friend,21]]));
  expect(available('Огненное дыхание')).toBe(false);
  dice(4);
  await turn(foe);
  expect(available('Огненное дыхание')).toBe(false);
  expect((await act('Огненное дыхание',cone)).type).toBe('reject');
  expect(token(gm,foe).actions?.action??null).toBeNull();
  dice(5);
  await turn(foe);
  expect(available('Огненное дыхание')).toBe(true);
  expect(random.mock.calls.length-from).toBe(8);
  for(const client of [player,tv,guest])expect(JSON.stringify(client.traffic)).not.toMatch(/"dc":12|перезаряд|Огненное дыхание[^"]*к6|6к6/i);
  const area={kind:'cone',size:15,width:5,angle:180,origin:cone.point} as const;
  for(const tampered of [{...area,size:60},{...area,kind:'sphere' as const},{...area,origin:{x:10,y:4}}]){
    expect((await act('Огненное дыхание',{area:tampered})).type).toBe('reject');
  }
  expect((await act('Огненное дыхание',{...cone,point:{x:10,y:4}})).type).toBe('reject');
  expect(available('Огненное дыхание')).toBe(true);
});
function fanatic(){
  const m=mob('cult-fanatic');
  return game(m,fighter('hero',0,{languages:m.languages}));
}
it('Фанатик не может тратить чужие ячейки. У Нанесения ран своя кость за каждый дополнительный круг',()=>{
  const w=fanatic();
  const cast=(slot:number)=>use(w,'m','Нанесение ран',{targets:['hero'],slot});
  const c=cast(1);
  const slots=()=>w.state.actors.m!.slots;
  for(const bad of [{...c,slot:3},{...use(w,'m','Кинжал',{targets:['hero']}),slot:1}]){
    expect(playBattle(w,bad,hand()).kind).toBe('reject');
  }
  expect(w.state.actors.m!.turn.action).toBe(1);
  expect(slots()).toEqual({1:4,2:3});
  for(const slot of [1,2]){
    const done=run(w,cast(slot),q=>answerRoll(q,{attack:15,damage:5}));
    expect(done.path.filter(q=>q.kind==='roll' && q.purpose==='damage')).toMatchObject([{sides:10,count:2+slot,damageType:'necrotic'}]);
    expect(w.state.actors.hero!.hp).toBe(slot===1?85:65);
    expect(slots()).toEqual({1:3,2:slot===1?3:2});
    next(w);next(w);
  }
});
it('Фанатик выбирает слово из списка, Приказ ждёт спасброска до расхода ячейки',()=>{
  const w=fanatic(),cmd=use(w,'m','Приказ',{targets:['hero'],slot:1});
  const d=playBattle(w,cmd,hand());
  expect(d.kind).toBe('ask');
  const fake={...cmd,picks:{'choice:command-word':['option:dance']}};
  expect(playBattle(w,fake,hand()).kind).toBe('reject');
  expect(w.state.actors.m!.slots).toEqual({1:4,2:3});
  const result=run(w,cmd,q=>q.kind==='choose' && q.options.some(o=>o.id==='option:command-halt')?['option:command-halt']:undefined);
  expect(result.path.filter(q=>q.kind==='roll')).toMatchObject([{purpose:'save',who:'hero',dc:11,ability:'wis'}]);
  expect(w.state.actors.m!.slots).toEqual({1:3,2:3});
  expect(w.state.actors.hero!.hp).toBe(100);
  next(w);
  expect(list(w,'hero').some(c=>c.name==='Уклонение'&&!c.reason)).toBe(false);
  expect(playBattle(w,{type:'move',actor:'hero',to:{x:-1,y:0}},hand()).kind).toBe('reject');
});

it('На собственном ударе тип урона спрашивается однажды, ответ переносится при загрузке',async()=>{
  const {creature,...goblin}=monsterDetails('goblin')!.mob,{srd:_,...bare}=creature!;
  const path=database(),game=await fight({path,foe:{...goblin,creature:{...bare,attacks:[{name:'Шип',hit:4,reach:5,damage:'1d6+2'}]}}});
  const {gm,foe,hero,act}=game;
  ack(await act('Шип'));
  const q=gm.view.prompts![0]!;
  const invalid=await gm.send({type:'answerPrompt',id:foe,prompt:q.id,choice:'звук',context:gm.view.locationId});
  expect(invalid.type).toBe('reject');
  expect(token(gm,foe).actions?.action??null).toBeNull();
  dice(15,3);
  ack(await answer(gm,/кислот/i));
  expect(gm.view.outcome!.results[0]!.types).toEqual([{type:'acid',amount:5}]);
  await game.app.close();
  const fresh=(await setup(path)).gm;
  ack(await fresh.send({type:'turn',id:foe}));
  dice(15,3);
  ack(await play(fresh,foe,'Шип',{targets:[hero]}));
  expect(fresh.view.prompts??[]).toEqual([]);
  expect(fresh.view.outcome!.results[0]!.types).toEqual([{type:'acid',amount:5}]);
});
it('Приказ учитывает зрение и число целей даже при выборе слова заранее',()=>{
  const m=mob('cult-fanatic'),one=fighter('one',0,{languages:m.languages}),two=fighter('two',-1,{languages:m.languages});
  const w=game(m,one,two);
  const cmd=use(w,'m','Приказ',{targets:['one'],picks:{'choice:command-word':['option:command-flee']},slot:1});
  expect(playBattle(w,{...cmd,targets:['one','two']},hand()).kind).toBe('reject');
  run(w,{type:'manual',actor:'m',change:{op:'apply',ref:'effect:blinded'}});
  expect(playBattle(w,cmd,hand()).kind).toBe('reject');
  expect(w.state.actors.m!.slots).toEqual({1:4,2:3});
  expect(w.state.actors.m!.turn.action).toBe(1);
});
it('Удержание личности повторяет спасбросок и снимается при провале концентрации',()=>{
  const w=fanatic();
  const done=run(w,use(w,'m','Удержание личности',{targets:['hero'],slot:2}));
  expect(done.path).toMatchObject([{purpose:'save',who:'hero',ability:'wis',dc:11}]);
  const focus=w.state.actors.m!.focus;
  expect(focus).toBeTruthy();
  expect(w.state.active.some(e=>e.source==='m'&&e.bearer==='hero'&&e.focus===focus&&e.origin==='spell:hold-person')).toBe(true);
  next(w);
  expect(list(w,'hero').some(c=>!c.reason&&c.name==='Уклонение')).toBe(false);
  const retry=next(w);
  expect(retry.path).toMatchObject([{purpose:'save',who:'hero',dc:11}]);
  const hit=run(w,{type:'manual',actor:'m',change:{op:'damage',n:5}});
  expect(hit.path).toMatchObject([{purpose:'save',who:'m',ability:'con',dc:10}]);
  expect(w.state.actors.m!.focus).toBeUndefined();
  expect(w.state.active.some(e=>e.focus===focus)).toBe(false);
});
it('Уклонение моба и героя накладывает одна и та же запись, срок до начала следующего хода',async()=>{
  const {gm,player,act,foe,hero,turn}=await fight();
  ack(await act('Уклонение',{}));
  expect(token(gm,foe).effects).toMatchObject([{on:foe,from:foe}]);
  const first=token(gm,foe).effects![0]!;
  await turn(hero);
  ack(await play(player,hero,'Уклонение'));
  expect(token(gm,hero).effects).toMatchObject([{key:first.key,on:hero,from:hero}]);
  await turn(foe);
  expect(token(gm,foe).effects??[]).toEqual([]);
  expect(token(gm,hero).effects).toHaveLength(1);
});


it('Потраченная ячейка и один кинжал едут в архив, копия сцены начинает бой с полным запасом',async()=>{
  const path=database(),{gm,act,hero,foe,turn}=await fight({kind:'cult-fanatic',path});
  dice(1);
  ack(await act('Нанесение ран',{targets:[hero],slot:1}));
  await turn(foe);
  dice(1);
  ack(await act('Кинжал'));
  const db=new DatabaseSync(path),{snapshot}=db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!;
  db.close();
  const {owners:_,...portable}=portableCampaign(JSON.parse(String(snapshot)));
  const scene=parseCampaign(JSON.parse(JSON.stringify(portable))).scenes[0]!;
  expect(scene.tokens.find(t=>t.id===foe)).toMatchObject({slots:{levels:[{level:1,max:4,current:3},{level:2,max:3,current:3}]}});
  const unit=scene.engine!.actors[foe]!;
  expect(unit.slots).toEqual({1:3,2:3});
  expect(unit.turn.action).toBe(0);
  // Отдельный удар и мультиатака теперь разные карточки. В первой
  // хранится ровно один состоявшийся удар, во второй — два вопроса о цели.
  expect(unit.turn.attacked).toEqual([hero]);
  expect(unit.turn.attacks).toBe(0);
  expect((await act('Кинжал')).type).toBe('reject');
  ack(await gm.send({type:'copyScene',id:gm.view.locationId!}));
  const copy=gm.view.tokens.find(t=>t.kind==='mob')!;
  expect(copy.id).not.toBe(foe);
  expect(copy.spent).toBeUndefined();
  expect(copy.slots).toBeUndefined();
  await turn(copy.id);
  expect(token(gm,copy.id).slots?.levels.map(s=>s.current)).toEqual([4,3]);
  expect(token(gm,copy.id).actions?.action??null).toBeNull();
  const fresh:string[]=[];
  for (const x of [3,4]) fresh.push(ack(await gm.send({...monsterDetails('goblin')!.mob,type:'add',hidden:false,at:{x,y:3}})).id!);
  const before=random.mock.calls.length;
  ack(await play(gm,copy.id,'Мультиатака'));
  for(let i=0;i<2;i++){
    const route=gm.view.prompts![0]!;
    if (route.choices.some(c=>c.label==='Кинжал'&&!c.at))ack(await answer(gm,'Кинжал'));
    const choices=gm.view.prompts![0]!.choices;
    const choose=choices.find(c=>c.at===fresh[i])!;
    expect(choose,JSON.stringify(choices)).toBeDefined();
    dice(1);
    ack(await answer(gm,choose.id));
  }
  expect(random.mock.calls.length-before).toBe(2);
  expect(token(gm,copy.id).actions?.action).toBe('used');
});
it('Маг отправляет два снаряда в одну цель, третий в другую, бросок общий, план виден только мастеру',async()=>{
  const {gm,player,tv,act,hero,friend,health}=await fight({kind:'mage'});
  ack(await health(friend,{kind:'set',max:20,current:20,temp:0}));
  const from=random.mock.calls.length;
  dice(1);
  ack(await act('Волшебная стрела',{slot:1,targets:[hero,hero,friend]}));
  expect(random.mock.calls.length-from).toBe(1);
  expect(gm.view.outcome!.results).toMatchObject([{id:hero,amount:4},{id:friend,amount:2}]);
  for(const client of [player,tv]){
    expect(client.view.outcome!.results.map(r=>r.amount)).toEqual([4,2]);
    expect(JSON.stringify(client.view.outcome)).not.toMatch(/"groups"|"values"|"formula"/);
  }
});
it('Когти из засады получают преимущество, выдают вурдалака и требуют спасбросок от паралича',async()=>{
  const {gm,hero,foe,turn,player}=await fight();
  await turn(null);
  ack(await gm.send({type:'remove',id:foe}));
  const ghoul=ack(await gm.send({...monsterDetails('ghoul')!.mob,type:'add',hidden:true,at:{x:3,y:4}})).id!;
  await turn(ghoul);
  ack(await player.send({type:'habit',id:hero,dice:'hand'}));
  dice(2,15,1,1);
  ack(await play(gm,ghoul,'Когти',{targets:[hero]}));
  expect(gm.view.prompts![0]).toMatchObject({to:hero,ability:'con',dc:10});
  ack(await answer(player,'roll',{roll:{by:'hand',faces:[2]}}));
  expect(gm.view.outcome!.results[0]).toMatchObject({hit:true,amount:4,attack:{mode:'advantage',natural:15}});
  expect(token(gm,hero).effects!.some(e=>e.conditions?.includes('paralyzed'))).toBe(true);
  expect(token(gm,ghoul).hidden).toBeFalsy();
});

it('ТВ видит, чем вызван спасбросок, и что герой истощён, без ступени и сложностей',async()=>{
  const {gm,hero,foe,turn,tv,guest}=await fight();
  await turn(null);
  ack(await gm.send({type:'remove',id:foe}));
  const ghoul=ack(await gm.send({...monsterDetails('ghoul')!.mob,type:'add',hidden:true,at:{x:3,y:4}})).id!;
  await turn(ghoul);
  dice(2,15,1,1,2);
  ack(await play(gm,ghoul,'Когти',{targets:[hero]}));
  expect(tv.view.outcome).toMatchObject({label:'Когти',results:[{id:hero,hit:true,after:{saved:false}}]});
  await turn(hero);
  dice(...Array(6).fill(3));
  ack(await gm.send({type:'advance',id:hero,revision:gm.view.initiative!.revision}));
  expect(tv.view.outcome).toEqual({id:expect.any(String),actor:hero,label:'Паралич',results:[{id:hero,saved:false}]});
  ack(await gm.send({type:'effect',change:{kind:'add',targets:[hero],what:{exhaustion:3}}}));
  for(const c of [tv,guest]) expect(token(c,hero)).toMatchObject({exhausted:true});
  expect(JSON.stringify(token(tv,hero))).not.toMatch(/3,|"level"|effects/);
});
