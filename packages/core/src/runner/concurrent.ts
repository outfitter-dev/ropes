/**
 * Runs async work across items with bounded concurrency, preserving input
 * order in the returned array.
 */
export const runConcurrent = async <T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>
): Promise<R[]> => {
  const byIndex = new Map<number, R>();
  let next = 0;
  const worker = async () => {
    for (;;) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item === undefined) {
        return;
      }
      byIndex.set(index, await work(item));
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker)
  );
  return items.flatMap((_, index) => {
    const value = byIndex.get(index);
    return value === undefined ? [] : [value];
  });
};
