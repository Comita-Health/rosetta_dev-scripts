import { dispatchHttp } from '../utils/dispatch-http.js';
import type { IRunHandler } from '../handlers/run.handler.js';

describe('dispatchHttp', () => {
  it('forwards to the handler', async () => {
    const handler: IRunHandler = {
      handle: jest.fn().mockResolvedValue({
        status: 200,
        contentType: 'application/json',
        body: '{"ok":true}'
      })
    };
    const res = await dispatchHttp(handler, {
      method: 'GET',
      pathname: '/health',
      rawBody: Buffer.alloc(0),
      authorizationHeader: undefined,
      runTokenHeader: undefined
    });
    expect(res.status).toBe(200);
    expect(handler.handle).toHaveBeenCalled();
  });
});
