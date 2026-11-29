import 'reflect-metadata';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse
} from 'node:http';
import { createApp, loadConfig } from './composition.js';
import { dispatchHttp } from './utils/dispatch-http.js';

const readBody = (req: IncomingMessage): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });

const config = loadConfig();
if (config.bindHost !== '127.0.0.1' && config.bindHost !== 'localhost') {
  throw new Error(`Refusing to bind ${config.bindHost}; v1 is localhost only`);
}
const app = createApp(config);

const server = createServer(
  async (req: IncomingMessage, res: ServerResponse) => {
    const url = req.url ?? '/';
    const pathname = url.split('?')[0] ?? '/';
    try {
      const rawBody =
        req.method === 'POST' ? await readBody(req) : Buffer.alloc(0);
      const result = await dispatchHttp(app.handler, {
        method: req.method ?? 'GET',
        pathname,
        rawBody,
        authorizationHeader: req.headers.authorization,
        runTokenHeader: req.headers['x-actions-run-token'] as string | undefined
      });
      res.writeHead(result.status, { 'Content-Type': result.contentType });
      res.end(result.body);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(message);
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: message }));
    }
  }
);

server.listen(config.port, config.bindHost, () => {
  console.log(
    `actions-run-list listening on http://${config.bindHost}:${config.port}`
  );
});

const tickMs = 15_000;
setInterval(() => {
  app.service.refreshDeployProgress().catch(err => {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`cfn refresh: ${message}`);
  });
}, tickMs);
