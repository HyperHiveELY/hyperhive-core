import {ExchangeClient} from '@nktkas/hyperliquid';

export type AgentClient = Readonly<Pick<ExchangeClient, 'order'|'cancel'|'modify'|'updateLeverage'|'scheduleCancel'>>;

/** Keep the full client and wallet private; return only the operations this signer uses. */
export function agentClient(options:ConstructorParameters<typeof ExchangeClient>[0]):AgentClient {
  const client=new ExchangeClient(options);
  return Object.freeze({
    order:client.order.bind(client),
    cancel:client.cancel.bind(client),
    modify:client.modify.bind(client),
    updateLeverage:client.updateLeverage.bind(client),
    scheduleCancel:client.scheduleCancel.bind(client),
  });
}
