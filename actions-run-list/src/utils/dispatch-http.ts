import type { IRunHandler } from '../handlers/run.handler.js';
import type { HttpDispatchInput, HttpDispatchOutput } from '../types.js';

export const dispatchHttp = (
  handler: IRunHandler,
  input: HttpDispatchInput
): Promise<HttpDispatchOutput> => handler.handle(input);
