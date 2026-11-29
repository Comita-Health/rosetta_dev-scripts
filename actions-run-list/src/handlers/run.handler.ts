import { inject, injectable } from 'inversify';
import type { IRunListService } from '../services/run-list.service.js';
import { ACTIONS_RUN_LIST_TOKENS } from '../tokens.js';
import type {
  HttpDispatchInput,
  HttpDispatchOutput,
  IRunListConfig,
  IRunUpsert
} from '../types.js';
import { extractPresentedToken } from '../utils/extract-token.js';
import { renderRunListHtml } from '../utils/render-html.js';

export interface IRunHandler {
  handle(input: HttpDispatchInput): Promise<HttpDispatchOutput>;
}

const json = (status: number, body: unknown): HttpDispatchOutput => ({
  status,
  contentType: 'application/json; charset=utf-8',
  body: JSON.stringify(body)
});

/**
 * HTTP entry: health, HTML list, JSON list, and authenticated upserts.
 * No business logic — the service owns ETA, skip-on-fail, and CFN merge.
 */
@injectable()
export class RunHandler implements IRunHandler {
  constructor(
    @inject(ACTIONS_RUN_LIST_TOKENS.RunListService)
    private readonly _service: IRunListService,
    @inject(ACTIONS_RUN_LIST_TOKENS.Config)
    private readonly _config: IRunListConfig
  ) {}

  async handle(input: HttpDispatchInput): Promise<HttpDispatchOutput> {
    const path = input.pathname;
    if (input.method === 'GET' && path === '/health') {
      return json(200, { ok: true });
    }
    if (input.method === 'GET' && path === '/runs') {
      const runs = await this._service.list();
      return json(200, { runs });
    }
    if (input.method === 'GET' && (path === '/' || path === '')) {
      const runs = await this._service.list();
      return {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: renderRunListHtml(runs)
      };
    }
    if (input.method === 'POST' && path === '/runs') {
      if (this._authorized(input) === false) {
        return json(401, { ok: false, error: 'unauthorized' });
      }
      let payload: IRunUpsert;
      try {
        payload = JSON.parse(input.rawBody.toString('utf8')) as IRunUpsert;
      } catch {
        return json(400, { ok: false, error: 'invalid json' });
      }
      if (payload.runId === undefined || payload.runId.length === 0) {
        return json(400, { ok: false, error: 'runId required' });
      }
      const run = await this._service.upsert(payload);
      return json(200, { ok: true, run });
    }
    return json(404, { ok: false, error: 'not found' });
  }

  private _authorized(input: HttpDispatchInput): boolean {
    const presented = extractPresentedToken(input);
    if (presented === undefined) {
      return false;
    }
    return presented === this._config.token;
  }
}
