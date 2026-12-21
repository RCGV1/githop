// Store only normalized evidence. A failed or disabled IndexedDB never
// stops a search. Cap storage and prune expired entries on access.
export function profileCache() {
  let db;
  function open() {
    return (db ??= new Promise((resolve, reject) => {
      const req = indexedDB.open("githop-evidence", 1);
      req.onupgradeneeded = () =>
        req.result.createObjectStore("samples").createIndex("expiry", "until");
      req.onsuccess = () => resolve(req.result);
      req.onerror = req.onblocked = () => reject(Error("Storage unavailable"));
    }));
  }
  async function use(action) {
    try {
      const store = (await open())
        .transaction("samples", "readwrite")
        .objectStore("samples");
      const index = store.index("expiry");
      const expired = index.openCursor(IDBKeyRange.upperBound(Date.now()));
      expired.onsuccess = () => {
        const row = expired.result;
        if (row) {
          row.delete();
          row.continue();
        }
      };
      const req = action(store);
      return await new Promise((resolve) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve();
      });
    } catch {
      return undefined;
    }
  }
  return {
    async workEntries() {
      try {
        const store = (await open()).transaction("samples").objectStore("samples");
        const read = req => new Promise((resolve,reject) => {
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const [keys,values] = await Promise.all([
          read(store.getAllKeys(null,64)),read(store.getAll(null,64))
        ]);
        return keys.map((key,i)=>[key,values[i]]);
      } catch { return []; }
    },
    // One read-only transaction, even for a full page of followers.
    async getMany(ids) {
      if (!ids.length) return [];
      try {
        const store = (await open()).transaction("samples").objectStore("samples");
        return await Promise.all(ids.map(id => new Promise(resolve => {
          const req = store.get(id);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve();
        })));
      } catch { return []; }
    },
    get: (id) => use((store) => store.get(id)),
    set: (id, item) =>
      use((store) => {
        const req = store.put(item, id);
        const count = store.count();
        count.onsuccess = () => {
          if (count.result > 64) {
            const first = store.index("expiry").openCursor();
            first.onsuccess = () => first.result?.delete();
          }
        };
        return req;
      }),
  };
}
