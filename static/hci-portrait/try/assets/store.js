/* Keeps the last run in this browser, so that closing the tab does not lose what was paid for. The key is never
   part of it. If the browser does not allow storage, the page works without. */
const wait = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

let base = null;
function open() {
  base ||= (async () => {
    const request = indexedDB.open("can-ai-reproduce-your-paper", 1);
    request.onupgradeneeded = () => { request.result.createObjectStore("run"); request.result.createObjectStore("answers"); };
    return wait(request);
  })().catch(() => null);
  return base;
}
async function store(name, mode, use) {
  const db = await open();
  if (!db) return undefined;
  try { return await wait(use(db.transaction(name, mode).objectStore(name))); } catch { return undefined; }
}

export const saved = () => store("run", "readonly", (s) => s.get("last"));
export const save = (run) => store("run", "readwrite", (s) => s.put(run, "last"));
/** How long the work of the last run has gone on, in milliseconds. */
export const keepTime = (ms) => store("run", "readwrite", (s) => s.put(ms, "time"));
export const time = () => store("run", "readonly", (s) => s.get("time"));
export const keep = (key, answer) => store("answers", "readwrite", (s) => s.put(answer, key));
export const drop = (prefix) => store("answers", "readwrite", (s) => s.delete(IDBKeyRange.bound(prefix, prefix + "\uffff")));
export async function answers() {
  const [keys, values] = await Promise.all([store("answers", "readonly", (s) => s.getAllKeys()), store("answers", "readonly", (s) => s.getAll())]);
  return (keys || []).map((k, i) => [k, values[i]]);
}
export async function clear() {
  await store("run", "readwrite", (s) => s.clear());
  await store("answers", "readwrite", (s) => s.clear());
}
