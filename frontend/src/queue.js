const databaseName = "parcelprint-queue";
const storeName = "prints";

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction(mode, operation) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    const request = operation(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function enqueuePrint(file, settings, printer) {
  const item = { id: crypto.randomUUID(), createdAt: Date.now(), file, name: file.name, type: file.type, settings, printer };
  await transaction("readwrite", (store) => store.put(item));
}

export async function queueCount() {
  return transaction("readonly", (store) => store.count());
}

export async function drainQueue(callback) {
  const items = await transaction("readonly", (store) => store.getAll());
  for (const item of items) {
    try {
      await callback(item);
      await transaction("readwrite", (store) => store.delete(item.id));
    } catch {}
  }
}
