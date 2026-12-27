type Row = { id: string; files?: unknown[] };

/** What WebStore uses of IndexedDB: one store for each database. */
export const fakeDatabase = () => {
  const databases = new Map<string, Map<string, Row>>();
  let isFull = false;
  const rowsOf = (name: string) => {
    const rows = databases.get(name) ?? new Map<string, Row>();
    databases.set(name, rows);
    return rows;
  };
  const request = (result: () => unknown) => {
    const asked: Record<string, unknown> = {};
    queueMicrotask(() => {
      try {
        asked.result = result();
        (asked.onupgradeneeded as (() => void) | undefined)?.();
        (asked.onsuccess as (() => void) | undefined)?.();
      } catch (error) {
        asked.error = error;
        (asked.onerror as (() => void) | undefined)?.();
      }
    });
    return asked;
  };
  /** As in a browser, a row is written when its transaction ends, and that is when a full disk is found out. */
  const transactionOn = (name: string) => () => {
    const written: Row[] = [];
    const deleted: string[] = [];
    const own: { error: Error | null; oncomplete?: () => void; onabort?: () => void } = { error: null };
    setTimeout(() => {
      if (isFull && written.some(({ files }) => files?.length !== 0)) {
        own.error = new DOMException("full", "QuotaExceededError");
        own.onabort?.();
        return;
      }
      for (const row of written) rowsOf(name).set(row.id, row);
      for (const id of deleted) rowsOf(name).delete(id);
      own.oncomplete?.();
    });
    const store = {
      transaction: own,
      getAll: () => request(() => [...rowsOf(name).values()]),
      delete: (id: string) => request(() => void deleted.push(id)),
      put: (row: Row) => request(() => void written.push(row)),
    };
    return { objectStore: () => store };
  };
  const open = (name: string) =>
    request(() => {
      rowsOf(name);
      return { createObjectStore: () => undefined, transaction: transactionOn(name) };
    });
  const indexedDB = { open, databases: async () => [...databases.keys()].map((name) => ({ name })) };
  return { rows: rowsOf, indexedDB, fill: () => void (isFull = true) };
};

export type FakeDatabase = ReturnType<typeof fakeDatabase>;
