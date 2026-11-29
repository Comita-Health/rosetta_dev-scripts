import { formatDuration, formatEta } from '../utils/format-duration.js';

describe('formatDuration', () => {
  it('formats minutes and seconds', () => {
    expect(formatDuration(372)).toBe('6m 12s');
    expect(formatDuration(0)).toBe('0m 00s');
  });
});

describe('formatEta', () => {
  it('shows remaining time before the median', () => {
    expect(formatEta(240, 600, 360)).toBe('~4m 00s left');
  });

  it('says longer than usual when elapsed exceeds the median', () => {
    expect(formatEta(0, 600, 720)).toBe('longer than usual');
  });
});
