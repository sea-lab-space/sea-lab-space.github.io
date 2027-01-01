/* Reads a paper in the browser: its text for the pipeline, and its pages for the eye. */

/** Returns { text, doc }. doc is null if the file has no pages. */
export async function readPaper(file) {
  if (!(file.type === "application/pdf" || /\.pdf$/i.test(file.name))) return { text: await file.text(), doc: null };
  const pdfjs = await import("./pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("./pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, disableFontFace: true, verbosity: 0 }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const { items } = await (await doc.getPage(i)).getTextContent();
    pages.push(items.map((x) => (x.str ?? "") + (x.hasEOL ? "\n" : "")).join(""));
  }
  return { text: pages.join("\n\n"), doc };
}

/** The pages of a paper from one picture that holds them all small, `across` in a row: what dealPages needs of a document.
    The example comes with such a picture, because its paper is not part of the site. */
export async function picturedPages(url, count, across) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The pages could not be loaded (${response.status}).`);
  const sheet = await createImageBitmap(await response.blob()), w = sheet.width / across, h = sheet.height / Math.ceil(count / across);
  return {
    numPages: count,
    getPage: async (i) => ({
      getViewport: ({ scale }) => ({ width: w * scale, height: h * scale }),
      render({ canvas }) {
        const pen = canvas.getContext("2d");
        pen.imageSmoothingQuality = "high";
        pen.drawImage(sheet, ((i - 1) % across) * w, Math.floor((i - 1) / across) * h, w, h, 0, 0, canvas.width, canvas.height);
        return { promise: Promise.resolve() };
      },
    }),
  };
}

/** Resize the existing sheets, without reloading the PDF or replaying the deal. */
function fitPages(place, { width, height }) {
  const n = place.childElementCount, ratio = Number(place.style.getPropertyValue("--ratio"));
  if (!n || !width || !height) return;
  for (let w = 220; w >= 2; w -= 2) {
    const gap = Math.min(10, Math.floor(w / 3));
    const across = Math.floor((width + gap) / (w + gap));
    if (!across || Math.ceil(n / across) * (w * ratio + gap) - gap > height) continue;
    place.style.setProperty("--page", `${w}px`);
    place.style.gap = `${gap}px`;
    return w;
  }
}
const drawings = new WeakMap();      // place -> how its pages are drawn, and the page width that they were drawn for
const watchPages = new ResizeObserver((entries) => {
  for (const { target, contentRect } of entries) {
    const w = fitPages(target, contentRect), drawing = drawings.get(target);
    if (!drawing) continue;
    clearTimeout(drawing.soon);      // pages that have grown are drawn again once the window keeps its size, or they would be blurred
    if (w > 1.2 * drawing.width) drawing.soon = setTimeout(() => drawing.draw(w), 250);
  }
});

/** Deals the pages onto the table, one after the other, and then draws what is on them. */
export async function dealPages(doc, place, text) {
  const n = Math.min(60, doc ? doc.numPages : Math.max(1, Math.ceil(text.length / 4500)));
  let ratio = 11 / 8.5;
  if (doc) { const v = (await doc.getPage(1)).getViewport({ scale: 1 }); ratio = v.height / v.width; }
  place.style.setProperty("--ratio", ratio);
  const sheets = Array.from({ length: n }, (_, i) => {
    const s = document.createElement("div");
    s.className = "page";
    s.style.setProperty("--i", i);
    s.style.setProperty("--turn", `${((i * 37) % 23) - 11}deg`);
    return s;
  });
  clearTimeout(drawings.get(place)?.soon);
  drawings.delete(place);
  place.replaceChildren(...sheets);
  const w = fitPages(place, place.getBoundingClientRect()) || 34;
  watchPages.observe(place);
  if (!doc) {
    sheets.forEach((s, i) => { s.classList.add("is-text"); s.textContent = text.slice(i * 4500, i * 4500 + 1500); });
    return;
  }
  const drawing = { width: w, draw };
  drawings.set(place, drawing);
  await draw(w);
  async function draw(w) {
    const again = drawing.width !== w;
    drawing.width = w;
    for (let i = 0; i < n; i++) {
      if (!place.isConnected || sheets[i].parentNode !== place || drawing.width !== w) return;
      try {
        const page = await doc.getPage(i + 1), scale = (w * Math.min(2, devicePixelRatio || 1)) / page.getViewport({ scale: 1 }).width;
        const viewport = page.getViewport({ scale }), canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvas, viewport }).promise;
        if (again) canvas.style.animation = "none";
        sheets[i].replaceChildren(canvas);
      } catch { /* the sheet stays white, or as it was */ }
    }
  }
}
