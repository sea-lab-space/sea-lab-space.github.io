/* Runs AI-written code in the isolated frame (sandbox.html) and returns what the released sandbox returns.
   A browser runs Python more slowly than a computer does, so the page allows more time than the limit that
   the model is told. */

const SLOWER = 2.5;
const AT_ONCE = 2;           // every Python takes memory
const CORE = ["pyodide.js", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"];
const OWN = ["runner.py", "sandbox.py"];
const IMPORTED = /\b(numpy|scipy|sklearn|pandas|statsmodels|patsy|joblib|dateutil|pytz|six|packaging|threadpoolctl)\b/g;

const home = new URL("./pyodide/", import.meta.url), engine = new URL("./engine/", import.meta.url);
async function read(address) {
  const r = await fetch(address);
  if (!r.ok) throw new Error(`${address} could not be loaded (${r.status})`);
  return new Uint8Array(await r.arrayBuffer());
}

let frame = null, ready = null, lock = null, number = 0, running = 0;
const inFrame = new Map(), open = new Map(), queue = [];

addEventListener("message", (e) => {
  if (!frame || e.source !== frame.contentWindow || typeof e.data !== "object" || !e.data) return;
  if (e.data.loaded) frame.dispatchEvent(new Event("sandbox-loaded"));
  else open.get(e.data.id)?.(e.data);
});
const post = (message) => frame.contentWindow.postMessage(message, "*");

/** The frame with the files of Python in it. Called early, so that the first program does not have to wait. */
export function prepare() {
  ready ||= (async () => {
    frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.title = "Sandbox for AI-written code";
    frame.hidden = true;
    const loaded = new Promise((go) => frame.addEventListener("sandbox-loaded", go, { once: true }));
    frame.src = new URL("../sandbox.html", import.meta.url).href;
    document.body.append(frame);
    const names = [...CORE, ...OWN];
    const data = await Promise.all(names.map((n) => read(new URL(n, OWN.includes(n) ? engine : home))));
    lock = JSON.parse(new TextDecoder().decode(data[names.indexOf("pyodide-lock.json")]));
    await loaded;
    post({ warm: true, files: Object.fromEntries(names.map((n, i) => [n, data[i]])) });
  })().catch((e) => { ready = null; frame?.remove(); frame = null; throw e; });
  return ready;
}

/** The packages that these programs name, with everything the packages need. */
function packagesOf(texts) {
  const byImport = new Map(Object.entries(lock.packages).flatMap(([name, p]) => p.imports.map((i) => [i, name])));
  const todo = texts.flatMap((t) => [...t.matchAll(IMPORTED)].map((m) => byImport.get(m[1]))), all = new Set();
  while (todo.length) {
    const name = todo.pop();
    if (!name || all.has(name)) continue;
    all.add(name);
    todo.push(...lock.packages[name].depends);
  }
  return [...all];
}

async function once(request, signal) {
  await prepare();
  const texts = request.kind === "interaction" ? [request.script, ...Object.values(request.systems).flatMap((s) => Object.values(s))]
    : Object.entries(request.files).filter(([n, t]) => n.endsWith(".py") && typeof t === "string").map(([, t]) => t);
  const packages = packagesOf(texts), wheels = packages.map((n) => lock.packages[n].file_name);
  await Promise.all(wheels.map((file) => {
    if (!inFrame.has(file)) {
      inFrame.set(file, read(new URL(file, home)).then((data) => post({ files: { [file]: data } }))
        .catch((e) => { inFrame.delete(file); throw e; }));
    }
    return inFrame.get(file);
  }));
  signal?.throwIfAborted();
  const id = ++number, keep = request.kind === "interaction" ? request.job : undefined;
  const failed = (stderr, timed_out) => ({ returncode: timed_out ? -1 : 1, stdout: "", stderr, timed_out, files: {} });
  const run = request.kind === "interaction"
    ? { interaction: { script: request.script, seconds: request.seconds, systems: request.systems }, packages, wheels }
    : { target: request.target, files: request.files, packages, wheels };
  let timer, stop;
  try {
    const m = await new Promise((resolve, reject) => {
      stop = () => reject(new DOMException("Stopped", "AbortError"));
      signal?.addEventListener("abort", stop, { once: true });
      open.set(id, (message) => {
        if (message.started) timer = setTimeout(() => resolve({ timeout: true }), request.seconds * SLOWER * 1000);
        else resolve(message);
      });
      post({ id, keep, run });
    });
    // If Python itself gives up (for example, for lack of memory), the program failed, and the model is told so. So did a program
    // that sent a message in place of its result.
    const result = request.kind === "interaction" ? m.result?.result : m.result;
    const bad = m.timeout ? failed("TIMEOUT", true) : m.broken ? failed(String(m.broken).slice(0, 2000), false)
      : Number.isInteger(result?.returncode) ? null : failed("The program ended without a result.", false);
    if (request.kind === "interaction") {
      return { result: bad ? { ...bad, ran: false, successful_run_calls: 0, interaction_receipt_valid: false } : result };
    }
    return bad || { returncode: result.returncode, stdout: String(result.stdout), stderr: String(result.stderr), timed_out: false, files: result.files || {} };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
    open.delete(id);
    post({ id, end: true, warm: true });
  }
}

/** One program, or one program of a participant with the systems that it uses. */
export async function runCode(request, signal) {
  if (running >= AT_ONCE) await new Promise((go) => queue.push(go));
  else running++;
  try { return await once(request, signal); } finally { if (queue.length) queue.shift()(); else running--; }
}

/** Ends the Python that was kept for the participants of a study. */
export const endStudy = (job) => { if (frame) post({ drop: job }); };
