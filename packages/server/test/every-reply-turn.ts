import { expect } from 'vitest';
import type { Question } from '@garizs/dnd-core/engine/world';
import { battleBook } from '../src/battle-world.ts';
import { answerRoll } from './battle-cases.ts';

export const owns = (skill:string) => [...battleBook.creatures.values()]
  .filter(t=>t.known.includes('skill:mob:'+skill)).map(t=>t.card!.creature.id);
export const choice = (source:string,take:boolean,by='m',faces:Parameters<typeof answerRoll>[1]={})=>{
  const questions: Question[]=[];
  return {
    decide(q:Question) {
      if(q.kind==='reaction' && q.source===source && q.who===by) {
        questions.push(q);
        return take?[q.options[0]!.id]:[];
      }
      return answerRoll(q,faces);
    },
    verify() {
      expect(questions.map(q=>[q.who,q.kind])).toEqual([[by,'reaction']]);
    },
  };
};
export const both = [false,true];
