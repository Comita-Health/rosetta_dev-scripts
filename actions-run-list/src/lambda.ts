import 'reflect-metadata';
import { createApp, loadConfig } from './composition.js';
import { dispatchHttp } from './utils/dispatch-http.js';
import {
  functionUrlToHttpInput,
  httpOutputToFunctionUrl
} from './utils/function-url.js';
import type { FunctionUrlEvent, FunctionUrlResult } from './types.js';

const app = createApp(loadConfig());

/** Function URL adapter stub — wired when the list app lifts to AWS. */
export const handler = async (
  event: FunctionUrlEvent
): Promise<FunctionUrlResult> => {
  try {
    const result = await dispatchHttp(
      app.handler,
      functionUrlToHttpInput(event)
    );
    return httpOutputToFunctionUrl(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(message);
    return {
      statusCode: 500,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ok: false, error: message })
    };
  }
};
