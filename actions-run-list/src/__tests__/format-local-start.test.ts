import { formatLocalStart } from '../utils/format-local-start.js';

describe('formatLocalStart', () => {
  it('renders UTC as 12-hour local time with AM/PM', () => {
    expect(
      formatLocalStart('2026-11-29T12:00:00.000Z', 'America/Chicago')
    ).toBe('Nov 29, 6:00 AM');
    expect(
      formatLocalStart('2026-11-29T18:30:00.000Z', 'America/Chicago')
    ).toBe('Nov 29, 12:30 PM');
  });

  it('returns empty for an invalid instant', () => {
    expect(formatLocalStart('not-a-date', 'UTC')).toBe('');
    expect(formatLocalStart('', 'UTC')).toBe('');
  });
});
