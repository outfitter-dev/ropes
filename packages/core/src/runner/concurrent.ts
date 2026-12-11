/**
 * Runs async work across items with bounded concurrency, preserving input
 * order in the returned array. On error, stops starting new items, waits for
 * in-flight workers to settle, and rethrows the first error.
 */
export const runConcurrent = async <T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>
): Promise<R[]> => {
  const byIndex = new Map<number, { readonly value: R }>();
  const entries = items.entries();
  let failed: { readonly error: unknown } | undefined;
  const worker = async () => {
    for (;;) {
      if (failed !== undefined) {
        return;
      }
      const step = entries.next();
      if (step.done === true) {
        return;
      }
      const [index, item] = step.value;
      try {
        byIndex.set(index, { value: await work(item) });
      } catch (error) {
        failed ??= { error };
        return;
      }
    }
  };
  await Promise.allSettled(
    Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker)
  );
  if (failed !== undefined) {
    throw failed.error;
  }
  const results: R[] = [];
  for (let index = 0; index < items.length; index += 1) {
    const entry = byIndex.get(index);
    if (entry !== undefined) {
      results.push(entry.value);
    }
  }
  return results;
};
