import {
  functionUrlToHttpInput,
  httpOutputToFunctionUrl
} from '../utils/function-url.js';

describe('functionUrlToHttpInput', () => {
  it('maps headers case-insensitively and decodes base64 bodies', () => {
    const input = functionUrlToHttpInput({
      version: '2.0',
      rawPath: '/runs?x=1',
      isBase64Encoded: true,
      body: Buffer.from('{"runId":"r1"}').toString('base64'),
      headers: {
        Authorization: 'Bearer abc',
        'X-Actions-Run-Token': 't'
      },
      requestContext: { http: { method: 'POST', path: '/runs' } }
    });
    expect(input.pathname).toBe('/runs');
    expect(input.method).toBe('POST');
    expect(input.rawBody.toString()).toBe('{"runId":"r1"}');
    expect(input.authorizationHeader).toBe('Bearer abc');
    expect(input.runTokenHeader).toBe('t');
  });

  it('reads utf8 bodies', () => {
    const input = functionUrlToHttpInput({
      version: '2.0',
      rawPath: '/runs',
      body: '{"runId":"r2"}',
      requestContext: { http: { method: 'POST', path: '/runs' } }
    });
    expect(input.rawBody.toString()).toBe('{"runId":"r2"}');
  });

  it('ignores unrelated headers', () => {
    const input = functionUrlToHttpInput({
      version: '2.0',
      rawPath: '/health',
      headers: { Accept: 'text/html' },
      requestContext: { http: { method: 'GET', path: '/health' } }
    });
    expect(input.authorizationHeader).toBeUndefined();
  });

  it('uses an empty body when none is present', () => {
    const input = functionUrlToHttpInput({
      version: '2.0',
      rawPath: '/health',
      requestContext: { http: { method: 'GET', path: '/health' } }
    });
    expect(input.rawBody.length).toBe(0);
  });
});

describe('httpOutputToFunctionUrl', () => {
  it('copies status, content type, and body', () => {
    expect(
      httpOutputToFunctionUrl({
        status: 200,
        contentType: 'text/html',
        body: '<p>ok</p>'
      })
    ).toEqual({
      statusCode: 200,
      headers: { 'content-type': 'text/html' },
      body: '<p>ok</p>'
    });
  });
});
