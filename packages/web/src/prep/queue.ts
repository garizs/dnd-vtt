import type { Command, Token, View } from '@vtt/shared/table/protocol.ts';
import type { Send } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';

/* The edits of the preparation. The table takes one command at a time and answers in its own time, the GM does not wait: every
 * edit joins the line, the map shows it at once, and the next one leaves after the answer to the last. Nothing gets lost: a
 * command is made of the newest state only when its turn comes, and one that has not been saved keeps its place. */

/** A string says why it is impossible by now, undefined that nothing is left to do. */
type Ask = (view: View) => Command | string | undefined;
export type Step = {
  ask: Ask;
  /** The scene it belongs to. Another one may have been opened in the other window of the GM. */
  scene?: string;
  /** Two of one name in a row are one: a figure pushed by an arrow ten times goes once. */
  key?: string;
  /** What the map shows until the answer. wave: whose figures these are, null for those on the map from the start. */
  apply?(tokens: readonly Token[], wave: string | null): readonly Token[];
  /** The same for the map: walls, ground, fog and zones. The view it is given is not to be changed. */
  paint?(view: View): View;
  /** true: whoever has asked answers the refusal itself, nothing is said about it. */
  refused?(reason: string): boolean;
  /** id: whatever the table has made. */
  done?: Parameters<Send>[1];
};
type Held = Step & { sent?: true; /** Accepted, and this is the view without it. */ before?: View; tried?: true };
export type Stuck = 'save' | 'moved';
type Table = { view: View; send: Send; /** The table is there and answers. */ ready: boolean };

const patience = 1500, pause = 250;
const unsaved: ReadonlySet<string> = new Set(['save', 'lost']), aged: ReadonlySet<string> = new Set(['stale', 'sceneChanged']);

export class PrepQueue {
  #steps: Held[] = [];
  #table?: Table;
  #timer?: ReturnType<typeof setTimeout>;
  /** The line stands: the last edit is not on the disk, or the GM has another scene open. */
  stuck?: Stuck;
  #painted?: { view: View; steps: readonly Held[]; result: View };
  /** Why the last edit has been refused. The others go on. */
  notice = '';
  readonly #changed: () => void;
  constructor(changed: () => void) { this.#changed = changed; }

  get size() { return this.#steps.length; }
  /** Whether an edit of this name is still on its way: until the table shows what has come of it. */
  waits(key: string) { return this.#steps.some(step => step.key === key && (!step.before || step.before === this.#table?.view)); }

  push(...steps: Step[]) {
    this.notice = '';
    for (const step of steps) {
      const last = this.#steps.at(-1);
      if (step.key && last?.key === step.key && !last.sent) this.#steps.pop();
      this.#steps.push({ ...step });
    }
    this.#go();
    this.#changed();
  }
  /** After every message of the table. */
  update(table: Table) {
    this.#table = table;
    this.#go();
  }
  retry() {
    const { stuck } = this, head = this.#steps[0];
    if (!stuck) return;
    this.stuck = undefined;
    if (stuck === 'moved' && head?.scene) this.#steps.unshift(open(head.scene));
    this.#go();
    this.#changed();
  }
  /** Whatever has not been saved is given up. */
  drop() {
    this.stuck = undefined;
    this.#steps = [];
    this.#changed();
  }
  close() { clearTimeout(this.#timer); }
  say(text: string) {
    this.notice = text;
    this.#changed();
  }

  /** The figures of the map or of a wave with everything that is still on its way to the table. */
  shown(view: View, scene: string, wave: string | null = null): readonly Token[] {
    return this.#steps.reduce((tokens, step) => step.scene !== scene || step.before && step.before !== view ? tokens : step.apply?.(tokens, wave) ?? tokens,
      (wave === null ? view.tokens : view.waves?.find(({ id }) => id === wave)?.tokens ?? []) as readonly Token[]);
  }

  /** The map with them. The same object until an edit comes or goes. */
  drawn(view: View, scene: string): View {
    const steps = this.#steps.filter(step => step.paint && step.scene === scene && !(step.before && step.before !== view)), last = this.#painted;
    if (!steps.length) return view;
    if (last?.view !== view || last.steps.length !== steps.length || last.steps.some((step, i) => step !== steps[i])) {
      this.#painted = { view, steps, result: steps.reduce((now, step) => step.paint!(now), view) };
    }
    return this.#painted!.result;
  }

  #later(ms: number, then?: () => void) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => { then?.(); this.#go(); this.#changed(); }, ms);
  }
  #go() {
    for (;;) {
      const [head] = this.#steps, table = this.#table;
      if (!head || !table || this.stuck) return;
      const { view, send, ready } = table;
      if (head.before) {
        // The answer comes before the view it speaks of.
        if (head.before === view) return;
        clearTimeout(this.#timer);
        this.#steps.shift();
        queueMicrotask(this.#changed);
        continue;
      }
      if (head.sent || !ready) return;
      if (head.scene && view.locationId !== head.scene) {
        this.stuck = 'moved';
        return void queueMicrotask(this.#changed);
      }
      const command = head.ask(view);
      if (typeof command !== 'object') {
        this.#steps.shift();
        if (command) this.notice = command;
        queueMicrotask(this.#changed);
        continue;
      }
      head.sent = true;
      send(command, (id, reply) => {
        head.before = this.#table!.view;
        // A command that has changed nothing brings no view.
        this.#later(patience, () => { if (this.#steps[0] === head) this.#steps.shift(); });
        head.done?.(id, reply);
        this.#changed();
      }, (reason, words) => this.#refused(head, reason, words));
      return;
    }
  }
  #refused(head: Held, reason: string, words?: string) {
    head.sent = undefined;
    // Another part of the screen has just asked for something.
    if (reason === 'busy') return this.#later(pause);
    if (this.#steps[0] !== head) return;
    if (unsaved.has(reason)) this.stuck = 'save';
    else if (aged.has(reason) && !head.tried) {
      head.tried = true;
      return this.#later(pause);
    } else {
      this.#steps.shift();
      if (!head.refused?.(reason)) this.notice = words ?? msg('Данные изменились. Проверьте сцену и повторите.');
      this.#later(0);
    }
    this.#changed();
  }
}

/** The scene for all the windows of the GM. The players see nothing of it. */
export const open = (scene: string): Step => ({ key: 'open', ask: view => view.locationId === scene && (view.prep || view.activeId === scene) ? undefined : { type: 'selectScene', id: scene, prep: true } });
/** Back to what the players see, when the GM leaves the editor. The scene another window has opened since then stays. */
export const leave = (scene: string): Step => ({ key: 'open', ask: view => !view.activeId || view.locationId !== scene || scene === view.activeId ? undefined : { type: 'selectScene', id: view.activeId } });
