import 'reflect-metadata';
import { Container } from 'inversify';
import { RunHandler } from '../handlers/run.handler.js';
import type { IRunListService } from '../services/run-list.service.js';
import { ACTIONS_RUN_LIST_TOKENS } from '../tokens.js';
import { run, testConfig } from './fixtures.js';

describe('RunHandler', () => {
  let service: jest.Mocked<IRunListService>;
  let handler: RunHandler;

  beforeEach(() => {
    const view = {
      ...run({ runId: 'r1', status: 'in_progress', conclusion: null }),
      eta: null,
      stale: false,
      jobs: []
    };
    service = {
      record: jest.fn(),
      refreshExternal: jest.fn(),
      upsert: jest.fn().mockResolvedValue(view),
      list: jest.fn().mockResolvedValue([view]),
      refreshDeployProgress: jest.fn().mockResolvedValue(undefined)
    };
    const container = new Container();
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.RunListService)
      .toConstantValue(service);
    container
      .bind(ACTIONS_RUN_LIST_TOKENS.Config)
      .toConstantValue(testConfig('/tmp/x.jsonl'));
    container.bind(ACTIONS_RUN_LIST_TOKENS.RunHandler).to(RunHandler);
    handler = container.get(ACTIONS_RUN_LIST_TOKENS.RunHandler);
  });

  it('serves health without a token', async () => {
    const res = await handler.handle({
      method: 'GET',
      pathname: '/health',
      rawBody: Buffer.alloc(0),
      authorizationHeader: undefined,
      runTokenHeader: undefined
    });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ ok: true });
  });

  it('rejects POST /runs without a token', async () => {
    const res = await handler.handle({
      method: 'POST',
      pathname: '/runs',
      rawBody: Buffer.from('{"runId":"r1"}'),
      authorizationHeader: undefined,
      runTokenHeader: undefined
    });
    expect(res.status).toBe(401);
    expect(service.upsert).not.toHaveBeenCalled();
  });

  it('upserts POST /runs with X-Actions-Run-Token', async () => {
    const res = await handler.handle({
      method: 'POST',
      pathname: '/runs',
      rawBody: Buffer.from('{"runId":"r1"}'),
      authorizationHeader: undefined,
      runTokenHeader: 'test-token'
    });
    expect(res.status).toBe(200);
  });

  it('upserts POST /runs with a bearer token', async () => {
    const res = await handler.handle({
      method: 'POST',
      pathname: '/runs',
      rawBody: Buffer.from('{"runId":"r1","kind":"local-ci"}'),
      authorizationHeader: 'Bearer test-token',
      runTokenHeader: undefined
    });
    expect(res.status).toBe(200);
    expect(service.upsert).toHaveBeenCalled();
  });

  it('rejects invalid JSON', async () => {
    const res = await handler.handle({
      method: 'POST',
      pathname: '/runs',
      rawBody: Buffer.from('{'),
      authorizationHeader: 'Bearer test-token',
      runTokenHeader: undefined
    });
    expect(res.status).toBe(400);
  });

  it('rejects a payload without runId', async () => {
    const res = await handler.handle({
      method: 'POST',
      pathname: '/runs',
      rawBody: Buffer.from('{}'),
      authorizationHeader: 'Bearer test-token',
      runTokenHeader: undefined
    });
    expect(res.status).toBe(400);
  });

  it('renders HTML for GET with an empty path', async () => {
    const res = await handler.handle({
      method: 'GET',
      pathname: '',
      rawBody: Buffer.alloc(0),
      authorizationHeader: undefined,
      runTokenHeader: undefined
    });
    expect(res.status).toBe(200);
    expect(res.contentType).toContain('text/html');
  });

  it('renders HTML for GET /', async () => {
    const res = await handler.handle({
      method: 'GET',
      pathname: '/',
      rawBody: Buffer.alloc(0),
      authorizationHeader: undefined,
      runTokenHeader: undefined
    });
    expect(res.status).toBe(200);
    expect(res.contentType).toContain('text/html');
    expect(res.body).toContain('Actions-run list');
    expect(res.body).toContain('local-ci');
  });

  it('returns JSON for GET /runs', async () => {
    const res = await handler.handle({
      method: 'GET',
      pathname: '/runs',
      rawBody: Buffer.alloc(0),
      authorizationHeader: undefined,
      runTokenHeader: undefined
    });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).runs[0].runId).toBe('r1');
  });

  it('returns 404 for unknown routes', async () => {
    const res = await handler.handle({
      method: 'PUT',
      pathname: '/runs',
      rawBody: Buffer.alloc(0),
      authorizationHeader: undefined,
      runTokenHeader: undefined
    });
    expect(res.status).toBe(404);
  });
});
