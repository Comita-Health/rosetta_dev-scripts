import { LiveUpdateRepository } from '../repositories/live-update.repository.js';

describe('LiveUpdateRepository', () => {
  it('publishes HTML to every subscribed client', () => {
    const live = new LiveUpdateRepository();
    const a = { send: jest.fn() };
    const b = { send: jest.fn() };
    live.addClient(a);
    live.addClient(b);
    live.publish('<main>runs</main>');
    expect(a.send).toHaveBeenCalledWith('<main>runs</main>');
    expect(b.send).toHaveBeenCalledWith('<main>runs</main>');
  });

  it('stops sending after removeClient', () => {
    const live = new LiveUpdateRepository();
    const a = { send: jest.fn() };
    live.addClient(a);
    live.removeClient(a);
    live.publish('x');
    expect(a.send).not.toHaveBeenCalled();
  });

  it('drops a client that throws on send', () => {
    const live = new LiveUpdateRepository();
    const bad = {
      send: jest.fn(() => {
        throw new Error('closed');
      })
    };
    const good = { send: jest.fn() };
    live.addClient(bad);
    live.addClient(good);
    live.publish('html');
    expect(good.send).toHaveBeenCalledWith('html');
    bad.send.mockClear();
    good.send.mockClear();
    live.publish('again');
    expect(bad.send).not.toHaveBeenCalled();
    expect(good.send).toHaveBeenCalledWith('again');
  });
});
