/* The picture to keep and to share: the portrait, light for the paper and dark for the AI. */
import { coded, curve, geometry } from "./board.js";

const INK = "#16181d", PAPER = "#faf9f4", W = 1600, H = 900;
const COLOR = { A: "#6e9fc1", B: "#7ea56f", C: "#c89a49", D: "#9b7ab3", E: "#c77e7e", F: "#8a8a8a" };

/** A colour between two, as "#rrggbb" in and "rgb()" out: `part` of the first on the second. */
const mix = (a, b, part) => {
  const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), [x, y] = [rgb(a), rgb(b)];
  return `rgb(${x.map((v, i) => Math.round(v * part + y[i] * (1 - part))).join(",")})`;
};

function wrap(ctx, text, width, most) {
  const lines = [""];
  for (const word of text.split(/\s+/)) {
    const next = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (ctx.measureText(next).width <= width || !lines.at(-1)) lines[lines.length - 1] = next;
    else if (lines.length === most) { lines[most - 1] = `${lines[most - 1].replace(/[,.;:]?$/, "")} …`; break; } else lines.push(word);
  }
  return lines;
}

function paint(ctx, { board, data, title, line, by }, front, back) {
  ctx.fillStyle = back;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = front;
  ctx.textAlign = "center";
  ctx.font = "132px Anton";
  ctx.fillText("ARE YOU DOOMED BY AI?", W / 2, 162);
  ctx.font = "700 27px 'Nunito Sans', sans-serif";
  wrap(ctx, title, 1240, 2).forEach((line, i) => ctx.fillText(line, W / 2, 216 + i * 36));

  // the graph from left to right, whatever it looks like on the screen, scaled into the middle
  const { k } = geometry(board.nodes, data, 1480, 450), step = 17 * k;
  const font = 12.5 * (1 + (k - 1) * 0.6), bold = `800 ${font}px 'Nunito Sans', sans-serif`, slanted = `italic 600 ${font * 0.96}px 'Nunito Sans', sans-serif`;
  // under every activity its name and, if it has one, its short name
  const texts = new Map(board.nodes.map((n) => {
    const rows = Math.ceil(data.dimensions[n.activity_type].length / 5), label = board.labels[n.id], out = [];
    ctx.font = bold;
    for (const line of wrap(ctx, board.typeOf.get(n.activity_type).name, 116 * k, 3)) out.push([bold, line]);
    ctx.font = slanted;
    if (label) for (const line of wrap(ctx, `(${label})`, 122 * k, 3)) out.push([slanted, line]);
    return [n.id, { rows, lines: out, high: rows * step + 4 + out.length * font * 1.2 + 6 }];
  }));
  const { at, lines } = geometry(board.nodes, data, 1480, 450, new Map([...texts].map(([id, t]) => [id, t.high]))), places = [...at.values()];
  const heights = lines.flatMap((l) => l.points.map(([, y]) => y));
  const x0 = Math.min(...places.map((p) => p.x)) - 64 * k, x1 = Math.max(...places.map((p) => p.x)) + 64 * k;
  const y0 = Math.min(...places.map((p) => p.y - 34 * k), ...heights) - 4;
  const y1 = Math.max(...board.nodes.map((n) => at.get(n.id).y - texts.get(n.id).rows * step / 2 + texts.get(n.id).high), ...heights) + 4;
  const room = { y: 270, w: W - 100, h: 462 }, scale = Math.min(room.w / (x1 - x0), room.h / (y1 - y0), 1.4);
  ctx.save();
  ctx.translate(W / 2 - scale * (x0 + x1) / 2, room.y + room.h / 2 - scale * (y0 + y1) / 2);
  ctx.scale(scale, scale);
  ctx.strokeStyle = mix(front, back, 0.45);      // opaque, so that lines that share a stretch do not look darker there
  ctx.lineWidth = 1.2;
  for (const { points } of lines) {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const c of curve(points, false)) ctx.bezierCurveTo(...c);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  for (const n of board.nodes) {
    const t = board.typeOf.get(n.activity_type), { x, y } = at.get(n.id), dims = data.dimensions[n.activity_type], { rows, lines: text } = texts.get(n.id);
    const of = coded(board.marks.get(n.id)?.labels?.ai);
    dims.forEach((d, i) => {
      const size = 14 * k, tx = x - (5 * step - 3 * k) / 2 + (i % 5) * step, ty = y - (rows * step - 3 * k) / 2 + Math.floor(i / 5) * step, kind = of(d.id);
      if (kind === "coded") { ctx.fillStyle = COLOR[t.group]; ctx.fillRect(tx, ty, size, size); return; }
      ctx.strokeStyle = front;
      ctx.lineWidth = 1.3;
      ctx.globalAlpha = 0.28;
      ctx.strokeRect(tx + 0.7, ty + 0.7, size - 1.4, size - 1.4);
      ctx.globalAlpha = 1;
    });
    text.forEach(([style, line], i) => {
      ctx.font = style;
      const half = ctx.measureText(line).width / 2 + 4, ty = y + rows * step / 2 + 4 + font + i * font * 1.2;      // no edge runs through a name
      ctx.fillStyle = back;
      ctx.fillRect(x - half, ty - font, 2 * half, font * 1.25);
      ctx.fillStyle = front;
      ctx.fillText(line, x, ty);
    });
  }
  ctx.restore();

  ctx.fillStyle = front;
  let size = 62;      // what AI did in this run, in one line: smaller if the line is long
  do ctx.font = `${size}px Anton`; while (ctx.measureText(line).width > 1440 && --size > 30);
  ctx.fillText(line, W / 2, 806);
  ctx.font = "600 21px 'Nunito Sans', sans-serif";
  ctx.fillText(`One run by ${by || "AI"}, coded with the HCI-Portrait codebook.${data.address ? ` ${data.address}` : ""}`, W / 2, 850);      // by: the model and the condition
}

/** The picture as a PNG. */
export async function savePicture(given) {
  await Promise.all([document.fonts.load("132px Anton"), document.fonts.load("700 27px 'Nunito Sans'"), document.fonts.load("600 21px 'Nunito Sans'"), document.fonts.load("800 12px 'Nunito Sans'"), document.fonts.load("italic 600 12px 'Nunito Sans'")]);
  const canvas = document.createElement("canvas");
  canvas.width = W * 2;
  canvas.height = H * 2;
  const ctx = canvas.getContext("2d");
  ctx.scale(2, 2);
  paint(ctx, given, INK, PAPER);
  ctx.save();
  ctx.beginPath();
  ctx.rect(W / 2, 0, W / 2, H);
  ctx.clip();
  paint(ctx, given, PAPER, INK);
  ctx.restore();
  return new Promise((go) => canvas.toBlob(go, "image/png"));
}
