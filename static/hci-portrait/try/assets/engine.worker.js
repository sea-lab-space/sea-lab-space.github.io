/* Python in a worker of its own, running the released pipeline (engine/package.zip). No AI-written code runs here. */
import { loadPyodide } from "./pyodide/pyodide.mjs";

const web = (async () => {
  const [py, files] = await Promise.all([
    loadPyodide({ indexURL: new URL("./pyodide/", import.meta.url).href }),
    fetch(new URL("./engine/package.zip", import.meta.url)).then((r) => { if (!r.ok) throw new Error(`package.zip ${r.status}`); return r.arrayBuffer(); }),
  ]);
  py.unpackArchive(files, "zip", { extractDir: "/pkg" });
  py.runPython("import sys; sys.path.insert(0, '/pkg')");
  return py.pyimport("web");
})();

onmessage = async ({ data: { id, name, given } }) => {
  try {
    let value = (await web)[name](...given);
    if (value?.toJs) { const copy = value.toJs(); value.destroy(); value = copy; }
    postMessage({ id, value });
  } catch (e) {
    postMessage({ id, error: String(e.message || e).trim().split("\n").pop() });
  }
};
