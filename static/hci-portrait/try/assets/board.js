/* The activity graph as a picture: one block of squares for an activity, one square for a dimension of the codebook.
   It is drawn twice, once light for the paper and once dark for the AI. The dark one lies over the light one, from
   --split to --end across and from the top to --down. The graph runs from left to right, or from top to bottom on
   a narrow screen. */

export const el = (tag, props = {}, ...children) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k in e && typeof v !== "string") e[k] = v; else e.setAttribute(k === "className" ? "class" : k, v);
  }
  e.append(...children.filter((c) => c !== null && c !== undefined));
  return e;
};
const svg = (tag, props, ...children) => {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(props)) e.setAttribute(k, v);
  e.append(...children);
  return e;
};

/** A column for each step away from the start. An edge that skips columns gets a place of its own in each
    column between, shared by the edges of one activity, so that it does not run through other activities. */
export function layoutGraph(nodes) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const parentsOf = (n) => n.depends_on.filter((d) => byId.has(d));
  const depth = new Map();
  const depthOf = (id) => {
    if (!depth.has(id)) depth.set(id, Math.max(-1, ...parentsOf(byId.get(id)).map(depthOf)) + 1);
    return depth.get(id);
  };
  // an activity that builds on nothing stands just before the first activity that builds on it, not at the far left
  for (const n of nodes) {
    if (parentsOf(n).length) continue;
    const after = nodes.filter((m) => parentsOf(m).includes(n.id)).map((m) => depthOf(m.id));
    if (after.length) depth.set(n.id, Math.max(0, Math.min(...after) - 1));
  }
  const columns = [], before = new Map(), edges = [];
  const put = (key, col, from) => {
    if (!before.has(key)) { before.set(key, []); (columns[col] ||= []).push(key); }
    if (from !== undefined && !before.get(key).includes(from)) before.get(key).push(from);
  };
  for (const n of nodes) put(n.id, depthOf(n.id));
  for (const n of nodes) {
    for (const d of parentsOf(n)) {
      const keys = [d];
      for (let col = depthOf(d) + 1; col < depthOf(n.id); col++) {
        const key = `${d}>${col}`;
        put(key, col, keys.at(-1));
        keys.push(key);
      }
      put(n.id, depthOf(n.id), keys.at(-1));
      edges.push({ from: d, to: n.id, keys: [...keys, n.id] });
    }
  }
  const after = new Map([...before.keys()].map((k) => [k, []]));
  for (const [key, from] of before) for (const f of from) after.get(f).push(key);
  const row = new Map();
  const arrange = (column, neighbours) => {
    const mean = (k) => {
      const rows = neighbours.get(k).filter((x) => row.has(x)).map((x) => row.get(x));
      return rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : row.get(k) ?? 0;
    };
    // of two that are drawn to the same height, an edge that passes by goes above the activity: its name stands below its squares
    const order = column.map((k, at) => ({ k, at, m: mean(k), node: byId.has(k) ? 1 : 0 })).sort((a, b) => a.m - b.m || a.node - b.node || a.at - b.at).map((x) => x.k);
    column.splice(0, column.length, ...order);
    order.forEach((k, at) => row.set(k, at - (order.length - 1) / 2));
  };
  for (const column of columns) arrange(column, before);
  for (const column of [...columns].reverse()) arrange(column, after);
  for (const column of columns) arrange(column, before);
  const rows = Math.max(...columns.map((c) => c.length));
  const col = new Map(columns.flatMap((keys, c) => keys.map((k) => [k, c])));
  const place = (k) => ({ col: col.get(k), row: row.get(k) + (rows - 1) / 2 });
  return {
    columns: columns.length, rows, at: new Map(nodes.map((n) => [n.id, place(n.id)])), keys: columns,
    edges: edges.map(({ from, to, keys }) => ({ from, to, keys, points: keys.map(place) })),
  };
}

const STEP = 17, PER_ROW = 5;       // a square of 14 pixels and the space after it, before the board is made larger or smaller
const SMALLEST = 0.65;              // a long graph is drawn smaller, down to this part of the size, before the board scrolls
const SLOT = 20, GAP = 13;          // the room for an edge that passes by, and the room between two activities below each other

/** Where everything goes in a place of this size, in pixels. k makes the squares of a small graph larger and those of a
    long graph smaller; `scale` gives it, otherwise it follows from the room. `heights` says how high every activity is as
    it is drawn (squares, name, and state); without it, a usual height is taken. An activity is placed by the middle of
    its squares. `needs` is the height that the graph takes at this k. */
export function geometry(nodes, data, width, height, heights = null, scale = null) {
  const g = layoutGraph(nodes), byId = new Map(nodes.map((n) => [n.id, n]));
  const dims = (id) => data.dimensions[byId.get(id).activity_type].length, squares = (id, k) => Math.ceil(dims(id) / PER_ROW) * STEP * k;
  const tall = width < 1000 && 148 + (g.columns - 1) * 104 > width;
  if (tall) {
    // From top to bottom: the activities of a step share the width, and edges that pass by take less of it. A step
    // with more activities than fit side by side makes the sheet wider than the screen.
    const high = (id) => heights?.get(id) ?? squares(id, 1) + 88, space = (key) => (byId.has(key) ? 1 : 0.28), at = new Map();
    const wide = Math.max(width, ...g.keys.map((keys) => keys.reduce((sum, key) => sum + (byId.has(key) ? 124 : 34), 0)));
    let top = 44;
    for (const [level, keys] of g.keys.entries()) {
      const unit = wide / keys.reduce((sum, key) => sum + space(key), 0), most = Math.max(SLOT, ...keys.filter((key) => byId.has(key)).map(high));
      let x = 0;
      for (const key of keys) {
        const middle = x + space(key) * unit / 2;
        at.set(key, byId.has(key) ? { x: middle, y: top + squares(key, 1) / 2, in: top - 5, out: top + high(key) + 3, col: level } : { x: middle, y: top + most / 2 });
        x += space(key) * unit;
      }
      top += most + 38;        // with room for the edges to the next step
    }
    return {
      tall, k: 1, at: new Map(nodes.map((n) => [n.id, at.get(n.id)])), width: wide, height: top - 10, columns: g.columns,
      lines: g.edges.map(({ from, to, keys }) => ({
        from, to, points: keys.map((key, i) => [at.get(key).x, i === 0 ? at.get(key).out : i === keys.length - 1 ? at.get(key).in : at.get(key).y]),
      })),
    };
  }
  // a small graph is drawn larger, a long one smaller, so that the whole graph fits when it can
  const k = scale ?? Math.max(SMALLEST, Math.min(1.75, width / (148 + 130 * Math.max(1, g.columns - 1)), (height - 30) / g.rows / 128)), side = 74 * k;
  const W = Math.max(130 * k, Math.min(190 * k, (width - 2 * side) / Math.max(1, g.columns - 1)));
  const high = (id) => heights?.get(id) ?? squares(id, k) + 60 * k + 12;
  // how far something reaches up and down from its middle, which for an activity is the middle of its squares
  const up = (key) => (byId.has(key) ? squares(key, k) : SLOT * k) / 2;
  const down = (key) => (byId.has(key) ? high(key) - squares(key, k) / 2 : SLOT * k / 2);
  const apart = (a, b) => down(a) + GAP * k + up(b);
  // to begin with, what stands in a column stands close together around one line
  const y = new Map();
  for (const keys of g.keys) {
    const at = [0];
    for (let i = 1; i < keys.length; i++) at.push(at[i - 1] + apart(keys[i - 1], keys[i]));
    keys.forEach((key, i) => y.set(key, at[i] - (at[0] + at.at(-1)) / 2));
  }
  // Then the columns are moved in turn to where their edges are shortest (by the squares of the differences in height),
  // each keeping its order and the room that its activities need. An edge that passes by other columns pulls harder,
  // so it runs straight.
  const pulls = new Map([...y.keys()].map((key) => [key, new Map()]));
  for (const { keys } of g.edges) {
    keys.slice(1).forEach((b, i) => {
      const a = keys[i], pull = [1, 0.05, 1][(byId.has(a) ? 0 : 1) + (byId.has(b) ? 0 : 1)];
      pulls.get(a).set(b, pull);
      pulls.get(b).set(a, pull);
    });
  }
  const settle = (keys) => {
    const groups = [], room = [0];
    let moved = 0;
    keys.forEach((key, i) => {
      if (i) room.push(room[i - 1] + apart(keys[i - 1], key));
      let weight = 0.01, sum = 0.01 * y.get(key);
      for (const [other, pull] of pulls.get(key)) { weight += pull; sum += pull * y.get(other); }
      let group = { weight, sum: sum - weight * room[i], n: 1 };
      // neighbours that would come too close move together
      while (groups.length && groups.at(-1).sum / groups.at(-1).weight > group.sum / group.weight) {
        const last = groups.pop();
        group = { weight: last.weight + group.weight, sum: last.sum + group.sum, n: last.n + group.n };
      }
      groups.push(group);
    });
    let i = 0;
    for (const group of groups) {
      for (let n = 0; n < group.n; n++, i++) {
        const to = group.sum / group.weight + room[i];
        moved = Math.max(moved, Math.abs(to - y.get(keys[i])));
        y.set(keys[i], to);
      }
    }
    return moved;
  };
  for (let round = 0, moved = 1; round < 200 && moved > 0.02; round++) {
    moved = Math.max(...g.keys.map(settle), ...[...g.keys].reverse().map(settle));
  }
  // Small steps are then taken out. Activities that follow each other and stand nearly at one height are brought to one
  // height, the nearest first: the smaller group of such activities moves to the larger one, if its columns leave it room.
  const col = new Map(g.keys.flatMap((keys, c) => keys.map((key) => [key, c]))), spot = new Map(g.keys.flatMap((keys) => keys.map((key, i) => [key, [keys, i]])));
  const free = (key) => {        // how far up and down it can go, where the others in its column stand now
    const [keys, i] = spot.get(key);
    return [i ? y.get(keys[i - 1]) + apart(keys[i - 1], key) : -Infinity, i < keys.length - 1 ? y.get(keys[i + 1]) - apart(key, keys[i + 1]) : Infinity];
  };
  const near = 40 * k, step = ([a, b]) => Math.abs(y.get(a) - y.get(b));
  const group = new Map(nodes.map((n) => [n.id, [n.id]])), pairs = g.edges.filter(({ keys }) => keys.length === 2).map(({ from, to }) => [from, to]);
  const canMove = (keys, by) => keys.every((key) => { const [lo, hi] = free(key); return y.get(key) + by >= lo - 1e-6 && y.get(key) + by <= hi + 1e-6; });
  for (const left = new Set(pairs); ;) {
    const pair = [...left].filter((p) => group.get(p[0]) !== group.get(p[1]) && step(p) <= near).sort((p, q) => step(p) - step(q))[0];
    if (!pair) break;
    left.delete(pair);
    const [small, large] = group.get(pair[0]).length <= group.get(pair[1]).length ? pair : [pair[1], pair[0]];
    const move = [[small, large], [large, small]].find(([from, to]) => canMove(group.get(from), y.get(to) - y.get(from)));
    if (!move) continue;
    const [from, to] = move, by = y.get(to) - y.get(from), all = [...group.get(from), ...group.get(to)];
    for (const key of group.get(from)) y.set(key, y.get(key) + by);
    for (const key of all) group.set(key, all);
  }
  const nearest = (from, heights) => heights.filter((to) => Math.abs(to - from) <= near).sort((p, q) => Math.abs(p - from) - Math.abs(q - from))[0];
  const beside = (key) => [...pulls.get(key).keys()].filter((other) => byId.has(other));
  // Then an edge that passes by other columns runs level, as far as the columns leave room at one height: at the
  // height of an activity at its ends if that is near, otherwise in the middle of where it ran.
  const passing = new Map();
  for (const keys of g.keys) {
    for (const key of keys) if (!byId.has(key)) passing.set(key.slice(0, key.lastIndexOf(">")), [...(passing.get(key.slice(0, key.lastIndexOf(">"))) || []), key]);
  }
  for (const places of passing.values()) {
    for (let from = 0, to; from < places.length; from = to) {
      let [lo, hi] = free(places[from]);
      for (to = from + 1; to < places.length; to++) {
        const [a, b] = free(places[to]);
        if (Math.max(lo, a) > Math.min(hi, b) + 1e-6) break;
        [lo, hi] = [Math.max(lo, a), Math.min(hi, b)];
      }
      const run = places.slice(from, to), middle = Math.min(hi, Math.max(lo, run.reduce((sum, key) => sum + y.get(key), 0) / run.length));
      const ends = run.flatMap((key) => beside(key).map((other) => y.get(other))).filter((at) => at >= lo && at <= hi);
      for (const key of run) y.set(key, nearest(middle, ends) ?? middle);
    }
  }
  const top = Math.min(...[...y].map(([key, at]) => at - up(key))), needs = Math.max(...[...y].map(([key, at]) => at + down(key))) - top + 36;
  const all = { width: Math.max(width, 2 * side + (g.columns - 1) * W), height: Math.max(height, needs) };
  const left = (all.width - (g.columns - 1) * W) / 2, shift = (all.height - needs) / 2 + 18 - top;
  const x = (key) => left + col.get(key) * W, half = (id) => Math.min(PER_ROW, dims(id)) * STEP * k / 2 + 5;
  return {
    tall, k, needs, ...all, columns: g.columns, at: new Map(nodes.map((n) => [n.id, { x: x(n.id), y: y.get(n.id) + shift, col: col.get(n.id) }])),
    lines: g.edges.map(({ from, to, keys }) => ({
      from, to, points: keys.map((key, i) => [x(key) + (i === 0 ? half(from) : i === keys.length - 1 ? -half(to) - 3 : 0), y.get(key) + shift]),
    })),
  };
}

/** The corners of the curve through these points. */
export function curve(points, tall) {
  return points.slice(1).map(([x, y], i) => {
    const [px, py] = points[i];
    return tall ? [px, (py + y) / 2, x, (py + y) / 2, x, y] : [(px + x) / 2, py, (px + x) / 2, y, x, y];
  });
}

/** For every dimension: whether AI's output has a category on it ("coded"), or the dimension does not apply to the output
    ("none"), or it is not coded yet ("empty"). */
export function coded(ai) {
  const rows = new Map((ai?.rows || []).map((r) => [r.dimension, r]));
  return (id) => { const r = rows.get(id); return !r ? "empty" : r.not_applicable ? "none" : "coded"; };
}

const activityStatus = {
  waiting: "Not started", working: "In progress", written: "Written", complete: "Completed",
  failed: "Failed", skipped: "Skipped", unlabeled: "Not coded",
};

export class Board {
  constructor(place, data, open) {
    Object.assign(this, { place, data, open, nodes: [], marks: new Map(), labels: {} });      // labels: a short name for an activity, by id
    this.linking = null;      // { can(from, to), add(from, to), remove(from, to) } while the visitor may change the links by hand
    this.drawn = null;        // called after every drawing
    this.typeOf = new Map(data.types.map((t) => [t.id, t]));
    this.layers = ["human", "ai"].map((side) => {
      const layer = el("div", { className: `side side-${side}` });
      if (side === "ai") { layer.setAttribute("aria-hidden", "true"); layer.inert = true; }
      return layer;
    });
    this.word = el("p", { className: "board-word", hidden: true, "aria-hidden": "true" });      // what a drag or a click is going to do, beside the pointer
    this.sheet = el("div", { className: "sheet" }, ...this.layers, this.word);
    place.replaceChildren(this.sheet);
    // The board is drawn again when its place changes. The size with the borders is compared, which stays the same when a
    // scroll bar comes or goes. On a narrow screen the height of the place follows from the graph, so only the width counts.
    // Drawing changes the height of the place again (the strip under it): it waits for the next frame, because a browser
    // reports an error when the place changes while its changes are being delivered.
    const watch = new ResizeObserver(() => requestAnimationFrame(() => {
      if (!this.sheet.isConnected) { watch.disconnect(); return; }        // another board has taken this place
      if (!this.nodes.length || !place.offsetWidth) return;
      if (place.offsetWidth !== this.room?.[0] || (!this.tall && place.offsetHeight !== this.room?.[1])) this.draw(this.nodes);
    }));
    watch.observe(place);
  }

  draw(nodes) {
    const focused = this.layers[0].querySelector(".node:focus-visible")?.dataset.id;
    this.nodes = nodes;
    const { place } = this, size = (heights, k) => geometry(nodes, this.data, place.clientWidth, place.clientHeight, heights, k);
    place.classList.toggle("can-link", Boolean(this.linking));
    this.say(null);
    this.rest = null;      // where the pointer is first seen on a line after this drawing
    document.body.classList.toggle("is-tall", size().tall);
    // the activities are drawn first, to see how high each one is, and then put in their places
    const drawn = this.layers.map(() => nodes.map((n) => this.block(n)));
    // Only the light layer takes focus. Its outline also has to show through the dark part of the graph.
    drawn[0].forEach((button, i) => {
      const copy = drawn[1][i];
      button.addEventListener("focus", () => copy.classList.toggle("is-focused", button.matches(":focus-visible")));
      button.addEventListener("blur", () => copy.classList.remove("is-focused"));
    });
    this.layers[0].replaceChildren(...drawn[0]);
    const measured = (k) => {
      place.style.setProperty("--k", k);
      return size(new Map(drawn[0].map((b) => [b.dataset.id, b.offsetHeight])), k);
    };
    let found = measured(size().k);        // the class may have changed the room
    // a graph that is too high for its place is drawn smaller, as long as it stays readable
    for (let round = 0; round < 5 && !found.tall && found.k > SMALLEST && place.clientHeight && found.needs > place.clientHeight; round++) {
      found = measured(Math.max(SMALLEST, found.k * Math.min(0.98, place.clientHeight / found.needs)));
    }
    const { tall, k, width, height, lines, at } = Object.assign(this, found);
    this.sheet.style.width = `${width}px`;
    this.sheet.style.height = `${height}px`;
    this.room = [place.offsetWidth, place.offsetHeight];
    for (const [i, layer] of this.layers.entries()) {
      nodes.forEach((n, j) => {
        const p = at.get(n.id), rows = Math.ceil(this.data.dimensions[n.activity_type].length / PER_ROW);
        drawn[i][j].style.left = `${p.x}px`;
        drawn[i][j].style.top = `${p.y - (rows * STEP * k) / 2}px`;
      });
      const edges = lines.map(({ from, to, points }) => svg("path", {
        d: `M${points[0].join(" ")}${curve(points, tall).map((c) => ` C${c.join(" ")}`).join("")}`, "data-from": from, "data-to": to,
      }));
      // While the links may be changed, every line ends in an arrowhead, which shows what builds on what, and a wide line
      // that is not seen lies on it: a click on that one takes the link away.
      const more = i === 0 && this.linking ? lines.flatMap(({ from, to, points }, j) => {
        const [x, y] = points.at(-1), head = svg("path", { d: tall ? `M${x - 5} ${y - 7}L${x} ${y}L${x + 5} ${y - 7}` : `M${x - 7} ${y - 5}L${x} ${y}L${x - 7} ${y + 5}`, class: "head" });
        const hit = svg("path", { d: edges[j].getAttribute("d"), class: "hit", "data-from": from, "data-to": to });
        const pick = (on) => { for (const p of [edges[j], head]) p.classList.toggle("is-picked", on); };
        // A line answers to a mouse or a pen that moves on it. A finger that touches it does nothing: a line is too thin
        // to be meant. And a mouse that lies still where the board has just been drawn under it has not pointed at the line.
        let by = "", lit = false;
        const over = (e) => {
          by = e.pointerType;
          this.rest ??= [e.clientX, e.clientY];
          if (by === "touch" || this.place.classList.contains("is-linking") || (!lit && Math.hypot(e.clientX - this.rest[0], e.clientY - this.rest[1]) < 4)) return;
          lit = true;
          pick(true);
          this.say("Click to remove this link", e);
        };
        hit.addEventListener("pointerenter", over);
        hit.addEventListener("pointermove", over);
        hit.addEventListener("pointerdown", (e) => { by = e.pointerType; });
        hit.addEventListener("pointerleave", () => { lit = false; pick(false); this.say(null); });
        hit.addEventListener("click", () => { if (by !== "touch") this.linking?.remove(from, to); });
        return [head, hit];
      }) : [];
      layer.replaceChildren(svg("svg", { width, height, "aria-hidden": "true" }, ...edges, ...more), ...drawn[i]);
    }
    for (const [id, mark] of this.marks) this.mark(id, mark);
    if (focused) drawn[0].find((b) => b.dataset.id === focused)?.focus();
    this.drawn?.();
  }

  block(n) {
    const t = this.typeOf.get(n.activity_type), label = this.labels[n.id];
    const b = el("button", { type: "button", className: `node g-${t.group}`, "data-id": n.id },
      el("span", { className: "tiles" }, ...this.data.dimensions[n.activity_type].map(() => el("i")), el("span", { className: "knob" })),
      el("span", { className: "node-name" }, el("span", {}, t.name, label ? el("i", {}, ` (${label})`) : null)), el("span", { className: "node-state" }),
      el("span", { className: "visually-hidden" }, ` ${n.name}`));
    b.addEventListener("click", () => { this.say(null); if (this.dragged) this.dragged = false; else this.open(n.id); });
    b.addEventListener("pointerdown", (e) => this.reach(e, n.id, b));
    // What the authors did shows at once beside a mouse or a pen. Not while a link is drawn, and not over the words that say
    // why a link could not be made.
    const calm = () => !this.place.classList.contains("is-linking") && (this.word.hidden || !this.word.classList.contains("is-refused"));
    const describe = (e) => { if (e.pointerType !== "touch" && calm()) this.say(n.name, e); };
    b.addEventListener("pointerenter", describe);
    b.addEventListener("pointermove", describe);
    b.addEventListener("pointerleave", () => { if (calm()) this.say(null); });
    return b;
  }

  /** A link drawn by hand, with a mouse or a pen: from the activity where it goes down to the activity where it is let go.
      The second one then builds on the first. */
  reach(e, from, block) {
    if (!this.linking?.open() || e.button !== 0 || e.pointerType === "touch") return;      // only before the work starts
    const layer = this.layers[0], blocks = () => [...layer.querySelectorAll(".node")];
    const under = (ev) => document.elementsFromPoint(ev.clientX, ev.clientY).map((x) => x.closest(".side-human .node")).find((x) => x && x !== block)?.dataset.id;
    const name = (id) => { const n = this.nodes.find((m) => m.id === id); return this.typeOf.get(n.activity_type).name + (this.labels[id] ? ` (${this.labels[id]})` : ""); };
    let line = null, refused = "";
    const move = (ev) => {
      if (!line) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 8) return;
        line = svg("path", { class: "reach" });
        layer.querySelector("svg").append(line);
        this.dragged = true;
        this.place.classList.add("is-linking");
        block.classList.add("is-from");
        for (const b of blocks()) { const p = this.linking.plan(from, b.dataset.id); b.classList.toggle("can-link", Boolean(p && !p.there && !p.turned)); }
      }
      const r = this.sheet.getBoundingClientRect(), knob = block.querySelector(".knob").getBoundingClientRect(), to = under(ev), x = ev.clientX - r.left, y = ev.clientY - r.top;
      const p = knob.width ? { x: knob.left + knob.width / 2 - r.left, y: knob.top + knob.height / 2 - r.top } : this.at.get(from);
      const far = Math.hypot(x - p.x, y - p.y) || 1, [ux, uy] = [(x - p.x) / far, (y - p.y) / far];
      // the arrowhead is where the mouse is: the activity there is to build on the one where the drag began
      const wing = (side) => `${x - 9 * ux + side * 5 * uy} ${y - 9 * uy - side * 5 * ux}`;
      line.setAttribute("d", `M${p.x} ${p.y}L${x} ${y}M${wing(1)}L${x} ${y}L${wing(-1)}`);
      for (const b of blocks()) b.classList.toggle("is-to", b.dataset.id === to && b.classList.contains("can-link"));
      const link = to ? this.linking.plan(from, to) : null, against = Boolean(link && link.from !== from);
      refused = !link ? "" : against ? `${name(to)} cannot build on ${name(from)}, because ${name(from)} already builds on ${name(to)}${link.turned ? " through other activities" : ""}`
        : link.there ? `${name(to)} builds on ${name(from)} already` : "";
      line.classList.toggle("is-refused", Boolean(refused));
      this.say(!link ? `Drop it on the activity that builds on ${name(from)}` : refused || `${name(to)} will build on ${name(from)}`, ev, Boolean(refused));
    };
    const end = (ev) => {
      for (const name of ["pointermove", "pointerup", "pointercancel"]) document.removeEventListener(name, name === "pointermove" ? move : end);
      if (!line) return;
      line.remove();
      this.say(null);
      this.place.classList.remove("is-linking");
      for (const b of blocks()) b.classList.remove("can-link", "is-to", "is-from");
      setTimeout(() => { this.dragged = false; }, 60);      // the click that follows the drag has passed by then
      const to = ev.type === "pointerup" ? under(ev) : null;
      if (to && refused) { this.say(refused, ev, true); this.fading = setTimeout(() => this.say(null), 2800); }      // why nothing happened stays for a moment
      else if (to) this.linking?.add(from, to);
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", end);
    document.addEventListener("pointercancel", end);
  }
  blocks(id) { return this.layers.map((l) => l.querySelector(`.node[data-id="${id}"]`)).filter(Boolean); }

  /** A few words beside the pointer, or none. */
  say(text, at = null, refused = false) {
    const { word, sheet } = this;
    clearTimeout(this.fading);
    word.hidden = !text;
    if (!text) return;
    word.textContent = text;
    word.classList.toggle("is-refused", refused);
    const r = sheet.getBoundingClientRect(), x = at.clientX - r.left, y = at.clientY - r.top;
    word.style.left = `${Math.max(8, Math.min(x + 14, r.width - word.offsetWidth - 8))}px`;
    word.style.top = `${y - word.offsetHeight - 16 < 4 ? y + 24 : y - word.offsetHeight - 16}px`;
  }

  /** What is known about an activity: { labels: { human, ai }, state, text } */
  mark(id, mark) {
    this.marks.set(id, mark);
    const n = this.nodes.find((m) => m.id === id), t = this.typeOf.get(n.activity_type);
    const of = coded(mark.labels?.ai), kinds = this.data.dimensions[n.activity_type].map((d) => of(d.id));
    // A completed activity may have no extra note about code or participants.
    const status = mark.state === "complete" || !mark.text ? activityStatus[mark.state ?? "waiting"] : "";
    const name = [`${t.name}${this.labels[id] ? ` (${this.labels[id]})` : ""}`, n.name, status, mark.text]
      .filter(Boolean).map((s) => s.replace(/[.\s]+$/, "")).join(". ") + ".";
    for (const b of this.blocks(id)) {
      b.querySelectorAll(".tiles i").forEach((tile, i) => {
        if (tile.className !== kinds[i]) { tile.style.transitionDelay = `${i * 45}ms`; tile.className = kinds[i]; }
      });
      b.classList.toggle("is-working", mark.state === "working");
      b.classList.toggle("is-written", mark.state === "written");
      b.classList.toggle("is-failed", mark.state === "failed" || mark.state === "skipped");
      b.classList.toggle("is-complete", mark.state === "complete");
      b.querySelector(".node-state").textContent = mark.text || "";
      b.setAttribute("aria-label", name);
    }
    for (const layer of this.layers) {
      for (const p of layer.querySelectorAll(`path[data-to="${id}"]:not(.hit)`)) p.classList.toggle("is-live", mark.state === "working");
    }
  }

  /** Where the dark side lies, as parts of the width and the height. */
  cover(from, to, down = 1) {
    for (const [name, part] of [["--split", from], ["--end", to], ["--down", down]]) this.place.style.setProperty(name, `${100 * part}%`);
  }
  /** The dark side follows the work of the AI through the graph, step by step. */
  advance(done) {
    const steps = new Map();
    for (const [id, { col }] of this.at) {
      const c = steps.get(col) || [0, 0];
      c[0] += done.has(id) ? 1 : 0;
      c[1]++;
      steps.set(col, c);
    }
    const part = [...steps.values()].reduce((sum, [n, all]) => sum + n / all, 0) / Math.max(1, steps.size);
    if (this.tall) this.cover(0, 1, part); else this.cover(0, part);
  }
  /** Brings an activity into view if the board is larger than its place. */
  look(id) {
    const { x, y } = this.at.get(id), { place } = this;
    place.scrollTo({ left: x - place.clientWidth / 2, top: y - place.clientHeight * 0.4, behavior: "smooth" });
  }

  /** At the result the dark side lies over the whole graph: AI has gone through all of it. The paper and AI stand side
      by side where they are compared, in the panel of an activity. */
  coverAll() {
    this.cover(0, 1);
  }
}
