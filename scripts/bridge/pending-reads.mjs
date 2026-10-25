export function pendingReads() {
  let generation = 0;
  const pending = new Map();
  return {
    barrier() { generation += 1; },
    async read(key, operation) {
      const identity = JSON.stringify([generation, key]);
      if (pending.has(identity)) return await pending.get(identity);
      const result = Promise.resolve().then(operation);
      pending.set(identity, result);
      try { return await result; }
      finally { if (pending.get(identity) === result) pending.delete(identity); }
    },
  };
}
