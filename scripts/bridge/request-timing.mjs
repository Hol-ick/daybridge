const OBSERVED_READS = new Set(['/api/schedule', '/api/board', '/api/schedule/inbox', '/api/schedule-settings', '/api/health']);
const OBSERVED_MUTATIONS = new Set(['/api/quests/manual', '/api/schedule/block-report', '/api/schedule/block-move', '/api/schedule/block-discard']);

export function requestTiming({ method, path, log, clock = () => performance.now(), thresholdMs = 2000 }) {
  const started = clock();
  let entered = null;
  let handled = null;
  let committed = null;
  return {
    entered() { entered ??= clock(); },
    handled() { handled ??= clock(); },
    committed() { committed ??= clock(); },
    finish({ status, disconnected = false } = {}) {
      const mutation = method === 'POST' && OBSERVED_MUTATIONS.has(path);
      if (!mutation && (method !== 'GET' || !OBSERVED_READS.has(path))) return;
      const ended = clock();
      const totalMs = Math.round(ended - started);
      if (!mutation && totalMs < thresholdMs) return;
      log(mutation ? 'http_mutation_timing' : 'http_read_slow', { method, route: path,
        queueMs: Math.round((entered ?? ended) - started),
        operationMs: entered === null ? 0 : Math.round(ended - entered),
        totalMs, status: Number.isInteger(status) ? status : null, disconnected: Boolean(disconnected),
        ...(mutation ? { handlerMs: entered === null || handled === null ? null : Math.round(handled-entered),
          commitMs: handled === null || committed === null ? null : Math.round(committed-handled),
          responseMs: committed === null ? null : Math.round(ended-committed) } : {}) });
    },
  };
}
