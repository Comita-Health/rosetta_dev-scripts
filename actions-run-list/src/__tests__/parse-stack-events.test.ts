import {
  eventKey,
  parseInProgressStacks,
  parseStackEvents
} from '../utils/parse-stack-events.js';

describe('parseStackEvents', () => {
  it('drops physical resource ids and truncates reasons', () => {
    const raw = JSON.stringify({
      StackEvents: [
        {
          Timestamp: '2026-11-29T12:00:00Z',
          StackName: 'FrontendTherapy-comita-dev',
          LogicalResourceId: 'FrontendSpa',
          PhysicalResourceId: 'arn:aws:cloudformation:us-east-1:123:stack/x',
          ResourceStatus: 'UPDATE_FAILED',
          ResourceStatusReason: 'x'.repeat(250)
        }
      ]
    });
    const events = parseStackEvents(raw, 200);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      at: '2026-11-29T12:00:00Z',
      stackName: 'FrontendTherapy-comita-dev',
      logicalId: 'FrontendSpa',
      status: 'UPDATE_FAILED',
      statusReason: 'x'.repeat(200)
    });
    expect(JSON.stringify(events[0])).not.toContain('arn:aws');
  });

  it('returns empty on invalid JSON', () => {
    expect(parseStackEvents('not-json', 200)).toEqual([]);
    expect(parseStackEvents('', 200)).toEqual([]);
    expect(parseStackEvents('null', 200)).toEqual([]);
    expect(parseStackEvents('[]', 200)).toEqual([]);
    expect(parseStackEvents('{"no":"events"}', 200)).toEqual([]);
  });

  it('keeps short status reasons', () => {
    const raw = JSON.stringify({
      StackEvents: [
        {
          Timestamp: '2026-11-29T12:00:00Z',
          StackName: 'S',
          LogicalResourceId: 'L',
          ResourceStatus: 'UPDATE_COMPLETE',
          ResourceStatusReason: 'ok'
        }
      ]
    });
    expect(parseStackEvents(raw, 200)[0]?.statusReason).toBe('ok');
  });

  it('omits empty status reasons', () => {
    const raw = JSON.stringify({
      StackEvents: [
        {
          Timestamp: '2026-11-29T12:00:00Z',
          StackName: 'S',
          LogicalResourceId: 'L',
          ResourceStatus: 'UPDATE_COMPLETE',
          ResourceStatusReason: ''
        }
      ]
    });
    expect(parseStackEvents(raw, 200)[0]?.statusReason).toBeUndefined();
  });

  it('skips incomplete events', () => {
    const raw = JSON.stringify({
      StackEvents: [{ Timestamp: 't' }]
    });
    expect(parseStackEvents(raw, 200)).toEqual([]);
  });
});

describe('parseInProgressStacks', () => {
  it('keeps only *_IN_PROGRESS summaries', () => {
    const raw = JSON.stringify({
      StackSummaries: [
        { StackName: 'A-comita-dev', StackStatus: 'UPDATE_IN_PROGRESS' },
        { StackName: 'B-comita-dev', StackStatus: 'UPDATE_COMPLETE' }
      ]
    });
    expect(parseInProgressStacks(raw)).toEqual([
      { stackName: 'A-comita-dev', status: 'UPDATE_IN_PROGRESS' }
    ]);
  });

  it('returns empty on invalid JSON', () => {
    expect(parseInProgressStacks('{')).toEqual([]);
    expect(parseInProgressStacks('')).toEqual([]);
    expect(parseInProgressStacks('null')).toEqual([]);
    expect(parseInProgressStacks('{"StackSummaries":[{}]}')).toEqual([]);
    expect(parseInProgressStacks('{"no":true}')).toEqual([]);
  });
});

describe('eventKey', () => {
  it('is stable for idempotent appends', () => {
    expect(
      eventKey({
        at: 't',
        stackName: 's',
        logicalId: 'l',
        status: 'UPDATE_IN_PROGRESS'
      })
    ).toBe('s|l|UPDATE_IN_PROGRESS|t');
  });
});
