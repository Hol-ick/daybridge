const OBSERVED_READS = new Set(['/api/schedule', '/api/board', '/api/schedule/inbox', '/api/schedule-settings', '/api/health']);

export function requestTiming({ method, path, log, clock = () => performance.now(), thresholdMs = 2000 }) {
  const started = clock();
  let entered = null;
  return {
    entered() { entered ??= clock(); },
    finish({ status, disconnected = false } = {}) {
      if (method !== 'GET' || !OBSERVED_READS.has(path)) return;
      const ended = clock();
      const totalMs = Math.round(ended - started);
      if (totalMs < thresholdMs) return;
      log('http_read_slow', { method: 'GET', route: path,
        queueMs: Math.round((entered ?? ended) - started),
        operationMs: entered === null ? 0 : Math.round(ended - entered),
        totalMs, status: Number.isInteger(status) ? status : null, disconnected: Boolean(disconnected) });
    },
  };
}
