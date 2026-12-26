type Row = { id: string };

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
        (asked.onsuccess as () => void)();
      } catch (error) {
        asked.error = error;
        (asked.onerror as () => void)();
      }
    });
    return asked;
  };
  const open = (name: string) => {
    const store = {
      getAll: () => request(() => [...rowsOf(name).values()]),
      delete: (id: string) => request(() => rowsOf(name).delete(id)),
      put: (row: Row & { files?: unknown[] }) =>
        request(() => {
          if (isFull && row.files?.length !== 0) throw new DOMException("full", "QuotaExceededError");
          rowsOf(name).set(row.id, row);
        }),
    };
    return request(() => ({ createObjectStore: () => store, transaction: () => ({ objectStore: () => store }) }));
  };
  return { rows: rowsOf, indexedDB: { open }, fill: () => void (isFull = true) };
};

export type FakeDatabase = ReturnType<typeof fakeDatabase>;
