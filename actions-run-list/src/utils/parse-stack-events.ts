import type { IInProgressStack, IStackProgressEvent } from '../types.js';

type AwsStackEvent = {
  Timestamp?: string;
  StackName?: string;
  LogicalResourceId?: string;
  ResourceStatus?: string;
  ResourceStatusReason?: string;
};

type AwsStackSummary = {
  StackName?: string;
  StackStatus?: string;
};

/**
 * Maps AWS CLI JSON to progress DTOs. Drops physical resource ids so
 * account-scoped ARNs never enter the store.
 */
export const parseStackEvents = (
  raw: string,
  statusReasonMaxChars: number
): IStackProgressEvent[] => {
  if (raw.trim().length === 0) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return [];
  }
  if (parsed === null || typeof parsed !== 'object') {
    return [];
  }
  const events = (parsed as { StackEvents?: AwsStackEvent[] }).StackEvents;
  if (events === undefined) {
    return [];
  }
  const out: IStackProgressEvent[] = [];
  for (const ev of events) {
    const at = ev.Timestamp;
    const stackName = ev.StackName;
    const logicalId = ev.LogicalResourceId;
    const status = ev.ResourceStatus;
    if (
      at === undefined ||
      stackName === undefined ||
      logicalId === undefined ||
      status === undefined
    ) {
      continue;
    }
    const note: IStackProgressEvent = {
      at,
      stackName,
      logicalId,
      status
    };
    const reason = ev.ResourceStatusReason;
    if (reason !== undefined && reason.length > 0) {
      note.statusReason =
        reason.length > statusReasonMaxChars
          ? reason.slice(0, statusReasonMaxChars)
          : reason;
    }
    out.push(note);
  }
  return out;
};

export const parseInProgressStacks = (raw: string): IInProgressStack[] => {
  if (raw.trim().length === 0) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return [];
  }
  if (parsed === null || typeof parsed !== 'object') {
    return [];
  }
  const summaries = (parsed as { StackSummaries?: AwsStackSummary[] })
    .StackSummaries;
  if (summaries === undefined) {
    return [];
  }
  const out: IInProgressStack[] = [];
  for (const s of summaries) {
    if (s.StackName === undefined || s.StackStatus === undefined) {
      continue;
    }
    if (s.StackStatus.endsWith('_IN_PROGRESS') === false) {
      continue;
    }
    out.push({ stackName: s.StackName, status: s.StackStatus });
  }
  return out;
};

export const eventKey = (ev: IStackProgressEvent): string =>
  `${ev.stackName}|${ev.logicalId}|${ev.status}|${ev.at}`;
