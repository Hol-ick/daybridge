export function interactivePriority({ quietMs = 250, clock = Date.now, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  let active = 0;
  let finishedAt = -Infinity;
  return {
    enter() {
      active++;
      let finished = false;
      return () => { if (!finished) { finished = true; active--; finishedAt = clock(); } };
    },
    async wait() {
      while (active || clock() - finishedAt < quietMs) {
        await pause(active ? 10 : Math.max(1, quietMs - (clock() - finishedAt)));
      }
    },
  };
}
