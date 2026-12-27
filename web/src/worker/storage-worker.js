// Stores the History entries and notes of a large import. scripts/build-web.mjs puts
// storage-core.js and storage-tx.js in front of this file, so the page and this worker
// run the same transactions.
//
// It must first show that it sees the page's own database: it opens the existing one,
// never creates or upgrades one, and has to find the undo record that the page has just
// stored there. Until then it writes nothing, and the page can do the work itself.
let db = null;
let writer = null;

async function openSameDatabase({ record, lock, name }) {
  const opened = await new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME);
    request.onupgradeneeded = () => request.transaction.abort();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  // Another tab may bring a newer version. The page sees the same event.
  opened.onversionchange = () => opened.close();
  if (opened.version !== DB_VERSION) throw new Error("Another version of the database.");
  const found = await idbReq(opened.transaction(BACKUPS_STORE, "readonly").objectStore(BACKUPS_STORE).get(IMPORT_UNDO_KEY));
  if (!record || found?.id !== record) throw new Error("Not the database of the page.");
  // Held until this worker ends, however it ends, so that the page can tell.
  await new Promise((resolve, reject) => {
    navigator.locks.request(lock, () => { resolve(); return new Promise(() => {}); }).catch(reject);
  });
  db = opened;
  writer = name;
}

self.onmessage = async ({ data }) => {
  if (data.open) {
    try {
      await openSameDatabase(data.open);
      self.postMessage({ ready: true });
    } catch {
      self.postMessage({ ready: false });
    }
    return;
  }
  self.postMessage({ answer: data.history ? await commitHistoryRows(db, data.history, { writer }) : await commitNotes(db, data.notes, { writer }) });
};
