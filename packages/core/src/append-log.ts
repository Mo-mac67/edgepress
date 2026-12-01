import { atomicUpdate, deleteJsonDoc, deleteJsonDocs, getKV, readJsonDoc, readJsonDocs, readJsonDocsByPrefix, restoreJsonDocs, writeJsonDoc } from "./storage";

const itemKey = (prefix: string, id: string) => prefix + id + ".json";

export async function appendLogItem(itemPrefix: string, id: string, value: unknown): Promise<void> {
  await writeJsonDoc(itemKey(itemPrefix, id), value);
}

/**
 * New records stay at their individual keys. Legacy installations may still
 * have a compacted array. Individual records and deletion markers take
 * precedence over that array, including entries left by an interrupted upgrade.
 */
export async function readAppendLog<T extends { id: string }>(aggregateKey: string, itemPrefix: string): Promise<T[]> {
  const [legacy, items] = await Promise.all([
    readJsonDoc<T[]>(aggregateKey, []),
    readJsonDocsByPrefix<T | null>(itemPrefix),
  ]);
  const merged = new Map(legacy.map(item => [item.id, item]));
  for (const { key, value } of items) {
    if (!key.endsWith(".json")) continue;
    const id = key.slice(itemPrefix.length, -5);
    if (value === null) merged.delete(id);
    else if (value.id === id) merged.set(id, value);
  }
  const result = [...merged.values()];
  return result;
}

/* No fold-on-read: records stay independent so a concurrent write can never be lost between a read and a
   delete, and no single aggregate row grows toward D1's 2 MB row limit. */

export async function updateAppendLogItem<T extends { id: string }>(
  aggregateKey: string,
  itemPrefix: string,
  id: string,
  change: (value: T) => T | null,
): Promise<T | null> {
  if (!/^[\w-]{1,120}$/.test(id)) return null;
  const key = itemKey(itemPrefix, id);
  const item = await readJsonDoc<T | null | undefined>(key, undefined);
  const current = item === undefined
    ? (await readJsonDoc<T[]>(aggregateKey, [])).find(entry => entry.id === id) ?? null
    : item;
  if (!current) return null;

  const store = await getKV();
  if (store && !store.compareAndSwap) {
    // Legacy KV remains eventually consistent. Mutations address only this ID
    // so unrelated records are never dropped by a stale aggregate rewrite.
    await writeJsonDoc(key, change(current));
    return current;
  }
  return atomicUpdate<T | null, T | null>(key, current, latest =>
    latest === null ? { result: null } : { next: change(latest), result: latest }
  );
}

/**
 * 3.3 migration: moves a pre-3.3 aggregate array into one document per record (up to `budget` writes),
 * verifies every record now has its own document (or a deletion marker), keeps the array as
 * `<aggregate>.pre33.json` for rollback, then removes the aggregate and the redundant deletion markers.
 * Safe to run repeatedly; readers merge both forms throughout. About 6 queries on D1, whatever the size.
 */
export async function migrateAppendLogAggregate(aggregateKey: string, itemPrefix: string, budget = 200): Promise<{ moved: number; done: boolean }> {
  const legacy = await readJsonDoc<{ id: string }[] | null>(aggregateKey, null);
  if (!legacy) return { moved: 0, done: true };
  const valid = legacy.filter(item => item && /^[\w-]{1,120}$/.test(item.id));
  const keys = valid.map(item => itemKey(itemPrefix, item.id));
  const existing = await readJsonDocs<unknown>(keys);
  const missing = valid.filter((_, n) => existing.get(keys[n]) === undefined);
  const batch = missing.slice(0, budget);
  if (batch.length) await restoreJsonDocs(batch.map(item => [itemKey(itemPrefix, item.id), item] as const));
  if (batch.length < missing.length) return { moved: batch.length, done: false };
  const after = await readJsonDocs<unknown>(keys);
  if (keys.some(k => after.get(k) === undefined)) return { moved: batch.length, done: false };
  await writeJsonDoc(aggregateKey.replace(/\.json$/, ".pre33.json"), legacy);
  await deleteJsonDoc(aggregateKey);
  // Deletion markers only hid aggregate entries; with the aggregate gone they can go too.
  await deleteJsonDocs(keys.filter(k => after.get(k) === null));
  return { moved: batch.length, done: true };
}
