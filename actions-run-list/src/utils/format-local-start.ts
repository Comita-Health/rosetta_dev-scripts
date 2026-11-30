/**
 * Format a UTC ISO instant for the Actions-run list clock.
 * Data stays `…Z`. Display is 12-hour local time with AM/PM.
 * Pass `timeZone` only in tests; the UI omits it so the host
 * (laptop, then the browser) uses the operator’s zone.
 */
export const formatLocalStart = (isoUtc: string, timeZone?: string): string => {
  const ms = Date.parse(isoUtc);
  if (Number.isFinite(ms) !== true) {
    return '';
  }
  const options: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  };
  if (timeZone !== undefined) {
    options.timeZone = timeZone;
  }
  return new Intl.DateTimeFormat('en-US', options).format(new Date(ms));
};
