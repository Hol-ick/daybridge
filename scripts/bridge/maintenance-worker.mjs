// At most one pass runs; triggers during it request one further pass.
export function maintenanceWorker(operation, { delayMs = 25, onError = () => {} } = {}) {
  let running = false;
  let requested = false;
  let timer = null;
  async function drain() {
    timer = null;
    if (running) return;
    running = true;
    try {
      while (requested) {
        requested = false;
        try { await operation(); } catch (error) { onError(error); }
      }
    } finally { running = false; }
  }
  return {
    schedule() {
      requested = true;
      if (!running && !timer) {
        timer = setTimeout(() => { void drain(); }, delayMs);
        timer.unref?.();
      }
    },
  };
}
