import type { Command, Response, View } from '@vtt/shared/table/protocol.ts';

type Reply = Extract<Response, { type: 'ack' | 'reject' }>;

/** One window of the table: the GM or a player. */
export class Seat {
  view!: View;
  readonly #socket: WebSocket;
  readonly #waiting: ((reply: Reply) => void)[] = [];
  readonly #open: Promise<void>;

  constructor(origin: string) {
    this.#socket = new WebSocket(origin.replace(/^http/, 'ws') + '/api/table');
    this.#open = new Promise((done, fail) => { this.#socket.onopen = () => done(); this.#socket.onerror = () => fail(Error('Стол не отвечает.')); });
    this.#socket.onmessage = ({ data }) => {
      const message = JSON.parse(String(data)) as Response;
      if (message.type === 'view') this.view = message.view;
      else if (message.type !== 'image') this.#waiting.shift()?.(message);
    };
  }
  async #ask(cmd: Command): Promise<Reply> {
    await this.#open;
    return new Promise(done => { this.#waiting.push(done); this.#socket.send(JSON.stringify({ context: this.view?.locationId, ...cmd })); });
  }
  /** The answer comes before the new view. A question that changes nothing is answered after it. */
  async settle() { await this.#ask({ type: 'drag', id: null }); }
  async try(cmd: Command) {
    const reply = await this.#ask(cmd);
    await this.settle();
    return reply;
  }
  async send(cmd: Command) {
    const reply = await this.try(cmd);
    if (reply.type === 'reject') throw Error(`Стол отказал: ${cmd.type}, ${reply.reason}`);
    return reply;
  }
  close() { this.#socket.close(); }
}
