// In-process critical sections. Never represents a distributed lock.
const tails = new Map<string, Promise<void>>();
export async function serial<T>(key: string, work: () => Promise<T>): Promise<T> {
  const prior = tails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const tail = prior.then(() => gate);
  tails.set(key, tail);
  await prior;
  try { return await work(); } finally { release(); if (tails.get(key) === tail) tails.delete(key); }
}
