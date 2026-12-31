/* The page's side of the Python engine. */
let worker = null, number = 0;
const open = new Map();

/** Starts Python early, so that it is ready when the visitor is. */
export function warmUp() {
  if (worker) return;
  worker = new Worker(new URL("./engine.worker.js", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }) => {
    const { resolve, reject } = open.get(data.id);
    open.delete(data.id);
    if (data.error) reject(new Error(data.error)); else resolve(data.value);
  };
  worker.onerror = (e) => {
    for (const { reject } of open.values()) reject(new Error(e.message || "Python could not be started in this browser."));
    open.clear();
    worker = null;
  };
}

/** Calls a function of engine/web.py. */
export function python(name, ...given) {
  warmUp();
  return new Promise((resolve, reject) => {
    const id = ++number;
    open.set(id, { resolve, reject });
    worker.postMessage({ id, name, given });
  });
}
