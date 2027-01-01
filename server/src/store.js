import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(here, "../data");
const storeFile = path.join(dataDir, "printer-store.json");

const defaultStore = { networkTunnels: {}, printers: [] };

async function ensureStore() {
  await mkdir(dataDir, { recursive: true });
  try {
    await readFile(storeFile, "utf8");
  } catch {
    await writeFile(storeFile, JSON.stringify(defaultStore, null, 2));
  }
}

export async function readStore() {
  await ensureStore();
  const raw = await readFile(storeFile, "utf8");
  return { ...defaultStore, ...JSON.parse(raw) };
}

export async function writeStore(store) {
  await ensureStore();
  await writeFile(storeFile, JSON.stringify(store, null, 2));
}

export async function assignTunnel(bridgeId, tunnelUrl) {
  const store = await readStore();
  const existing = store.networkTunnels[bridgeId];
  if (existing) return existing;
  store.networkTunnels[bridgeId] = tunnelUrl;
  await writeStore(store);
  return tunnelUrl;
}

export async function savePrinter(printer) {
  const store = await readStore();
  const index = store.printers.findIndex((item) => item.id === printer.id);
  const saved = { ...printer, updatedAt: new Date().toISOString() };
  if (index >= 0) store.printers[index] = { ...store.printers[index], ...saved };
  else store.printers.push(saved);
  await writeStore(store);
  return saved;
}

export async function listPrinters() {
  return (await readStore()).printers;
}
