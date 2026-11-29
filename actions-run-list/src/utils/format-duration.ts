export const formatDuration = (totalSeconds: number): string => {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${String(rem).padStart(2, '0')}s`;
};

export const formatEta = (
  remainingSeconds: number,
  expectedSeconds: number,
  elapsed: number
): string => {
  if (elapsed > expectedSeconds) {
    return 'longer than usual';
  }
  return `~${formatDuration(remainingSeconds)} left`;
};
