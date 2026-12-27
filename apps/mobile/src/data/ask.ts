/**
 * One question to the computer whose answer is a message of its own (ADR-027,
 * ADR-028, ADR-034). It may come before or after its ack, only to this connection, and
 * is kept in memory only.
 */
import { nextId, type ClientMessage, type ServerMessage } from '@chernobyl/protocol';
import { starting, theComputer } from './computer';
import { getTransport } from './transport';

type Asked = Extract<ClientMessage, { type: 'accounts_read' | 'sign_in_switch' | 'work_read' }>;
type WithoutId<T> = T extends unknown ? Omit<T, 'commandId'> : never;

export function ask<T>(
  question: WithoutId<Asked>,
  /** the answer in a message, or undefined when it is another one; throws what it refuses */
  answer: (m: ServerMessage, commandId: string) => T | undefined,
  withinMs: number,
): Promise<T> {
  const transport = getTransport();
  // another computer may be on screen when the answer is due
  const pc = theComputer();
  const commandId = nextId('ask');
  return new Promise((resolve, reject) => {
    const off = transport.subscribe((m) => {
      let got: T | undefined;
      try {
        got = answer(m, commandId);
      } catch (e) {
        fail((e as Error).message);
        return;
      }
      if (got === undefined) return;
      end();
      resolve(got);
    });
    const fail = (message: string) => {
      end();
      reject(new Error(message));
    };
    const timer = setTimeout(() => fail(`${starting(pc)} did not answer in time`), withinMs);
    const end = () => {
      clearTimeout(timer);
      off();
    };
    transport.send({ ...question, commandId } as ClientMessage).then(
      (ack) => ack.ok || fail(ack.error ?? `${starting(pc)} did not answer`),
      () => fail(`Can’t reach ${pc}`),
    );
  });
}
