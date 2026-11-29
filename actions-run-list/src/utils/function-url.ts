import type {
  FunctionUrlEvent,
  FunctionUrlResult,
  HttpDispatchInput
} from '../types.js';

const headerCI = (
  headers: Record<string, string | undefined> | undefined,
  name: string
): string | undefined => {
  if (headers === undefined) {
    return undefined;
  }
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === want) {
      return v;
    }
  }
  return undefined;
};

const bodyToBuffer = (event: FunctionUrlEvent): Buffer => {
  if (
    event.body === undefined ||
    event.body === null ||
    event.body.length === 0
  ) {
    return Buffer.alloc(0);
  }
  if (event.isBase64Encoded === true) {
    return Buffer.from(event.body, 'base64');
  }
  return Buffer.from(event.body, 'utf8');
};

export const functionUrlToHttpInput = (
  event: FunctionUrlEvent
): HttpDispatchInput => ({
  method: event.requestContext.http.method,
  pathname: (event.rawPath.split('?')[0] ?? '/') as string,
  rawBody: bodyToBuffer(event),
  authorizationHeader: headerCI(event.headers, 'authorization'),
  runTokenHeader: headerCI(event.headers, 'x-actions-run-token')
});

export const httpOutputToFunctionUrl = (result: {
  status: number;
  contentType: string;
  body: string;
}): FunctionUrlResult => ({
  statusCode: result.status,
  headers: { 'content-type': result.contentType },
  body: result.body
});
