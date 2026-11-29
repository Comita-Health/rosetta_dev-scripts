import { injectable } from 'inversify';

/**
 * Browser tab subscribed to HTML snapshots. The `ws` library stays in
 * `index.ts` (composition root); this port is a send function only.
 */
export interface ILiveClient {
  send(html: string): void;
}

export interface ILiveUpdateRepository {
  addClient(client: ILiveClient): void;
  removeClient(client: ILiveClient): void;
  publish(html: string): void;
}

/**
 * Fan-out of rendered run-list HTML to open laptop WebSocket clients.
 * Dropped sockets are removed on send failure. Not used on the Function
 * URL entry (`lambda.ts`) — AWS lift would swap this adapter.
 */
@injectable()
export class LiveUpdateRepository implements ILiveUpdateRepository {
  private readonly _clients = new Set<ILiveClient>();

  addClient(client: ILiveClient): void {
    this._clients.add(client);
  }

  removeClient(client: ILiveClient): void {
    this._clients.delete(client);
  }

  publish(html: string): void {
    for (const client of [...this._clients]) {
      try {
        client.send(html);
      } catch {
        this._clients.delete(client);
      }
    }
  }
}
