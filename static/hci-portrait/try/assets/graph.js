/* Changes to the activity graph before the work starts: what a person who reviews a drafted graph does in the paper.
   The pipeline expects the activities numbered n1, n2, ... in an order in which each builds only on earlier ones
   (validate_graph in the released prepare.py), so every change ends with inOrder(). */

/** The activities that one activity can build on without a circle: all others that do not build on it, directly or not. */
export function canBuildOn(nodes, id) {
  const later = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const n of nodes) {
      if (!later.has(n.id) && n.depends_on.some((d) => later.has(d))) { later.add(n.id); grew = true; }
    }
  }
  return nodes.filter((n) => !later.has(n.id));
}

/** True if `to` can build on `from` without a circle, and does not do so yet. */
export function canLink(nodes, from, to) {
  return from !== to && canBuildOn(nodes, to).some((n) => n.id === from) && !nodes.find((n) => n.id === to).depends_on.includes(from);
}

/** The link that joining two activities makes: { from, to }, where `to` builds on `from`. It runs from the first to the
    second, as it was drawn, unless only the other way round makes no circle (`turned`). `there` if they are linked already. */
export function plan(nodes, first, second) {
  if (first === second) return null;
  const on = (id) => nodes.find((n) => n.id === id).depends_on;
  if (on(second).includes(first)) return { from: first, to: second, there: true };
  if (on(first).includes(second)) return { from: second, to: first, there: true };
  return canLink(nodes, first, second) ? { from: first, to: second } : { from: second, to: first, turned: true };
}

/** The graph with one more link: `to` builds on `from`, and works directly with its material if `hard`. */
export function linked(nodes, from, to, hard = false) {
  return nodes.map((n) => (n.id === to ? { ...n, depends_on: [...n.depends_on, from], hard_depends_on: [...(n.hard_depends_on || []), ...(hard ? [from] : [])] } : n));
}

/** The graph without the link from `from` to `to`. */
export function unlinked(nodes, from, to) {
  const rest = (ids) => (ids || []).filter((d) => d !== from);
  return nodes.map((n) => (n.id === to ? { ...n, depends_on: rest(n.depends_on), hard_depends_on: rest(n.hard_depends_on) } : n));
}

/** A short fingerprint of a text. */
function digest(text) {
  let a = 0x811c9dc5, b = 0x2f62a7d3;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ text.charCodeAt(i), 0x5bd1e995) >>> 0;
    b ^= b >>> 15;
  }
  return a.toString(36) + "." + b.toString(36);
}

/** What the answers about each activity depend on, as fingerprints. The pipeline asks the model the same questions when
    these are the same, and a question that was asked before is answered from what the page keeps, without a new call.
    `prep`: the passages and the brief of the activity, and the labels of the paper's output. `redo`: AI's output under
    the condition, its conversion, and its labels, which under AI-Alone also depend on what AI did before it. */
export function marks(nodes, condition) {
  const by = new Map(nodes.map((n) => [n.id, n])), prep = new Map(), redo = new Map();
  for (const n of nodes) {      // in the order of the graph, so that what an activity builds on comes before it
    prep.set(n.id, digest(JSON.stringify([n.id, n.activity_type, n.name, n.depends_on.map((d) => [d, by.get(d)?.activity_type, by.get(d)?.name])])));
    redo.set(n.id, digest(JSON.stringify([condition, prep.get(n.id), [...(n.hard_depends_on || [])].sort(), condition === "ai-alone" ? n.depends_on.map((d) => redo.get(d) || "") : []])));
  }
  return { prep, redo };
}

/** The graph without one activity, and without the links to it. */
export function without(nodes, id) {
  const rest = (ids) => ids.filter((d) => d !== id);
  return nodes.filter((n) => n.id !== id).map((n) => ({ ...n, depends_on: rest(n.depends_on), hard_depends_on: rest(n.hard_depends_on) }));
}

/** The activities in an order in which each comes after those it builds on, numbered n1, n2, ... An activity stays
    where it is in the list, unless something that it builds on comes later: that one moves up to stand before it.
    Throws if the activities build on each other in a circle. */
export function inOrder(nodes) {
  const known = new Set(nodes.map((n) => n.id));
  const list = nodes.map((n) => ({ ...n, depends_on: [...new Set(n.depends_on)].filter((d) => known.has(d) && d !== n.id) }));
  const state = new Map(), done = [];
  const place = (n) => {
    if (state.get(n.id) === "placed") return;
    if (state.get(n.id) === "open") throw new Error("The activities build on each other in a circle.");
    state.set(n.id, "open");
    for (const d of list) if (n.depends_on.includes(d.id)) place(d);
    state.set(n.id, "placed");
    done.push(n);
  };
  for (const n of list) place(n);
  const number = new Map(done.map((n, i) => [n.id, i + 1]));
  const ids = (some) => some.map((d) => number.get(d)).sort((x, y) => x - y).map((k) => `n${k}`);
  return done.map((n) => ({
    id: `n${number.get(n.id)}`, activity_type: n.activity_type, name: n.name,
    depends_on: ids(n.depends_on), hard_depends_on: ids((n.hard_depends_on || []).filter((d) => n.depends_on.includes(d))),
  }));
}
