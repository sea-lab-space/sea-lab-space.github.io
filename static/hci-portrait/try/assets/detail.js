/* One activity, side by side: what the paper says and what the AI wrote, and on AI's side the categories of the codebook
   for what it wrote. Everything that comes from a model is set as text, never as HTML. */
import { el } from "./board.js";

/* ---- Formulas, as far as research outputs use them */

const SIGNS = { __proto__: null,
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ",
  sigma: "σ", tau: "τ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", lt: "<", gt: ">", approx: "≈", sim: "∼", equiv: "≡", propto: "∝", ll: "≪", gg: "≫", pm: "±", times: "×", cdot: "·", div: "÷",
  ast: "∗", infty: "∞", partial: "∂", sum: "∑", prod: "∏", in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", cup: "∪", cap: "∩", to: "→", rightarrow: "→", leftarrow: "←",
  leftrightarrow: "↔", Rightarrow: "⇒", Leftrightarrow: "⇔", uparrow: "↑", downarrow: "↓", ldots: "…", dots: "…", cdots: "⋯", mid: "|", vert: "|", ell: "ℓ", quad: " ", qquad: " ",
  langle: "⟨", rangle: "⟩", dagger: "†", ddagger: "‡", emptyset: "∅", parallel: "∥", perp: "⊥", prec: "≺", forall: "∀" };
const OVER = { __proto__: null, bar: "\u0304", overline: "\u0304", hat: "\u0302", widehat: "\u0302", tilde: "\u0303" };      // the mark follows its letter
const FONTS = new Set(["text", "textit", "textbf", "textrm", "mathrm", "mathit", "mathbf", "mathsf", "mathbb", "mathcal", "boldsymbol", "operatorname"]);
const NAMES = new Set(["log", "ln", "exp", "max", "min", "sin", "cos", "tan", "lim", "arg", "det", "Pr"]);

/** A formula as text: the sign for every command that stands for one, and what is raised or lowered set so. Null for a formula
    with a command that is not listed above, which is then shown as it was written. */
function formula(tex) {
  let i = 0, known = true;
  const text = (parts) => parts.map((p) => (typeof p === "string" ? p : p.textContent)).join("");
  const bracketed = (parts) => (/[^\p{L}\p{N}.]/u.test(text(parts).trim()) ? ["(", ...parts, ")"] : parts);
  const run = (end) => {
    const parts = [];
    while (i < tex.length && tex[i] !== end) parts.push(...piece());
    i++;
    return parts;
  };
  const argument = () => {      // what a command, ^ or _ applies to: {…}, or the next command or character
    while (tex[i] === " ") i++;
    return i < tex.length ? piece() : [];
  };
  function piece() {
    const c = tex[i++];
    if (c === "{") return run("}");
    if (c === "^" || c === "_") return [el(c === "^" ? "sup" : "sub", {}, ...argument())];
    if (c === "~") return [" "];
    if (c !== "\\") return [c];
    const name = /^(?:[A-Za-z]+|[^]?)/.exec(tex.slice(i))[0];
    i += name.length;
    if (SIGNS[name] !== undefined) return [SIGNS[name]];
    if (FONTS.has(name)) return argument();
    if (OVER[name] !== undefined) return [...argument(), OVER[name]];
    if (/^[dt]?frac$/.test(name)) { const over = bracketed(argument()), under = bracketed(argument()); return [...over, "/", ...under]; }
    if (name === "sqrt") return ["√", ...bracketed(argument())];
    if (NAMES.has(name)) return [name];
    if (/^(?:left|right|displaystyle|limits|!)$/.test(name)) return [];
    if (/^[,;: \\]$/.test(name)) return [" "];
    if (/^[%$&#_{}|]$/.test(name)) return [name];
    known = false;
    return [];
  }
  const parts = run();
  // neighbouring characters become one piece of text
  return known ? parts.reduce((all, p) => (typeof p === "string" && typeof all.at(-1) === "string" ? [...all.slice(0, -1), all.at(-1) + p] : [...all, p]), []) : null;
}

/* ---- Markdown, as far as research outputs use it */

/* A formula stands between dollar signs and is shown without them. As in pandoc, the first sign is followed and the last one is
   preceded by something other than a space, and no digit follows the last one, so that "$20 and $30" stays as it is. Nor does a
   formula begin after a letter or a digit ("5$, or 10$"). */
function inline(text) {
  const parts = [], rule = /(\*\*|__)(?=\S)(.+?)(?<=\S)\1|(?<![\w*])([*_])(?=\S)(.+?)(?<=\S)\3(?![\w*])|`([^`]+)`|\[([^\]]+)\]\([^)\s]+\)|\$\$\s*([^$]+?)\s*\$\$|(?<![\\$\w])\$(?=[^\s$])([^$]*?[^\s$\\])\$(?![\d$])/g;
  let at = 0;
  for (const m of text.matchAll(rule)) {
    if (m.index > at) parts.push(text.slice(at, m.index));
    if (m[2] !== undefined) parts.push(el("strong", {}, ...inline(m[2])));
    else if (m[4] !== undefined) parts.push(el("em", {}, ...inline(m[4])));
    else if (m[5] !== undefined) parts.push(el("code", {}, m[5]));
    else if (m[6] !== undefined) parts.push(m[6]);
    else parts.push(...(formula(m[7] ?? m[8]) || [m[0]]));
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

export function markdown(text) {
  const out = [], lines = text.split("\n");
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    let m;
    if (!line.trim()) i++;
    else if ((m = line.match(/^\s{0,3}(```|~~~)/))) {
      const code = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(m[1]); i++) code.push(lines[i]);
      i++;
      out.push(el("pre", {}, code.join("\n")));
    } else if ((m = line.match(/^\s{0,3}(#{1,6})\s+(.*)/))) {
      out.push(el(m[1].length < 3 ? "h4" : "h5", {}, ...inline(m[2].replace(/\s#+$/, ""))));
      i++;
    } else if (/^\s*\|.*\|\s*$/.test(line)) {
      const rows = [];
      for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) {
        const cells = lines[i].trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
        if (!cells.every((c) => /^:?-+:?$/.test(c))) rows.push(cells);
      }
      out.push(el("div", { className: "table" }, el("table", {}, ...rows.map((cells, r) => el("tr", {}, ...cells.map((c) => el(r ? "td" : "th", {}, ...inline(c))))))));
    } else if (/^\s*(?:[-*+]|\d{1,3}[.)])\s+/.test(line)) {
      const list = el(/^\s*\d/.test(line) ? "ol" : "ul");
      for (; i < lines.length && (m = lines[i].match(/^(\s*)(?:[-*+]|\d{1,3}[.)])\s+(.*)/)); i++) {
        const li = el("li", {}, ...inline(m[2]));
        li.style.marginLeft = `${Math.min(4, Math.floor(m[1].length / 2)) * 16}px`;
        list.append(li);
      }
      out.push(list);
    } else if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) i++;
    else {
      const paragraph = [];
      for (; i < lines.length && lines[i].trim() && !/^\s{0,3}(?:#{1,6}\s|```|~~~|\|)|^\s*(?:[-*+]|\d{1,3}[.)])\s+/.test(lines[i]); i++) paragraph.push(lines[i].trim().replace(/^>\s?/, ""));
      if (!paragraph.length) { paragraph.push(lines[i].trim()); i++; }
      out.push(el("p", {}, ...inline(paragraph.join(" "))));
    }
  }
  return out;
}

const byKeyboard = (click) => click.detail === 0;      // a click that came from a key and not from a pointer
let pressed = "";      // the button of a panel's head that the keyboard has just pressed, by its name
// While another recording comes, these buttons do nothing for the pointer (style.css, .is-switching), and so for a key.
const step = (name, sign, go) => el("button", { type: "button", className: "line-btn", "aria-label": name, onclick: (e) => {
  if (document.body.classList.contains("is-switching")) return;
  pressed = byKeyboard(e) ? name : "";
  go();
} }, sign);

const called = (button) => button.getAttribute("aria-label") || button.textContent;      // a button of a panel's head, by its name
// The controls of a panel's body that are found again in its new content: by their side, their kind and their words, since
// the two excerpts both say “Show all”. Numbers apart: "28 simulated participants" and "120 simulated participants" are one control.
const KINDS = [".rest button", ".fold > summary"], worded = (control) => control.textContent.replace(/\d+/g, "#");
const inside = (control) => (control.matches("summary") ? control.parentElement.parentElement : control).closest(".fold");      // the fold that it lies in

// A panel's line for screen readers. It stays when the panel is filled anew, so that what changes in it is read out: the
// page behind an open panel is not.
const lines = new WeakMap();
const line = (dialog) => lines.get(dialog) || lines.set(dialog, el("p", { className: "visually-hidden", role: "status" })).get(dialog);
export function say(dialog, text) { if (dialog.open) line(dialog).textContent = text; }

/** Fills a panel anew. The choice or the button of the head that the keyboard is on keeps the focus, so that it can be pressed (again).
    stay: the panel is drawn again after the visitor saved a task brief. It stays where it was, so that the line that says so
    is next to the button that was pressed, and the keyboard stays on that button. */
function fill(dialog, parts, stay = false) {
  const top = dialog.scrollTop, editing = stay && Boolean(dialog.querySelector(".brief-editor")?.contains(document.activeElement));
  // A visitor may have tabbed to the other group, or to a button of the head, while the new recording loaded.
  // Read the current focus immediately before replacing the controls.
  const group = dialog.querySelector(".models input:focus")?.name, at = dialog.querySelector("nav button:focus-visible");
  const button = pressed || (at ? called(at) : "");
  // During a recording change the user can tab past the selectors, into the body of the panel.
  const on = dialog.querySelector(":focus-visible"), body = on && !on.closest("nav, .models") ? on : null;
  const kind = body && !inside(body) && KINDS.find((k) => body.matches(k));
  const again = kind && { all: (body.closest(".half-human") ? ".half-human " : body.closest(".half-ai") ? ".half-ai " : "") + kind, words: worded(body) };
  if (!dialog.open) line(dialog).textContent = "";
  dialog.replaceChildren(...parts.filter(Boolean), line(dialog));      // a part that is not there is left out: replaceChildren() would write null out as a word
  if (!dialog.open) dialog.showModal();
  else if (group) dialog.querySelector(`.models input[name="${group}"]:checked`)?.focus({ preventScroll: true });
  else if (button) [...dialog.querySelectorAll("nav button")].find((b) => called(b) === button)?.focus({ preventScroll: true });
  pressed = "";
  if (stay && dialog.querySelector(".brief-editor")) {
    if (editing) dialog.querySelector(".brief-editor button[type=submit]").focus({ preventScroll: true });
    dialog.scrollTop = top;
    dialog.querySelector(".brief-editor .said").scrollIntoView({ block: "nearest" });
  } else if (body && !button) {
    // The new content may not have this control (a shorter text has no Show all). Keep the keyboard in the panel.
    const target = (again && [...dialog.querySelectorAll(again.all)].find((x) => !inside(x) && worded(x) === again.words))
      || dialog.querySelector(".models input:checked") || dialog.querySelector("nav button");
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center", inline: "nearest" });
  } else dialog.scrollTop = 0;
}

/* ---- what the codebook says about AI's output */

function why(row, spans) {
  const quote = (id) => (spans[id] || "").replace(/^\s*(?:[-*+]|\d+[.)]|#+)\s+/, "").replace(/^"|"$/g, "").slice(0, 600);
  // A1 is the first passage of the output and R1 the first of what came with it; a word such as "Passage" before it is not said twice
  const named = row.rationale.replace(/\b([AR])0*(\d+)\b/g, (_, kind, n) => `${kind === "A" ? "passage" : "input"} ${n}`)
    .replace(/\b(passages?|spans?|inputs?)\s+(passage|input) (\d+)/gi, (_, first, kind, n) => `${/^[A-Z]/.test(first) ? kind[0].toUpperCase() + kind.slice(1) : kind} ${n}`);
  return el("div", { className: "why" }, el("p", {}, named || "The model gave no reason."),
    ...row.evidence.slice(0, 4).map((id) => el("blockquote", {}, ...inline(quote(id)))));
}

/** The dimensions of the codebook for this kind of activity, each with the category of AI's output, folded under AI's
    heading. A row opens to the question of the dimension, the reason for the category, and the passages it rests on.
    The passages of the paper have no categories: they are shown as they are. */
function codes(dims, ai, codebook, group, other) {
  const find = (labels, id) => labels?.rows.find((r) => r.dimension === id);
  return fold("How the codebook describes this output", el("p", { className: "small" }, "AI chose these categories, and it can be wrong. Click a row for its reasons."),
    el("div", { className: `codes g-${group}` }, ...dims.filter((d) => find(ai, d.id)).map((d) => {
      const a = find(ai, d.id), o = find(other?.labels, d.id);
      // under the category, what AI's output fell into in the visitor's run under the other condition, where that was another category
      const earlier = o && o.category !== a.category ? el("small", {}, `${other.name}: ${o.label}`) : null;
      return el("details", { className: `code-row${a.not_applicable ? " is-none" : ""}` },
        el("summary", {}, el("span", { className: "dim" }, d.name), el("span", { className: "cat" }, a.label, earlier)),
        el("p", { className: "dim-question" }, d.question, " ", el("a", { href: `${codebook}-${d.id}`, target: "_blank", rel: "noopener" }, "Codebook")),
        why(a, ai.spans || {}));
    })));
}

const ABOUT = 200, WORTH = 80;      // words
// where a sentence ends, but not after an abbreviation such as "et al." or "Fig." or after a single capital letter
const SENTENCE_END = /(?<!\b(?:al|vs|cf|Fig|Figs|Eq|Eqs|No|Nos|pp?|e\.g|i\.e|approx|[A-Z]))[.?!][”’"')\]]*(?=\s|$)/;
const wordsIn = (node) => {
  let n = 0;
  for (const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT); texts.nextNode();) n += (texts.currentNode.data.match(/\S+/g) || []).length;
  return n;
};

/** The text of one side. At first only its beginning shows, up to the end of the sentence that reaches about ABOUT words, then
    "[…]" and a button for the whole text, as the paper shows its matched example (Appendix B.4). Both sides are cut by the same
    rule, so that a long text does not look like more than a short one. In a table the beginning ends with a row, and in a block
    of code with a line. A text that would have fewer than WORTH words left out is shown whole. make() builds the blocks of the
    whole text. */
function beginning(make) {
  const whole = () => {
    const all = el("div", { className: "prose" }, ...make());
    all.normalize();
    return all;
  };
  const prose = whole(), texts = document.createTreeWalker(prose, NodeFilter.SHOW_TEXT), rest = document.createRange();
  if (wordsIn(prose) < ABOUT + WORTH) return prose;
  let node, from, seen = 0;
  while ((node = texts.nextNode())) {
    const here = [...node.data.matchAll(/\S+/g)];
    if (seen + here.length >= ABOUT) { from = here[ABOUT - seen - 1].index; break; }
    seen += here.length;
  }
  if (node.parentElement.closest("h4, h5")) {      // a heading does not end the beginning: the text under it follows
    do node = texts.nextNode(); while (node?.parentElement.closest("h4, h5"));
    if (!node) return prose;
    from = 0;
  }
  const row = node.parentElement.closest("tr"), code = node.parentElement.closest("pre"), block = node.parentElement.closest("p, li") || node.parentElement;
  if (row) rest.setStartAfter(row);
  else if (code) rest.setStart(node, node.data.indexOf("\n", from) < 0 ? node.data.length : node.data.indexOf("\n", from));
  else {
    for (; ; from = 0) {      // the sentence may end in a later piece of the same paragraph or item
      const end = SENTENCE_END.exec(node.data.slice(from));
      if (end) { rest.setStart(node, from + end.index + end[0].length); break; }
      node = texts.nextNode();
      if (!node || !block.contains(node)) { rest.setStartAfter(block); break; }
    }
  }
  rest.setEnd(prose, prose.childNodes.length);
  if (wordsIn(rest.cloneContents()) < WORTH) return prose;
  rest.deleteContents();
  prose.append(el("p", { className: "rest" }, "[…] ", el("button", { type: "button", className: "text-btn", onclick: (e) => {
    const all = whole();
    prose.replaceWith(all);
    if (byKeyboard(e)) { all.tabIndex = -1; all.focus({ preventScroll: true }); }      // the button is gone: the keyboard goes on from the text
  } }, "Show all")));
  return prose;
}

/** A passage with bullet points, as a paragraph, a list, and a paragraph for what follows the list. The passage does not say
    where its last point ends. If the points before it all have the same number of sentences, the last one has as many, and
    the rest of the passage is a paragraph again; otherwise the rest stays in the last point. No word is left out or added. */
function points(text) {
  const [lead, ...items] = text.split(/(?:^|\s+)•\s+/);
  const ends = (t) => { const at = []; for (let from = 0, m; (m = SENTENCE_END.exec(t.slice(from)));) at.push(from += m.index + m[0].length); return at; };
  const counts = items.slice(0, -1).map((t) => ends(t).length), last = items.at(-1), cut = ends(last);
  let after = "";
  if (counts.length > 1 && counts[0] > 0 && counts.every((n) => n === counts[0]) && cut.length > counts[0]) {
    after = last.slice(cut[counts[0] - 1]).trim();
    items[items.length - 1] = last.slice(0, cut[counts[0] - 1]);
  }
  return [lead.trim() ? el("p", {}, lead.trim()) : null, el("ul", {}, ...items.map((t) => el("li", {}, t.trim()))), after ? el("p", {}, after) : null].filter(Boolean);
}

/** The passages of the paper, as the blocks of its side. A passage is a paragraph. Passages that are rows of a table, with
    " | " between their cells, are shown as one table, and a passage with bullet points as a list, as the paper has them. */
function passages(spans) {
  const out = [];
  for (let i = 0; i < spans.length;) {
    if (spans[i].includes(" | ")) {
      const rows = [];
      for (; i < spans.length && spans[i].includes(" | "); i++) rows.push(spans[i].split(" | "));
      const width = Math.max(...rows.map((cells) => cells.length));
      // a row with fewer cells starts later: in the paper, the cell before it runs over several rows
      out.push(el("div", { className: "table" }, el("table", {}, ...rows.map((cells) => el("tr", {}, ...[...Array(width - cells.length).fill(""), ...cells].map((c) => el("td", {}, c)))))));
    } else if (/(?:^|\s)•\s/.test(spans[i])) out.push(...points(spans[i++]));
    else out.push(el("p", {}, spans[i++]));
  }
  return out;
}

function fold(title, ...content) { return el("details", { className: "fold" }, el("summary", {}, title), ...content); }
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** What the simulated records of an activity are: participants, the periods of fieldwork, or the episodes of an autoethnography. */
export const recordWord = (records) => (!records.length ? "" : records[0].name.startsWith("period") ? "field-note period" : records[0].name.startsWith("episode") ? "episode" : "participant");

function process(v) {
  const out = [];
  if (v.records.length) {
    const people = new Map(v.people.map((p) => [p.id, p.recruitment_line]));
    const word = recordWord(v.records);
    out.push(fold(`${count(v.records.length, `simulated ${word}`)}`, el("p", { className: "small" }, "Simulated data, generated by AI. No human participants took part." + (v.limited ? ` ${v.limited}` : "")),
      ...v.records.map((r) => fold(people.get(r.name) ? `${r.name}: ${people.get(r.name)}` : r.name.replace("_", " "), el("div", { className: "prose" }, ...markdown(r.text))))));
  }
  if (Object.keys(v.code).length) {
    out.push(fold("The code it wrote", ...Object.entries(v.code).map(([name, text]) => fold(name, el("pre", {}, text))), v.stdout ? fold("What the code printed", el("pre", {}, v.stdout)) : null));
  }
  return out;
}

/** The abstract of the paper and the abstract that AI wrote for what it did in this run, side by side. Where the example has
    recordings of several models, the row that chooses among them (app.js, models) is the first thing on AI's side. */
export function showAbstracts(dialog, { paper, own, ai, models = null }) {
  fill(dialog, [
    el("header", { className: "detail-head is-plain" },
      el("div", {}, el("h2", { id: "detail-name" }, "Abstract"), el("p", {}, "AI wrote its abstract from what it wrote for the activities of this run.")),
      el("nav", {}, el("button", { type: "button", className: "line-btn", onclick: () => dialog.close() }, "Close"))),
    el("div", { className: "halves-head" }, el("h3", {}, paper), el("h3", {}, "AI")),
    el("div", { className: "halves" },
      el("div", { className: "half half-human" }, el("div", { className: "prose" }, own ? el("p", {}, own) : el("p", { className: "small" }, "The abstract could not be read from the text of the paper."))),
      el("div", { className: "half half-ai" }, models, el("div", { className: "prose" }, ...markdown(ai))))]);
}

/** What one simulated participant said. An interview is a list of turns, "**Researcher:** …" and "**P01:** …", as the
    pipeline writes it: these are shown as a conversation. Both speakers are AI, and the names say so. Any other record
    is shown as its text. Before it stands the profile that AI wrote for this participant when it recruited them, as it
    wrote it (owner, 28 December 2026). `go` leads to the participant before or after this one. */
export function showPerson(dialog, { type, record, line, profile = "", go }) {
  const body = record.text.replace(/^##[^\n]*\n(?:\([^\n]*\)\n)?/, "").trim();
  const parts = body.split(/\n\n(?=\*\*[^*\n]{1,40}:\*\*)/).map((p) => /^\*\*([^*\n]{1,40}):\*\*\s*([\s\S]*)$/.exec(p));
  const talk = parts.length > 1 && parts.every(Boolean);
  fill(dialog, [
    el("header", { className: `detail-head g-${type.group}` },
      el("div", {}, el("h2", { id: "person-name" }, record.name.replace("_", " ")), line ? el("p", {}, line) : null),
      el("nav", { "aria-label": "Participants" },
        step("Previous participant", "←", () => go(-1)), step("Next participant", "→", () => go(1)),
        el("button", { type: "button", className: "line-btn", onclick: () => dialog.close() }, "Close"))),
    el("p", { className: "person-note" }, `${type.name}. Simulated data, generated by AI. No human participants took part.`),
    profile ? el("p", { className: "person-profile" }, profile) : null,
    talk ? el("div", { className: "talk" }, ...parts.map(([, who, said]) => el("div", { className: `turn ${who === "Researcher" ? "turn-asks" : "turn-answers"}` },
      el("b", {}, who === "Researcher" ? "AI as the researcher" : `AI as ${who}`), el("div", { className: "prose" }, ...markdown(said)))))
      : el("div", { className: "prose person-text" }, ...markdown(body))]);
}

/** Fills the dialog for one activity. */
/** At the review before the work: the task brief of an activity, in the two parts that the model drafted. The visitor can
    change them. What the pipeline's check found in the brief stands above them. */
function briefEditor({ brief, flags, said, save }) {
  const task = el("textarea", { rows: 9, name: "task" }, brief.task || ""), background = el("textarea", { rows: 7, name: "background" }, brief.background || "");
  // The line beside the button. A screen reader hears it from the line of the panel (say), which stays when the panel is drawn again.
  const status = el("p", { className: "small said" }, said || "");
  const tell = (words) => { status.textContent = words; say(status.closest("dialog"), words); };
  return el("form", { className: "editor brief-editor", onsubmit: async (e) => {
    e.preventDefault();
    tell("Saving …");
    try { await save(task.value.trim(), background.value.trim()); } catch (x) { tell(`The brief could not be saved. ${x.message}`); }
  } },
    el("h4", {}, "The task brief that AI gets"),
    el("p", { className: "small" }, "A model drafted it from your paper. Change it where it gives away what your paper found."),
    flags.length ? el("ul", { className: "flags" }, ...flags.map((f) => el("li", {}, `These words are also in your paper's text about this activity: “${f}”.`))) : null,
    el("label", { className: "field" }, "Task", task), el("label", { className: "field" }, "Background", background),
    el("p", { className: "row" }, el("button", { type: "submit", className: "go" }, "Save this brief"), status));
}

export function showDetail(dialog, { paper, label, node, type, dims, view, labels, state, error, codebook, go, again, other = null, models = null, review = null }) {
  if (!labels.ai?.rows.length) other = null;      // the run under the other condition is shown next to a result, not in place of one
  const text = view?.section || view?.output || "";
  const trouble = state === "failed" ? `AI could not finish this activity. ${error} “Try again” lets AI finish it and the activities that were skipped because of it. The other activities stay as they are.`
    : state === "skipped" ? "AI skipped this activity because an earlier one that it builds on failed." : "";
  const closing = () => dialog.close();
  fill(dialog, [
    el("header", { className: `detail-head g-${type.group}` },
      el("div", {}, el("h2", { id: "detail-name" }, type.name, label ? el("i", {}, ` (${label})`) : null), el("p", {}, node.name)),
      el("nav", { "aria-label": "Activities" },
        step("Previous activity", "←", () => go(-1)), step("Next activity", "→", () => go(1)),
        el("button", { type: "button", className: "line-btn", onclick: closing }, "Close"))),
    el("div", { className: "halves-head" }, el("h3", {}, paper), el("h3", {}, "AI", other ? el("small", {}, other.now) : null)),
    el("div", { className: "halves" },
      el("div", { className: "half half-human" }, beginning(() => (view?.human.length
        ? passages(view.human) : [el("p", { className: "small" }, view ? "AI found no passage about this activity that is in your paper word for word." : "AI is still looking for the passages about this activity.")]))),
      el("div", { className: "half half-ai" },
        models,
        review ? briefEditor(review) : null,
        trouble ? el("div", { className: "trouble" }, el("p", {}, trouble), state === "failed" ? el("button", { type: "button", className: "go", onclick: () => { closing(); again(); } }, "Try again") : null) : null,
        ...(view ? process(view) : []),
        labels.ai?.rows.length ? codes(dims, labels.ai, codebook, type.group, other) : null,
        beginning(() => (text ? markdown(text) : trouble || review ? [] : [el("p", { className: "small" }, "AI has not written this yet.")]))))], Boolean(review?.said));
}
