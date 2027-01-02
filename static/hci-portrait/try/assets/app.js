/* Are you doomed by AI? What the visitor sees, from the question to the picture. */
import { Board, el } from "./board.js";
import { recordWord, say, showAbstracts, showDetail, showPerson } from "./detail.js";
import { warmUp } from "./engine.js";
import { canLink, inOrder, linked, marks, plan, unlinked, without } from "./graph.js";
import { dollars, IN_EXAMPLE, IN_PAPER, PROVIDERS } from "./models.js";
import { dealPages, picturedPages, readPaper } from "./pages.js";
import { savePicture } from "./poster.js";
import { Run } from "./run.js";
import * as store from "./store.js";

const $ = (id) => document.getElementById(id);
const all = (selector) => [...document.querySelectorAll(selector)];
// Keep a failed initial download from leaving a file picker that does nothing.
async function loadData() {
  for (;;) {
    try {
      const response = await fetch(new URL("./data.json", import.meta.url));
      if (!response.ok) throw new Error("Page data unavailable");
      return await response.json();
    } catch {
      const offer = document.querySelector(".side-human .offer"), original = [...offer.childNodes];
      const retry = el("button", { type: "button", className: "go" }, "Try again");
      offer.replaceChildren(el("p", { role: "alert", className: "trouble" }, "This page could not finish loading. Check your connection and try again."), retry);
      await new Promise((go) => retry.addEventListener("click", go, { once: true }));
      offer.replaceChildren(...original);
    }
  }
}
const data = await loadData();
const typeOf = new Map(data.types.map((t) => [t.id, t]));
const still = matchMedia("(prefers-reduced-motion: reduce)").matches, byTouch = matchMedia("(hover: none)").matches;
const pause = (ms) => new Promise((go) => setTimeout(go, ms));

let paper = null;      // { name, text, doc }
let run = null, board = null, clock = null;
let graph = null, shown = null;
let skipping = false;    // a recorded example is being skipped to its result
// The papers of the example (data.json). Each has its recordings: the same paper, redone by one model each. One paper is
// shown, and one of its recordings. `folder` is where its files are under example/, `pages` what its picture of the pages holds.
const papers = data.papers || (data.example ? [{ folder: "", short: "", pages: [24, 6], recordings: Array.isArray(data.example) ? data.example : [{ file: "example.json", label: "" }] }] : []);
let sample = 0;          // the paper of the example whose recordings the page has
let turning = null;      // the paper that was chosen with the introduction and is on its way: the row shows it
let recordings = papers[0]?.recordings || [];
// More than three recordings that come in pairs, each model under the same two conditions: the row has two parts, the models
// and the two conditions, and a recording is chosen by one of each (models, below; style.css, models-two). Recording i is
// that of model i >> 1 under condition i % 2.
const paired = (list) => list.length > 3 && list.length % 2 === 0 && list.every((r, i) => r.under && r.under === list[i % 2].under && r.model === list[i - i % 2].model);
let pairs = paired(recordings);
let chosen = 0;          // the recording that is shown
let switching = false;   // at the result, one recording is taking the place of another
let wanted = null;       // the choice that came during such a change: it is carried out when the change is done (of several, the last)
let ready = Promise.resolve();      // settled when the recording that was chosen with the introduction is loaded
let asked = 0;           // the choices made with the introduction, counted: only the last one is carried out
let opening = false;     // "Show the activity graph" was pressed: the recording that plays is settled
let opened = null;       // what the panel shows: the id of an activity, or "abstracts"
let entered = Boolean(window.history.state?.inside);      // the browser's history holds a step of this page, so that Back leads to its first page

let visit = 0;           // ignore a late answer after the visitor has left or chosen another paper
let forwardView = null;  // in this tab only. Browser history never gets the paper, model answers or key.

function stage(name, stay = false) {
  if (name !== "done") $("spoken").textContent = "";
  if (name !== "ask") forwardView = null;
  document.body.dataset.stage = name;
  $("ask").hidden = name !== "ask";
  $("key-stage").hidden = name !== "key" && name !== "read";
  $("key-form").hidden = name !== "key" || Boolean(run?.example);
  $("example-intro").hidden = name !== "key" || !run?.example;
  if (name === "key") keptNote();
  $("reading").hidden = name !== "read";
  $("board-stage").hidden = !["graph", "run", "done"].includes(name);
  for (const dock of ["start", "run", "done"]) $(`dock-${dock}`).hidden = dock !== { graph: "start" }[name] && dock !== name;
  if (!stay) scrollTo(0, 0);
  if (name !== "ask" && !entered) {      // from here, the browser's Back leads to the first page and not away from the site
    window.history.replaceState({ first: true }, "");
    window.history.pushState({ inside: true }, "");
    entered = true;
  }
}

/* ---- 1. the question: a dark copy over the right part, and the border between them follows the pointer */

const ask = $("ask"), light = ask.querySelector(".side-human");
function darkCopy() {
  ask.querySelector(".side-ai")?.remove();
  const copy = light.cloneNode(true);
  copy.className = "side side-ai";
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  copy.querySelectorAll("h1").forEach((h) => h.replaceWith(el("div", { className: "question" }, ...h.cloneNode(true).childNodes)));
  ask.append(copy);
  showFocus();
}
/** Only the light side takes the focus. Its frame also has to show on the dark copy, which lies over the right part. */
function showFocus() {
  const parts = (side) => [...(side?.querySelectorAll("a, button") || [])], at = parts(light).findIndex((b) => b.matches(":focus-visible"));
  parts(ask.querySelector(".side-ai")).forEach((b, i) => b.classList.toggle("is-focused", i === at));      // there is no dark copy at the very beginning
}
light.addEventListener("focusin", showFocus);
light.addEventListener("focusout", showFocus);
let split = 50, aim = 50, held = null;
function follow() {
  if (document.body.dataset.stage === "ask") {
    const to = held ?? aim;
    split += (to - split) * 0.12;
    if (Math.abs(to - split) < 0.05) split = to;
    ask.style.setProperty("--split", `${split}%`);
  }
  requestAnimationFrame(follow);
}
if (!still) {
  addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") aim = 20 + 60 * (e.clientX / innerWidth); });
  if (byTouch) setInterval(() => { aim = 50 + 22 * Math.sin(Date.now() / 1900); }, 60);
}
requestAnimationFrame(follow);

/* ---- the paper */

let dragged = 0;
addEventListener("dragenter", (e) => { e.preventDefault(); dragged++; if (document.body.dataset.stage === "ask") { held = 0; document.body.classList.add("is-over"); } });
addEventListener("dragover", (e) => e.preventDefault());
function dragEnd() { dragged = 0; held = null; document.body.classList.remove("is-over"); }
addEventListener("dragleave", (e) => { e.preventDefault(); if (--dragged <= 0) dragEnd(); });
addEventListener("drop", (e) => { e.preventDefault(); dragEnd(); if (document.body.dataset.stage === "ask") open(e.dataTransfer.files[0]); });
$("file").addEventListener("change", (e) => { open(e.target.files[0]); e.target.value = ""; });

const invitation = light.querySelector(".offer > p").textContent;
function notice(text = invitation, trouble = false) {
  for (const p of all(".offer > p:first-of-type")) {
    p.textContent = text;
    p.classList.toggle("trouble", trouble);
  }
}

async function open(file) {
  if (!file) return;
  const turn = ++visit;
  if (!/\.(pdf|txt|md|markdown)$/i.test(file.name) && !/^(application\/pdf$|text\/)/.test(file.type)) return notice(`${file.name} is not a PDF or a text file.`, true);
  notice(`Opening ${file.name} …`);
  try {
    const { text, doc } = await readPaper(file);
    if (visit !== turn) return;
    if (text.replace(/\s/g, "").length < 2000) return notice(`${file.name} has too little text to work with.${doc ? " A scanned PDF has no text." : ""}`, true);
    paper = { name: file.name, text, doc };
  } catch (e) {
    if (visit === turn) notice(`${file.name} could not be read. ${e.message || ""}`, true);
    return;
  }
  warmUp();      // not before the paper is read: Python is a large download, and the part that reads a PDF would have to wait for it
  showPaper();
}

function showPaper() {
  notice();
  showPages();
  $("key").value = "";
  fillKeyForm();
  stage("key");
  dealPages(paper.doc, $("pages"), paper.text);
  if (!byTouch) $("key").focus({ preventScroll: true });
}

function showPages() {
  $("file-name").textContent = paper.name + (paper.doc ? `, ${many(paper.doc.numPages, "page")}` : "");
  $("file-name").title = $("file-name").textContent;
}

/* ---- what it costs. Tokens of input and output that one activity took in the study, in the 4,220 outputs that Gemini 3.1
   Pro and Claude produced through the API (production_v1): for each kind of activity, the larger of the models' means
   (the low end) and of their 90th percentiles (the high end). An interview study is long because every turn sends the
   conversation so far, and the number of participants is the model's choice. Passages, brief, conversion, and labels
   come on top, from the runs with Gemini 2.5 Flash. Prompt caching, which makes repeated input cheaper, is left out. */

const USE = {
  low: { text: [10800, 6400], code: [10900, 37000], study: [139400, 65500], interview: [1681000, 208700] },
  high: { text: [26200, 10200], code: [21600, 61000], study: [343300, 166900], interview: [3377700, 331100] },
};
const STUDY = new Set(["survey_data_collection", "controlled_experiment_design", "participatory_codesign", "evaluation_with_users", "ethnographic_field_study", "autoethnographic_methodology"]);
const CODE = new Set(["system_tool_implementation", "algorithm_model_development", "statistical_quantitative_analysis"]);
const TYPICAL = [...Array(7).fill("gap_problem_identification"), ...Array(2).fill("system_tool_implementation"), "evaluation_with_users", "interview_qualitative_study"];

const paperTokens = () => paper.text.length / 3.8;
/** Tokens for the activities in parts: { type, prep, redo }. prep is finding its passages and writing its brief; redo is
    AI's output, its conversion, and the labels of AI's output. A part that an earlier run on this paper did already is
    left out, because its answers are kept. */
function tokens(parts, end, reading) {
  let input = reading ? paperTokens() + 3000 : 0, output = reading ? 8000 : 0;     // the graph
  const more = end === "high" ? 1.5 : 1;
  for (const { type: t, prep, redo } of parts) {
    const [i, o] = USE[end][t === "interview_qualitative_study" ? "interview" : STUDY.has(t) ? "study" : CODE.has(t) ? "code" : "text"];
    if (prep) { input += 2 * (paperTokens() + 1200); output += more * (9000 + 5000); }
    if (redo) { input += i + 2500 + 8300; output += o + more * 8200; }
  }
  return [input, output];
}
const whole = (types) => types.map((type) => ({ type, prep: true, redo: true }));
const money = (x) => (x < 10 ? `$${Math.max(0.01, x).toFixed(2)}` : `$${Math.round(x)}`);
function range(provider, model, parts, reading = false) {
  const low = dollars(provider, model, ...tokens(parts, "low", reading));
  return low === null ? null : { low, high: dollars(provider, model, ...tokens(parts, "high", reading)) };
}
// without an upper end, because a study with many participants can cost far more than usual
const atLeast = (r) => `${r.low < 1 ? money(r.low) : `$${Math.round(r.low)}`} or more`;

/* ---- 2. the key */

$("providers").append(...Object.entries(PROVIDERS).map(([id, p], i) => el("label", { className: "chip" },
  el("input", { type: "radio", name: "provider", value: id, checked: i === 0 }), el("span", {}, p.name))));
const provider = () => document.querySelector("input[name=provider]:checked").value;

// A model that neither the study nor the example used comes with a caution (page.html). Of such a model that we have run
// ourselves, the note says what we saw.
const CAUTION = $("model-note").textContent;
const SEEN = { "gemini-4-neon": "In our test, this model sometimes returned empty replies and did not finish every activity." };
function fillKeyForm() {
  const p = PROVIDERS[provider()], previous = $("model").value;
  $("model").replaceChildren(...Object.keys(p.models).map((m) => {
    const name = m.split("/").pop();
    return el("option", { value: m }, `${name}, ${atLeast(range(provider(), m, whole(TYPICAL), true))}${IN_PAPER.has(name) ? ", used in our study" : ""}`);
  }));
  if (Object.hasOwn(p.models, previous)) $("model").value = previous;
  priceOfReading();
}
function priceOfReading() {
  $("model-value").textContent = $("model").selectedOptions[0]?.textContent || "";
  const name = $("model").value.split("/").pop();
  $("model-note").hidden = IN_PAPER.has(name) || IN_EXAMPLE.has(name);      // only for a model that neither the study nor the example used
  $("model-note").textContent = SEEN[name] || CAUTION;
  // Hidden references in aria-describedby are still spoken.
  $("model").setAttribute("aria-describedby", $("model-note").hidden ? "cost-note" : "cost-note model-note");
  $("read-price").textContent = `Reading costs about ${money(dollars(provider(), $("model").value, paperTokens() + 1500, 8000))}. You see the estimated price of the rest before it starts.`;
}
$("providers").addEventListener("change", () => { $("key").value = ""; fillKeyForm(); });
$("model").addEventListener("change", priceOfReading);

const showHelp = (on) => $("key-help-button").setAttribute("aria-expanded", on);      // how the key is handled
$("key-help-button").addEventListener("click", () => showHelp($("key-help-button").getAttribute("aria-expanded") !== "true"));
document.addEventListener("click", (e) => { if (!e.target.closest(".asks-key")) showHelp(false); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") showHelp(false); });

/** Above "Read my paper": the run that this browser keeps, which reading a paper removes. A finished run can be downloaded. */
async function keptNote() {
  const note = $("kept-note");
  note.hidden = true;
  const last = run?.example ? null : await store.saved();
  if (!last?.graph || document.body.dataset.stage !== "key") return;
  note.textContent = `This browser keeps only one run. Reading this paper will remove “${(last.title || last.name).slice(0, 60)}”.${last.finished ? " To keep it, open it again and choose “Download everything” first." : ""}`;
  note.hidden = false;
}

$("key-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const key = $("key").value.trim();
  if (!key) { $("key").value = ""; return $("key").reportValidity(); }
  const turn = ++visit;
  const selected = { paper, provider: provider(), model: $("model").value, key };
  await store.clear();
  if (turn !== visit) return;
  history = { prep: [], redo: [] };
  run = new Run(selected);
  // Save the paper once it has a graph to reopen, never just for a rejected key.
  read();
});

/** What the runs on this paper have done: fingerprints of the parts of activities whose answers are kept (graph.js, marks).
    runs: for each of the two conditions that the visitor has run, the categories that AI's output fell into, by activity. */
let history = { prep: [], redo: [] };
const CONDITION = { "ai-alone": "AI-Alone", "human-handoff": "Human-Handoff" };

/** The run of this paper under the other condition, if the visitor has made one: the categories that AI's output fell into
    then, in the activities of the graph as it is now. */
function otherRun() {
  if (!run || run.example || !graph) return null;
  const condition = run.condition === "ai-alone" ? "human-handoff" : "ai-alone", kept = history.runs?.[condition];
  if (!kept) return null;
  const { prep } = marks(graph.nodes, run.condition), labels = new Map();
  for (const n of graph.nodes) { const rows = kept[prep.get(n.id)]; if (rows) labels.set(n.id, { rows }); }
  return labels.size ? { condition, name: CONDITION[condition], now: CONDITION[run.condition], labels } : null;
}

const remember = (more = {}) => run.example || store.save({
  name: paper.name, text: paper.text, provider: run.provider, model: run.model, condition: run.condition, limit: run.limit,
  started: Boolean(run.graph),      // false while the visitor is still at the graph, before the work
  graph: run.graph || more.graph ? graph : null, title: graph?.title || "", graphSource: run.graphSource, given: run.given, free: [...run.free], lost: run.lost, passed: [...run.passed], cap: run.cap, reviewed: run.reviewed, seen: run.seen, history, ...more,
});

/* ---- the model reads the paper, and its activities appear one by one */

async function read() {
  stage("read");
  $("found").replaceChildren();
  $("reading-trouble").hidden = $("again-reading").hidden = true;
  $("pages").classList.add("is-read");
  const began = Date.now(), seen = new Set(), reader = run;
  let busy = null;      // what a provider says that refuses for now, until a call lasts longer than a refusal takes
  run.on("busy", (message) => { busy = { message }; });
  run.on("call", () => { const was = busy; if (was) setTimeout(() => { if (busy === was) busy = null; }, 1500); });
  const line = setInterval(() => {
    const s = Math.round((Date.now() - began) / 1000);
    $("reading-line").textContent = busy ? `${busy.message} Trying again … ${s} seconds.` : seen.size ? `${seen.size} research activities so far, ${s} seconds.` : `It looks for the research activities and how they build on each other. ${s} seconds.`;
  }, 250);
  run.on("text", ({ purpose, text }) => {
    if (!purpose.startsWith("graph")) return;
    for (const m of text.matchAll(/"id"\s*:\s*"(n\d+)"\s*,\s*"activity_type"\s*:\s*"(\w+)"/g)) {
      const t = typeOf.get(m[2]);
      if (seen.has(m[1]) || !t) continue;
      seen.add(m[1]);
      $("found").append(el("li", { className: `g-${t.group}` }, t.name));
    }
  });
  run.on("pause", ({ message }) => { if (document.body.dataset.stage === "read" && run === reader) { readingTrouble(message); clearInterval(line); } });
  try {
    const result = await reader.read();
    if (run !== reader) return;
    graph = result;
    clearInterval(line);
    $("reading-line").textContent = `${graph.nodes.length} research activities. Drawing how they build on each other …`;
    await pause(still || skipping ? 0 : 1800);
    if (run !== reader) return;
    showBoard();
    remember({ graph });
    if (skipping) start();
  } catch (e) {
    if (e.name !== "AbortError" && run === reader) readingTrouble(e.message);
  } finally {
    clearInterval(line);
    if (run === reader) $("pages").classList.remove("is-read");
  }
}
function readingTrouble(message) {
  $("reading-line").textContent = "";
  $("reading-trouble").textContent = message;
  $("reading-trouble").hidden = $("again-reading").hidden = false;
}

/* ---- 3. the activity graph */

function showBoard() {
  stage("graph");
  shown = new Map();
  ownLimit = false;
  $("cap").value = run.cap || "";
  $("paper-title").textContent = graph.title || paper.name;
  board = new Board($("board"), data, (id) => (document.body.dataset.stage === "graph" ? edit(id) : detail(id)));
  board.labels = run.example?.labels || {};      // the short names that the authors gave the activities of the example
  board.drawn = () => { if (graph && board) fitBar(); };      // after every drawing, when it is known whether the graph runs from top to bottom
  // before the work starts, the links of one's own paper can be changed on the graph itself
  const open = () => document.body.dataset.stage === "graph", name = (id) => typeOf.get(graph.nodes.find((n) => n.id === id).activity_type).name;
  board.linking = run.example ? null : {
    open,      // links can be changed only before the work starts
    plan: (first, second) => (open() ? plan(graph.nodes, first, second) : null),      // the link that joining the two would make
    add: (first, second) => {
      const p = open() && plan(graph.nodes, first, second);
      if (p && !p.there && !p.turned) changeGraph(linked(graph.nodes, p.from, p.to, material.has(pair(p.from, p.to))), `${name(p.to)} now builds on ${name(p.from)}.`, `${name(p.to)} no longer builds on ${name(p.from)}.`);
    },
    remove: (from, to) => { if (open()) changeGraph(unlinked(graph.nodes, from, to), `${name(to)} no longer builds on ${name(from)}.`, `${name(to)} builds on ${name(from)} again.`); },
  };
  past = [];
  ahead = [];
  drawn = run.graphSource;
  material = new Set();
  noteMaterial();
  told();
  board.cover(0, 0);
  $("board").classList.remove("is-dealt");
  requestAnimationFrame(() => $("board").classList.add("is-dealt"));
  for (const part of [$("start-form").querySelector(".choice"), $("start-form").querySelector(".price")]) part.hidden = Boolean(run.example);
  $("start-form").querySelector(".go").textContent = run.example ? "Let AI redo this paper" : "Let AI redo my paper";
  $("start-skip").hidden = $("run-skip").hidden = !run.example;      // a recording can be skipped, and needs no pause
  $("run-pause").hidden = Boolean(run.example);
  $("start-hint").textContent = run.example ? run.example.note
    : history.redo.length ? "Change the graph or what AI gets to work with, then let AI redo your paper again." : "AI drafted this graph. You can change it before AI redoes your paper.";
  $("how").classList.toggle("no-edit", Boolean(run.example));
  $("add-activity").hidden = Boolean(run.example);
  drawGraph();      // and with it the height of the bar, now that its words are there
}

let ownLimit = false;      // the visitor has set the limit, so a change of the graph leaves it alone
$("limit").addEventListener("input", () => { ownLimit = true; });

/** The graph as it is now, and what it is going to cost. */
function drawGraph() {
  const n = graph.nodes.length;
  $("start-title").textContent = `${n} research ${n === 1 ? "activity" : "activities"}.`;
  board.draw(graph.nodes);
  showPrice();
  fitBar();
}

/** On a wide screen, the dark bar keeps one height through all steps of a paper, so that the graph above it does not move:
    the height that the panel before the work needs, which is the tallest of the panels, and at least --dock. Only a
    result that also names the visitor's run under the other condition can need a line more. */
function fitBar() {
  const place = $("board-stage");
  place.style.removeProperty("--dock");
  if (innerWidth <= 1080 || document.body.classList.contains("is-tall")) return;
  const docks = ["start", "run", "done"].map((name) => $(`dock-${name}`));
  const needs = (dock) => {      // measured alone: two panels that show at once share the width
    const hidden = docks.map((d) => d.hidden);
    for (const d of docks) d.hidden = d !== dock;
    dock.style.height = "auto";
    const height = Math.ceil(dock.getBoundingClientRect().height);
    dock.style.height = "";
    docks.forEach((d, i) => { d.hidden = hidden[i]; });
    return height;
  };
  place.style.setProperty("--dock", `${Math.max(needs(docks[0]), document.body.dataset.stage === "done" ? needs(docks[2]) : 0)}px`);
}
addEventListener("resize", () => { if (graph && board) fitBar(); });
/** What the work is going to cost: the estimate for all of it. Answers that an earlier run on this paper got are used again, so a
    run after the first one may cost less, and the page does not promise by how much. */
function showPrice() {
  if (!graph || !run || run.example) return;
  const r = range(run.provider, run.model, whole(graph.nodes.map((m) => m.activity_type)));
  if (!r) return;
  const n = graph.nodes.length;
  $("price").textContent = `About ${atLeast(r)} for ${n === 1 ? "this activity" : `these ${n} activities`}`;
  $("price-note").textContent = `with ${run.model}, in 10 to 30 minutes. A study with many participants costs more. Keep this tab open.`;
  if (!ownLimit) $("limit").value = Math.max(1, Math.ceil(r.high * 1.2));
}

/* ---- changing the graph before the work starts. In the paper, people reviewed every drafted graph against its paper. */

let past = [], ahead = [], drawn = "model";      // the changes that can be taken back and those that can be made again, and who drew the first graph
let material = new Set();                        // the links whose later activity works directly with the material of the earlier one

/** A link, by what its two activities are: their numbers change when the graph does. */
const pair = (from, to) => [from, to].map((id) => { const n = graph.nodes.find((m) => m.id === id); return `${n.activity_type}|${n.name}`; }).join(">");
/** Keeps in mind which links work with material, so that a link that is taken away and drawn again is as it was. */
function noteMaterial() {
  for (const n of graph.nodes) for (const d of n.depends_on) material[(n.hard_depends_on || []).includes(d) ? "add" : "delete"](pair(d, n.id));
}

/** One change of the graph: what it did (said), and what taking it back does (undid). */
function changeGraph(nodes, said, undid) {
  past.push({ nodes: graph.nodes, said, undid });
  ahead = [];
  showGraph(inOrder(nodes), said);
}
function showGraph(nodes, said) {
  // What belongs to an activity goes with it when the activities are numbered anew (graph.js, inOrder): the task brief that
  // the visitor wrote for it, and the brief that the visitor saw at the review. An activity is known again by its kind and
  // by what the authors did. If these change, or if the activity is taken away, the model drafts its brief again, and the
  // review before the work shows it.
  const was = new Map(graph.nodes.map((n) => [n.id, n]));
  const carried = (byId) => Object.fromEntries(Object.entries(byId).flatMap(([id, value]) => {
    const old = was.get(id), now = old ? nodes.filter((n) => n.activity_type === old.activity_type && n.name === old.name) : [];
    return now.length === 1 ? [[now[0].id, value]] : [];
  }));
  if (run.given?.briefs && !run.given.passages) {      // not the briefs that came with a paper
    const briefs = carried(run.given.briefs), rest = Object.fromEntries(Object.entries(run.given).filter(([part]) => part !== "briefs"));
    run.given = Object.keys(briefs).length ? { ...rest, briefs } : Object.keys(rest).length ? rest : null;
  }
  if (run.seen) run.seen = carried(run.seen);
  graph.nodes = nodes;
  run.graphSource = past.length ? "edited" : drawn;
  noteMaterial();
  drawGraph();
  told(said);
  remember({ graph });
}
function undo() {
  if (!past.length || document.body.dataset.stage !== "graph") return;
  const { nodes, said, undid } = past.pop();
  ahead.push({ nodes: graph.nodes, said, undid });
  showGraph(nodes, `Undone. ${undid}`);
}
function redo() {
  if (!ahead.length || document.body.dataset.stage !== "graph") return;
  const { nodes, said, undid } = ahead.pop();
  past.push({ nodes: graph.nodes, said, undid });
  showGraph(nodes, `Redone. ${said}`);
}
/** What the last change did, with the way back and the way forward again. */
function told(text = "") {
  $("changed-text").textContent = text;
  $("undo").hidden = !past.length;
  $("redo").hidden = !ahead.length;
  $("changed").hidden = !text;
}

function edit(id) {            // an activity of the graph, or nothing for a new one
  if (run.example) return;
  const node = graph.nodes.find((m) => m.id === id) || null, dialog = $("detail");
  const what = el("textarea", { rows: 3, required: true, maxLength: 600, placeholder: "One or two sentences about this paper" });
  what.value = node?.name || "";
  const about = el("p", { className: "small" }, node ? typeOf.get(node.activity_type).definition : "");
  const pick = el("select", { required: true }, el("option", { value: "" }, "Choose a type"),
    ...Object.entries(data.groups).map(([g, name]) => el("optgroup", { label: name }, ...data.types.filter((x) => x.group === g).map((x) => el("option", { value: x.id }, x.name)))));
  pick.value = node?.activity_type || "";
  pick.addEventListener("change", () => { about.textContent = typeOf.get(pick.value)?.definition || ""; });
  // Its links to every other activity, in both directions: what it builds on, and what builds on it. A link that would
  // make a circle cannot be chosen.
  const me = node?.id || "new";
  const others = graph.nodes.filter((o) => o !== node).map((o) => {
    const on = el("input", { type: "checkbox", checked: Boolean(node?.depends_on.includes(o.id)), "aria-label": `It builds on ${typeOf.get(o.activity_type).name}` });
    const under = el("input", { type: "checkbox", checked: o.depends_on.includes(me), "aria-label": `${typeOf.get(o.activity_type).name} builds on it` });
    const hard = el("input", { type: "checkbox", checked: Boolean(node?.hard_depends_on.includes(o.id)) });
    const hardUnder = el("input", { type: "checkbox", checked: (o.hard_depends_on || []).includes(me) });
    const material = el("label", { className: "dep-hard", hidden: !on.checked }, hard, "It uses that activity's output as working material");
    const materialUnder = el("label", { className: "dep-hard", hidden: !under.checked }, hardUnder, "That activity uses its output as working material");
    return { id: o.id, o, on, under, hard, hardUnder, material, materialUnder,
      row: el("li", {}, el("div", { className: "dep" }, el("span", { className: "dep-name" }, el("b", {}, typeOf.get(o.activity_type).name), el("span", {}, o.name)),
        el("label", { className: "dep-box" }, on), el("label", { className: "dep-box" }, under)), material, materialUnder) };
  });
  // the graph as the choices in the editor make it
  const chosen = () => {
    const mine = { id: me, name: "", activity_type: "", ...node, depends_on: others.filter((o) => o.on.checked).map((o) => o.id),
      hard_depends_on: others.filter((o) => o.on.checked && o.hard.checked).map((o) => o.id) };
    const rest = others.map(({ o, id, under, hardUnder }) => ({ ...o,
      depends_on: [...o.depends_on.filter((d) => d !== me), ...(under.checked ? [me] : [])],
      hard_depends_on: [...(o.hard_depends_on || []).filter((d) => d !== me), ...(under.checked && hardUnder.checked ? [me] : [])] }));
    return node ? graph.nodes.map((n) => (n === node ? mine : rest.find((r) => r.id === n.id))) : [...rest, mine];
  };
  const refresh = () => {
    const now = chosen();
    for (const o of others) {
      o.material.hidden = !o.on.checked; o.hard.checked &&= o.on.checked;
      o.materialUnder.hidden = !o.under.checked; o.hardUnder.checked &&= o.under.checked;
      o.on.disabled = !o.on.checked && !canLink(now, o.id, me);
      o.under.disabled = !o.under.checked && !canLink(now, me, o.id);
    }
  };
  for (const o of others) {
    o.on.addEventListener("change", () => { refresh(); if (o.on.checked) o.material.scrollIntoView({ block: "nearest" }); });
    o.under.addEventListener("change", () => { refresh(); if (o.under.checked) o.materialUnder.scrollIntoView({ block: "nearest" }); });
  }
  refresh();
  const apply = (nodes, said, undid) => { dialog.close(); changeGraph(nodes, said, undid); };
  const trouble = el("p", { className: "small trouble", role: "alert", hidden: true });
  const form = el("form", { className: "small-card editor" },
    el("h2", { id: "detail-name" }, node ? "Change this activity" : "Add an activity"),
    el("label", { className: "field" }, "What the authors did", what),
    el("label", { className: "field" }, "Activity type", pick), about,
    others.length ? el("fieldset", { className: "deps" }, el("legend", {}, "Its links to the other activities"),
      el("div", { className: "dep-head", "aria-hidden": "true" }, el("span", {}), el("b", {}, "It builds on"), el("b", {}, "Builds on it")),
      el("ul", {}, ...others.map((o) => o.row)), el("p", { className: "dep-note" }, "Working material is, for example, code that the activity imports or runs, data or records that it analyzes, or a system, stimuli, or materials that participants use. All other links provide context only. A box that would make a circle cannot be ticked.")) : null,
    el("p", { className: "row" },
      el("button", { type: "submit", className: "go" }, node ? "Done" : "Add"),
      el("button", { type: "button", className: "line-btn", onclick: () => dialog.close() }, "Cancel"),
      node && graph.nodes.length > 1 ? el("button", { type: "button", className: "text-btn remove", onclick: () => apply(without(graph.nodes, node.id), `Removed ${typeOf.get(node.activity_type).name}.`, `Put ${typeOf.get(node.activity_type).name} back.`) }, "Remove this activity") : null),
    trouble);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = what.value.trim().replace(/\s+/g, " ");
    if (!name) { what.value = ""; what.reportValidity(); return; }
    const now = chosen().map((n) => (n.id === me ? { ...n, name, activity_type: pick.value } : n));
    try { inOrder(now); } catch {      // the boxes keep this from happening; if it does, nothing is lost and the dialog says why
      trouble.textContent = "These links would make a circle, so nothing has changed yet. Untick one of them.";
      trouble.hidden = false;
      return;
    }
    const kind = typeOf.get(pick.value).name;
    if (!node) return apply(now, `Added ${kind}.`, `Removed ${kind}.`);
    // what is different now: one change of the links is named, more are counted together
    const label = (id) => (id === me ? kind : typeOf.get(graph.nodes.find((n) => n.id === id).activity_type).name), before = new Map(graph.nodes.map((n) => [n.id, n]));
    const moves = [];
    for (const n of now) {
      const was = before.get(n.id) || { depends_on: [], hard_depends_on: [] }, uses = (x, d) => (x.hard_depends_on || []).includes(d);
      for (const d of n.depends_on.filter((x) => !was.depends_on.includes(x))) moves.push([`${label(n.id)} now builds on ${label(d)}.`, `${label(n.id)} no longer builds on ${label(d)}.`]);
      for (const d of was.depends_on.filter((x) => !n.depends_on.includes(x))) moves.push([`${label(n.id)} no longer builds on ${label(d)}.`, `${label(n.id)} builds on ${label(d)} again.`]);
      for (const d of n.depends_on.filter((x) => was.depends_on.includes(x) && uses(n, x) !== uses(was, x))) {
        moves.push(uses(n, d) ? [`${label(n.id)} now uses the output of ${label(d)} as working material.`, `${label(n.id)} no longer uses the output of ${label(d)} as working material.`]
          : [`${label(n.id)} no longer uses the output of ${label(d)} as working material.`, `${label(n.id)} uses the output of ${label(d)} as working material again.`]);
      }
    }
    const parts = [name !== node.name && "the description", pick.value !== node.activity_type && "the type", moves.length > 0 && "the links"].filter(Boolean);
    if (!parts.length) return dialog.close();
    if (parts.length === 1 && moves.length === 1) return apply(now, ...moves[0]);
    const changed = `${parts.length < 3 ? parts.join(" and ") : `${parts[0]}, ${parts[1]}, and ${parts[2]}`} of ${kind}`;
    apply(now, `Changed ${changed}.`, `Changed ${changed} back.`);
  });
  dialog.replaceChildren(form);
  dialog.className = "is-small";
  dialog.showModal();
}

function start() {
  run.condition = run.example?.condition || document.querySelector("input[name=condition]:checked").value;
  run.limit = Number($("limit").value) || 5;
  run.cap = run.example ? null : Math.max(0, Math.floor(Number($("cap").value))) || null;      // empty: AI decides, as in the paper
  run.began = Date.now();      // the clock counts the work, not the time spent on the graph before it
  work();
}
$("start-form").addEventListener("submit", (e) => { e.preventDefault(); start(); });

/** Wait for the selected recording. Back can stop the run during any of these waits. */
async function playExample(skip) {
  if (!run?.example || skipping || opening) return;
  const turn = visit;
  opening = true;
  $("example-error").hidden = true;
  if (skip) {
    skipping = true;
    document.body.classList.add("is-skipping");
  }
  const at = document.body.dataset.stage;
  try {
    await ready;
    if (turn !== visit || !run?.example) return;
    if (!$("example-error").hidden) return skipped();
    const mine = run;
    if (at === "key") {
      if (!mine.example.graph && !skip) return read();
      if (skip) mine.example.skip = true;
      let result = mine.example.graph;
      if (result) await mine.begin();
      else result = await mine.read();
      if (run !== mine) return;
      graph = result;
    }
    if (skip) await mine.skip();
    if (run !== mine) return;
    if (at === "key") showBoard();
    if (skip && (at === "key" || at === "graph")) start();
  } catch (e) {
    if (turn !== visit) return;
    skipped();
    if (at === "key") {
      $("example-error").textContent = "The recording could not start. Check your connection and try again.";
      $("example-error").hidden = false;
    } else {
      stage("run");
      stopped({ kind: "broken", message: e.message });
    }
  } finally {
    if (turn === visit) opening = false;
  }
}
function skipped() {
  skipping = false;
  document.body.classList.remove("is-skipping");
}

/* ---- the work */

const WORDS = {
  extract: ["reading", "Finding what your paper says about this activity"], brief: ["reading", "Writing a task brief that leaves out the answer"],
  node: ["writing", "Writing"], study_design: ["designing a study", "Designing the study"], study_design_fix: ["designing a study", "Correcting the study design"],
  design_only: ["designing a study", "Writing up the study design"], personas: ["recruiting", "Recruiting simulated participants"],
  participant: ["participants", "Simulated participants take part"], interview_researcher: ["interviewing", "Interviewing simulated participants"],
  interview_participant: ["interviewing", "Interviewing simulated participants"], run_interaction: ["participants", "Simulated participants use the system that AI built"],
  fieldwork_plan: ["planning fieldwork", "Planning the fieldwork"], fieldwork_period: ["in the field", "Writing simulated field notes"],
  episode_plan: ["planning", "Planning the episodes"], episode: ["living it", "Writing simulated episodes"], analysis: ["analyzing", "Analyzing what it collected"],
  code: ["coding", "Writing code"], code_fix: ["fixing code", "Fixing its code"], run_code: ["running code", "Running its code in the sandbox"],
  code_markdown: ["writing", "Writing up the result"], code_reconcile: ["writing", "Bringing the text in line with what the code printed"],
  abstract: ["", "Writing the abstract of its version of the paper"],
  conversion: ["editing", "Turning it into a paper section"], annotation: ["coding its output", "Coding it with the HCI-Portrait codebook"],
};
const STAGE = { annotation: 1, extract: 2, brief: 2, conversion: 3 };      // the rest is the work itself
const active = new Map();       // step -> what it does at the moment
let focus = null;
let timed = 0;                  // the second of the work at which its time was last kept (store.js)

/** Above the graph, during the work and after it: what the colours of the squares stand for. A colour is the group that
    the kind of activity belongs to; the groups of this graph are named, in the order of the codebook. */
function colorKey() {
  const groups = [...new Set(graph.nodes.map((n) => typeOf.get(n.activity_type).group))].sort();
  for (const old of all("#how .for-work")) old.remove();
  $("how").append(...groups.map((g) => el("span", { className: `for-work g-${g}` }, el("i", { className: "tile" }), data.groups[g])));
}

function work(resumed = false) {
  colorKey();
  $("n-time").parentElement.hidden = Boolean(run.example);      // a recording plays faster than the run was: its clock would not be the time of the run
  if (!switching) stage("run");      // from one recording to another, the result on the screen stays until the other one is ready
  $("stopped").hidden = true;
  $("dock-run").classList.remove("is-stopped");
  active.clear();
  focus = null;
  run.on("call", (c) => { active.set(c.job + c.who, { ...c, at: Date.now(), text: "" }); touch(c.node); });
  run.on("text", (c) => { const a = active.get(c.job + c.who); if (a) Object.assign(a, { text: c.text, at: Date.now() }); });
  run.on("activity", ({ id, side, value }) => {
    if (value !== "working") for (const [k, a] of active) if (a.node === id) active.delete(k);
    touch(id);
  });
  run.on("pause", stopped);
  run.on("resume", () => { $("stopped").hidden = true; $("dock-run").classList.remove("is-stopped"); });
  const worker = run;
  worker.on("finished", () => { if (run === worker) finished(); });
  run.on("dropped", () => remember({ graph }));      // "Try again" has dropped answers: what they cost is kept at once
  clearInterval(clock);
  if (!switching) clock = setInterval(tick, 250);
  worker.reproduce(graph).catch((e) => {
    if (e.name === "AbortError" || run !== worker) return;
    if (switching) notSwitched();
    stopped({ kind: "broken", message: e.message });
  });
  if (!resumed) { remember({ graph }); if (!run.example) store.keepTime(0); }      // the kept clock is that of the visitor's own run
  timed = Math.floor(run.elapsed / 1000);
  tick();
}

/** What AI did in an activity besides writing: how many participants it simulated, and whether it wrote and ran code. Read
    from the files of the run (engine/web.py, view) once the activity is written, and kept with the run. Until it is read, a
    promise stands in its place. */
function learn(id) {
  const known = (run.facts ||= new Map());
  if (!known.has(id)) {
    const of = run, nothing = { people: 0, word: "", code: false, ran: false, cast: [] };
    const line = (v, name) => v.people.find((p) => p.id === name)?.recruitment_line || "";
    known.set(id, run.view(id).then((v) => ({ people: v.records.length, word: recordWord(v.records), code: Object.keys(v.code).length > 0, ran: Boolean(v.stdout),
      cast: v.records.map((r) => ({ id: r.name, line: line(v, r.name) })) }), () => nothing).then((f) => {
      known.set(id, f);
      if (run === of) touch(id);
      return f;
    }));
  }
  return known.get(id);
}
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
/** In a few words under an activity. */
const did = (f) => (f.people ? `${many(f.people, `simulated ${f.word}`)}` : f.code ? (f.ran ? "wrote and ran code" : "wrote code") : "");

/** Brings one activity on the board up to date. */
function touch(id) {
  if (switching || !run.state.has(id)) return;      // from one recording to another, the board changes once, at the end
  const { side, labels } = run.state.get(id), ai = side.ai?.value;
  const doing = [...active.values()].filter((a) => a.node === id).sort((a, b) => b.at - a.at)[0];
  let state = ai === "empty" ? "written" : ai, text = "";
  if (ai === "labeled") {
    state = "complete";
    const f = learn(id);
    text = f instanceof Promise ? "" : did(f);
  } else if (ai === "failed") text = "failed";
  else if (ai === "skipped") text = "skipped";
  else if (ai === "unlabeled") text = "not coded";
  else if (run.reviewing) text = run.flags[id]?.length ? "brief to check" : run.paused?.unseen?.includes(id) ? "new brief" : "brief ready";
  else if (doing) text = WORDS[doing.purpose]?.[0] || "";
  board.mark(id, { labels, state, text });
}

const settled = () => new Set([...run.state].filter(([, s]) => !["waiting", "working", undefined].includes(s.side.ai?.value)).map(([id]) => id));

function tick() {
  if (!run || document.body.dataset.stage !== "run") return;
  const done = settled(), s = Math.round(run.elapsed / 1000), cost = run.cost;
  board.advance(done);
  if (!run.example && s - timed >= 5) { timed = s; store.keepTime(run.elapsed); }      // so that the clock goes on after the page was closed
  if (skipping) {
    $("now-label").textContent = "The recording";
    $("now-name").textContent = "Skipping to the result …";
    $("now-what").textContent = "";
    return;
  }
  // the count is of the activities that AI has redone: one that failed or was skipped is settled, but not done
  $("n-done").textContent = `${[...done].filter((id) => !["failed", "skipped"].includes(run.state.get(id).side.ai.value)).length}/${graph.nodes.length}`;
  $("n-time").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  $("n-cost").textContent = cost === null ? run.calls : `$${cost.toFixed(2)}`;
  $("n-cost-label").textContent = cost === null ? "calls" : run.example ? "in the recording" : "so far";
  // the live text shows one step at a time, the research itself first, and stays with it for a while
  const rank = (a) => STAGE[a.purpose] || 4, now = Date.now();
  if (!focus || !active.has(focus.key) || now - focus.since > 7000) {
    const next = [...active].sort(([, a], [, b]) => rank(b) - rank(a) || b.text.length - a.text.length || b.at - a.at)[0];
    if (next && next[0] !== focus?.key) focus = { key: next[0], since: now };
  }
  const a = focus && active.get(focus.key);
  if (!a) return;
  if (focus.node !== a.node && board.at.has(a.node)) { focus.node = a.node; board.look(a.node); }
  const n = graph.nodes.find((m) => m.id === a.node), who = /^P\d/.test(a.who) ? a.who : "";
  $("now-label").textContent = STAGE[a.purpose] === 2 ? "Preparing the tasks" : "AI at work";
  $("now-name").textContent = n ? typeOf.get(n.activity_type).name : "";
  $("now-what").textContent = (WORDS[a.purpose]?.[1] || "") + (who ? `, now ${who}` : "") + ".";
  const text = readable(a.text);
  if ($("live").dataset.text !== text.slice(-80)) {
    $("live").dataset.text = text.slice(-80);
    $("live").replaceChildren(el("p", {}, text.slice(-1400)));
  }
}

/** A reply as it can be read while it arrives: of JSON, only the texts that it carries. */
function readable(text) {
  const t = text.replace(/^\s*```\w*\s*/, "");
  if (!/^\s*[{[]/.test(t)) return t.slice(-3000);
  const texts = [];
  for (const [, value, name] of t.matchAll(/"((?:[^"\\]|\\.)*)"?\s*(:)?/g)) if (!name) texts.push(value);
  return texts.slice(-60).join("\n").replace(/\\n/g, "\n").replace(/\\(.)/g, "$1").slice(-3000);
}

function stopped({ kind, message, node, fresh, skipped }) {
  if (document.body.dataset.stage !== "run") return;
  $("stopped").hidden = false;
  $("dock-run").classList.add("is-stopped");
  $("stopped").dataset.kind = kind;
  // An activity has failed: the run waits for the visitor's word before the activities that build on it are skipped.
  const failed = kind === "failed" && [
    `AI could not finish ${typeOf.get(graph.nodes.find((n) => n.id === node).activity_type).name}. ${message.replace(/^[A-Za-z]*Error: /, "")}`,
    fresh ? "“Try again” starts this activity from its beginning." : "“Try again” asks the model again and goes on from there.",
    skipped ? `Without it, ${skipped === 1 ? "1 activity that builds on it is" : `${skipped} activities that build on it are`} skipped.` : "",
  ].filter(Boolean).join(" ");
  // The tasks are prepared: the visitor reads the task briefs before AI gets them (run.js, reproduce).
  const review = kind === "review" && [
    // a later pass of the same paper: only the briefs that the visitor has not seen yet
    (run.paused?.unseen ? `AI has written ${many(run.paused.unseen.length, "new task brief", "new task briefs")}.`
      : `AI has written a task brief for each of the ${many(graph.nodes.length, "activity", "activities")}.`) + " A brief can give away what your paper found.",
    "In our study, researchers read and corrected every brief before AI got it. Open an activity to read its brief and change it.",
    run.paused?.flagged ? `The check of the pipeline marked ${many(run.paused.flagged, "brief", "briefs")}.` : "",
  ].filter(Boolean).join(" ");
  if (review) for (const n of graph.nodes) touch(n.id);
  $("stopped-why").textContent = failed || review || { user: "Paused. Calls that are already running will still finish.", broken: `Something went wrong. ${message}` }[kind] || message;
  $("stopped-on").hidden = !failed;
  $("stopped-key").hidden = kind !== "account";
  $("stopped-limit").hidden = kind !== "limit";
  if (kind === "limit") $("stopped-limit").querySelector("input").value = Math.ceil(run.limit * 2);
  $("stopped").querySelector(".go").textContent = kind === "broken" ? "Load the page again" : failed ? "Try again" : review ? "Start the work" : "Continue";
}
$("stopped").addEventListener("submit", (e) => {
  e.preventDefault();
  const { kind } = $("stopped").dataset, key = $("stopped-key").querySelector("input");
  if (kind === "broken") return location.reload();
  if (kind === "failed") return run.settle(true);
  if (kind === "review") { if ($("detail").open) $("detail").close(); run.proceed(); for (const n of graph.nodes) touch(n.id); return; }
  const changes = {};
  if (kind === "account") { if (!key.value.trim()) return key.focus(); changes.key = key.value.trim(); key.value = ""; }
  if (kind === "limit") changes.limit = Number($("stopped-limit").querySelector("input").value) || run.limit * 2;
  run.resume(changes);
  remember({ graph });
});

/* ---- one activity side by side */

let saved = null;      // the activity whose task brief the visitor has just saved, while its panel is drawn again
async function detail(id, step = 0) {
  if (switching || !run) return;
  const mine = run;
  const ids = [...board.at].sort(([, a], [, b]) => a.col - b.col || a.y - b.y).map(([k]) => k);
  const at = ids[(ids.indexOf(id) + step + ids.length) % ids.length], n = graph.nodes.find((m) => m.id === at), s = run.state.get(at);
  const prepared = mine.reviewing ? true : await Promise.race([s.prepared.passed.then(() => true), pause(50)]);
  if (mine !== run) return;
  const view = prepared ? await mine.view(at) : null;
  // a study that the visitor's limit made smaller than AI designed it says so where its participants are listed
  if (view && mine.cap && Number(view.design?.participant_count) > view.people.length && view.people.length) view.limited = `You limited each study to ${many(mine.cap, "participant", "participants")}. AI designed this one for ${view.design.participant_count}.`;
  if (mine !== run) return;
  const earlier = otherRun();
  $("detail").className = "";
  opened = at;
  showDetail($("detail"), {
    models: run.example && document.body.dataset.stage === "done" ? models("model-detail") : null,
    other: earlier?.labels.has(at) ? { name: earlier.name, now: earlier.now, labels: earlier.labels.get(at) } : null,
    paper: run.example ? "The paper" : "Your paper", label: board.labels[at],
    node: n, type: typeOf.get(n.activity_type), dims: data.dimensions[n.activity_type], view, labels: s.labels, state: s.side.ai?.value, error: s.side.ai?.error || "",
    codebook: `${data.codebook}#${n.activity_type}`, go: (by) => detail(at, by),
    // at the review: the task brief of this activity, which the visitor can change (run.js, rewrite)
    review: mine.reviewing && mine.briefs[at] ? {
      brief: mine.briefs[at], flags: mine.flags[at] || [], said: saved === at ? "Saved. AI gets this brief." : "",
      save: async (task, background) => {
        await mine.rewrite(at, task, background);
        if (run !== mine) return;
        saved = at;
        for (const m of graph.nodes) touch(m.id);
        stopped(mine.paused = { ...mine.paused, flagged: Object.keys(mine.flags).length });
        if ($("detail").open && opened === at) { await detail(at); say($("detail"), "Saved. AI gets this brief."); }
        saved = null;
      },
    } : null,
    again: () => {
      if (switching) return;
      if (run.paused?.kind === "failed" && run.paused.node === at) return run.settle(true);
      if (run.paused || run.failures.length) return;      // the run waits for a word on another activity first
      const worker = run;
      if (run.rested) { run.began += Date.now() - run.rested; run.rested = 0; }
      active.clear();      // the steps of the run that ended, of which the abstract has no activity that would take it away
      focus = null;
      stage("run");
      clearInterval(clock);
      clock = setInterval(tick, 250);
      run.again(at).catch((e) => { if (e.name !== "AbortError" && run === worker) stopped({ kind: "broken", message: e.message }); });
      tick();
    },
  });
}

/* ---- the result */

/** Under the graph at the result: a card for the two abstracts, the paper's and the one that AI wrote for its version, and
    the participants that AI simulated, one card for each, activity by activity. A card opens what that participant said
    (detail.js, showPerson). */
function showCast(wrote, facts) {
  const studies = wrote.map((n, i) => ({ n, type: typeOf.get(n.activity_type), cast: facts[i].word === "participant" ? facts[i].cast : [] })).filter((s) => s.cast.length);
  const all = studies.flatMap((s) => s.cast.map((p, i) => ({ ...s, p, i })));
  const open = async (at) => {
    if (switching || !run) return;
    const mine = run;
    const { n, type, p, i } = all[(at + all.length) % all.length], v = await mine.view(n.id);
    if (mine !== run || switching) return;
    showPerson($("person"), { type, record: v.records[i], line: p.line, profile: v.people.find((x) => x.id === v.records[i].name)?.profile || "", go: (by) => open(at + by) });
  };
  const abstract = run.abstract;
  $("cast").hidden = !all.length && !abstract;
  $("cast").replaceChildren(
    ...(abstract ? [el("button", { type: "button", className: "person person-abstract", id: "abstracts", onclick: abstracts },
      el("b", {}, "Abstract"), el("span", {}, `${run.example ? "The paper’s" : "Yours"}, and the one AI wrote`))] : []),
    ...(all.length ? [el("p", { className: "cast-title" }, "Participants that AI simulated")] : []),
    ...studies.flatMap((s) => [el("span", { className: `cast-of g-${s.type.group}` }, s.type.name, board.labels[s.n.id] ? el("i", {}, ` (${board.labels[s.n.id]})`) : null),
      ...s.cast.map((p) => el("button", { type: "button", className: "person", onclick: () => open(all.findIndex((x) => x.p === p)) }, el("b", {}, p.id.replace("_", " ")), p.line ? el("span", {}, p.line) : null))]));
}

/** The two abstracts side by side, in the panel. */
function abstracts() {
  if (!run.abstract) return $("detail").close();
  $("detail").className = "";
  opened = "abstracts";
  showAbstracts($("detail"), { paper: run.example ? "The paper" : "Your paper", own: run.abstract.paper, ai: run.abstract.ai,
    models: run.example && document.body.dataset.stage === "done" ? models("model-abstract") : null });
}
$("detail").addEventListener("close", () => {
  if ($("detail").open) return;      // it has been opened again since
  const was = opened;
  opened = null;
  if (was !== "abstracts") return;
  // Every result makes the card of the abstracts anew. If the card that opened the panel is gone, the focus has nowhere to go back
  // to, and it goes to the card that is there now. A browser may say only later that the focus is lost, so this waits a moment
  // and also counts a focus that still lies inside the closed panel as lost.
  setTimeout(() => {
    const at = document.activeElement;
    if (!$("detail").open && !$("person").open && (!at || at === document.body || $("detail").contains(at))) $("abstracts")?.focus({ preventScroll: true });
  }, 0);
});

let ending = 0, poster = "";

/** The result says what AI did in this run, in facts that are counted from the run itself: how many activities it redid, how
    many participants it simulated, and where it wrote code. It does not count categories. */
async function finished() {
  for (const n of graph.nodes) touch(n.id);      // not from one recording to another: then the board changes below, at once
  if ([...run.state.values()].some((s) => ["waiting", "working"].includes(s.side.ai?.value))) return;
  clearInterval(clock);
  run.rested = Date.now();
  const of = run, turn = ++ending;
  const wrote = graph.nodes.filter((n) => ["labeled", "empty", "unlabeled"].includes(run.state.get(n.id).side.ai?.value));
  const facts = await Promise.all(wrote.map((n) => learn(n.id)));
  if (run !== of || turn !== ending) return;
  const whose = run.example ? "the" : "your", total = graph.nodes.length;
  $("big").textContent = wrote.length;
  $("big-unit").textContent = wrote.length === total ? (total === 1 ? "activity" : "activities") : `of ${total}`;
  const redid = wrote.length === total ? `the ${many(total, "research activity", "research activities")}` : `${wrote.length} of the ${many(total, "research activity", "research activities")}`;
  // the participants that AI simulated stand in the title, so that "redid" is not read as more than it is (owner, 27 December 2026)
  const heads = facts.filter((f) => f.word === "participant").reduce((sum, f) => sum + f.people, 0), coders = facts.filter((f) => f.code);
  const simulated = heads ? ` It simulated ${many(heads, "participant")}.` : "";
  $("done-title").textContent = `AI redid ${redid} of ${whose} paper.${simulated}`;
  poster = `AI redid ${wrote.length === total ? "" : `${wrote.length} of `}${many(total, "research activity", "research activities")}${heads ? `.${simulated}` : ""}`.toUpperCase();
  $("done-did").textContent = coders.length ? `It wrote ${coders.every((f) => f.ran) ? "and ran " : ""}code in ${many(coders.length, "activity", "activities")}.` : "";
  $("done-how").textContent = run.condition === "human-handoff" ? `In this run, AI built on what ${whose} paper did before (Human-Handoff).`
    : "In this run, AI built on what it did in earlier activities (AI-Alone).";
  // only if the limit made a study smaller than AI designed it, as the panel of that study and the folder of the run say it
  if (run.cap && [...run.state.values()].some((s) => s.limited)) $("done-how").textContent += ` You limited each study to ${many(run.cap, "simulated participant", "simulated participants")}.`;
  $("done-open").textContent = `Open an activity to read what it wrote next to ${whose} paper.`;
  showCast(wrote, facts);
  const cost = run.cost;
  $("done-cost").hidden = cost === null;
  if (cost !== null) $("done-cost").textContent = `${run.example ? "The recorded run" : "This run"} cost about ${cost === 0 ? "$0.00" : money(cost)} at the model's list prices.`;      // a run that asked nothing new cost nothing
  $("back-to-graph").hidden = Boolean(run.example);
  if (!run.example) {
    const { prep, redo } = marks(graph.nodes, run.condition), coded = (id) => ["labeled", "empty"].includes(run.state.get(id).side.ai?.value);
    const chosen = Object.fromEntries(graph.nodes.filter((n) => run.state.get(n.id).labels.ai?.rows.length).map((n) => [prep.get(n.id),
      run.state.get(n.id).labels.ai.rows.map(({ dimension, category, label, not_applicable }) => ({ dimension, category, label, not_applicable }))]));
    history = {
      prep: history.prep || [],
      redo: [...new Set([...history.redo, ...graph.nodes.filter((n) => coded(n.id)).map((n) => redo.get(n.id))])],
      runs: { ...history.runs, [run.condition]: { ...history.runs?.[run.condition], ...chosen } },
    };
  }
  const several = Boolean(run.example) && recordings.length > 1;      // the example has several recordings
  if ($("models-done")) $("models-done").hidden = !several;
  $("spoken").textContent = (several ? `${recordings[chosen].label}. ` : "") + $("done-title").textContent;
  document.querySelector("[data-act=bundle]").hidden = Boolean(run.example);      // the folder of a run is for one's own paper
  $("share-run").hidden = Boolean(run.example);
  skipped();
  const changed = switching;      // this result takes the place of another recording's, which was on the screen until now
  switching = false;
  document.body.classList.remove("is-switching");
  if (changed) for (const n of graph.nodes) touch(n.id);
  stage("done", changed);
  fitBar();
  board.coverAll();
  remember({ graph, finished: true });
  const to = changed ? wanted : null;
  wanted = null;
  if (to !== null && to !== chosen) return void switchTo(to);      // an open panel waits for that one
  if (!changed) return;
  say($("detail"), $("spoken").textContent);      // in an open panel, where the page behind it is not read out
  reopen();
}

const download = async (name, making) => {
  const blob = await making;
  const a = el("a", { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};
const slug = () => (graph.title || paper.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "paper";
// the file of a run that is shared: compressed where the browser can do it, to about a quarter, which an e-mail takes more easily
const shared = () => `${slug()}-run.json${globalThis.CompressionStream ? ".gz" : ""}`;

/* ---- buttons */

/** The visitor's own run is at work, so leaving it is asked about first. Reading that has stopped, for example because the key
    was not accepted, has nothing to lose. */
const atWork = () => Boolean(run) && !run.example && (document.body.dataset.stage === "run" || (document.body.dataset.stage === "read" && $("again-reading").hidden));

const acts = {
  choose: () => $("file").click(),
  restart: () => {
    if (atWork() && !confirm(`Stop this run?${document.body.dataset.stage === "run" ? " What AI has done so far stays in this browser until you start another paper." : ""}`)) return;
    ++visit;
    ++asked;
    turning = null;
    ready = Promise.resolve();
    for (const dialog of all("dialog[open]")) dialog.close();
    opened = null;
    showHelp(false);
    $("key").value = $("stopped-key").querySelector("input").value = "";
    $("pages").classList.remove("is-read");
    if (run) { run.stop(); run.key = ""; }
    run = null;
    graph = null;
    clearInterval(clock);
    skipped();
    switching = opening = false;
    wanted = null;
    clearRecordingError();
    document.body.classList.remove("is-switching");
    notice();
    offerLast();
    stage("ask");
    return true;
  },
  "again-reading": () => {
    if (run.paused?.kind === "account") { run.stop(); return stage("key"); }
    run.stop();
    run = new Run({ paper, provider: run.provider, model: run.model, key: run.key, example: run.example });
    read();
  },
  pause: () => run.pause("user"),
  onward: () => { run.settle(false); remember({ graph }); },      // on without the activity that failed
  picture: () => download(`${slug()}-you-and-ai.png`, savePicture({ board, data, title: graph.title || paper.name, line: poster, by: `${run.example?.label || run.model} (${CONDITION[run.condition]})` })),
  bundle: () => download(`${slug()}-you-and-ai.zip`, run.bundle().then((zip) => new Blob([zip], { type: "application/zip" }))),
  local: () => $("local").showModal(),
  // A visitor shares a run with us. The page sends nothing: it saves a file, and the e-mail is the visitor's own.
  share: () => {
    const title = graph.title || paper.name, file = shared();
    const words = ["Hello,", "", `I would like to share a run of “Are You Doomed by AI?” with you. The file ${file} is attached.`, "", `Paper: ${title}`,
      `Model: ${run.model}, ${CONDITION[run.condition]}`, "Link to the paper and its license: ", "",
      "I am the first author or the corresponding author. All authors agree, and the paper and this run can be shown in public.", ""].join("\n");
    $("share-mail").href = `mailto:${$("share").dataset.to}?subject=${encodeURIComponent(`A run to share: ${title}`)}&body=${encodeURIComponent(words)}`;
    $("share-said").textContent = "";
    $("share").showModal();
  },
  "share-save": async () => {      // what the page has kept of this run (store.js): its record and its answers. The key is not kept.
    const text = JSON.stringify({ saved: new Date().toISOString(), run: { last: await store.saved() }, answers: Object.fromEntries(await store.answers()) });
    let blob = new Blob([text], { type: "application/json" });
    if (globalThis.CompressionStream) blob = new Blob([await new Response(blob.stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer()], { type: "application/gzip" });
    await download(shared(), blob);
    $("share-said").textContent = `Saved ${shared()} to your downloads. Attach it to the e-mail.`;
  },
  "close-share": () => $("share").close(),
  "close-local": () => $("local").close(),
  "copy-local": async () => {
    const lines = all("#local-commands code").map((c) => c.textContent).join("\n");
    try { await navigator.clipboard.writeText(lines); document.querySelector("[data-act=copy-local]").textContent = "Copied"; } catch { /* the commands stay on the screen */ }
  },
  resume: openLast,
  example: openExample,
  skip: () => playExample(true),
  add: () => edit(null),
  back: backToGraph,
  undo,
  redo,
  watch: () => playExample(false),
};

// Move the keyboard starting point without adding a fragment to the Back stack.
document.querySelector("a.skip").addEventListener("click", (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
  e.preventDefault();
  $("main").focus({ preventScroll: true });
  $("main").scrollIntoView({ block: "start" });
});
addEventListener("click", (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  if (act === "home") {      // the name of the site above the graph: back to its first page, without loading the page again
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;      // a new tab or window is the visitor's choice
    e.preventDefault();
    return acts.restart();
  }
  if (act) acts[act]();
});
/* The browser's Back does what the name of the site above the graph does: it leads to the first page, where the last run is
   offered again. A run that is working asks first, and a no keeps it. On the first page, Back leads away from the site. */
addEventListener("popstate", (e) => {
  if (e.state?.inside) {
    entered = true;
    if (forwardView && document.body.dataset.stage === "ask") restoreView(forwardView);
    return;
  }
  if (!e.state?.first || !entered) return;
  entered = false;
  const at = document.body.dataset.stage;
  if (at === "ask" && !forwardView) { ++visit; return window.history.back(); }
  // What was still on its way counts as there, so that the next Forward leads to it: the visitor's own run while the first page is
  // still on the screen, and the graph or the result of a recording.
  // The selection can already have changed while the last loaded recording is still on screen.
  const view = at === "ask" ? forwardView : {
    at: skipping ? "done" : opening && run?.example?.graph ? "graph" : at,
    example: run?.example, selection: wanted ?? chosen, sample: turning ?? sample,
  };
  if (acts.restart()) {
    forwardView = view;
  } else {      // The visitor chose to stay with the run.
    window.history.pushState({ inside: true }, "");
    entered = true;
  }
});

// Forward reopens an example locally. Never keep a key or repeat a paid request for navigation.
function restoreView({ at, example, selection, sample: paperAt }) {
  ++visit;
  if (!example) {
    if (at === "key" || at === "read") return showPaper();
    return openLast();
  }
  showExample(example);
  // Reuse the ordinary selection and its pending download. Playback waits for it via ready.
  if (paperAt !== undefined && paperAt !== example.of) turnTo(paperAt);      // another paper was on its way: it is asked for again
  else if (selection !== example.at) choose(selection);
  if (at === "graph" || at === "run" || at === "done") playExample(at === "done");      // a replay that was left: its graph
}
addEventListener("beforeunload", (e) => { if (atWork()) e.preventDefault(); });

/** From the result back to the graph of the same paper, to change the graph or what AI works with, and to run again. The answers
    so far are kept, so that the same questions to the model are answered without a new call. What did not finish is asked again. */
async function backToGraph() {
  if (!run || run.example || document.body.dataset.stage !== "done") return;
  const was = run;
  const open = [...was.state].filter(([, s]) => !["labeled", "empty"].includes(s.side.ai?.value)).map(([id]) => id);
  const again = open.flatMap((id) => ["node", "convert", "label"].map((step) => `${step}/${was.condition}/${id}|`));
  const kept = [...was.known].filter(([key]) => !again.some((p) => key.startsWith(p)));
  await Promise.all(again.map((p) => store.drop(p)));
  if (run !== was) return;
  was.stop();
  run = new Run({ paper, provider: was.provider, model: was.model, key: was.key, condition: was.condition, limit: was.limit, cap: was.cap, graphSource: was.graphSource, kept, free: kept.map(([key]) => key),
    given: was.given, reviewed: was.reviewed, seen: was.seen });      // the task briefs that the visitor changed, and those that the visitor has seen
  // the drawing of the graph is replayed from what is kept, so that the folder of the run has it again
  const mine = run;
  try { if (kept.some(([key]) => key.startsWith("graph|"))) await mine.read(); else await mine.begin(); }
  catch { if (run !== mine) return; await mine.begin(); }
  if (run !== mine) return;
  const own = ownLimit ? $("limit").value : null;      // a cap that the visitor set stays
  showBoard();
  if (own) { $("limit").value = own; ownLimit = true; }
}

/* ---- the last run in this browser, and the recorded example */

async function offerLast() {
  const last = await store.saved();
  const b = light.querySelector("[data-act=resume]");
  b.hidden = !last?.graph;
  if (last?.graph) b.textContent = `${last.finished || last.started === false ? "Back to" : "Continue"} “${(last.title || last.name).slice(0, 60)}”`;
  light.querySelector("[data-act=example]").hidden = !recordings.length;
  darkCopy();
}
async function openLast() {
  const turn = ++visit;
  const last = await store.saved();
  if (!last?.graph || turn !== visit) return;
  const kept = await store.answers();
  if (turn !== visit) return;
  paper = { name: last.name, text: last.text, doc: null };
  run = new Run({ ...last, paper, kept });
  const mine = run;
  history = last.history || { prep: [], redo: [] };
  graph = last.graph;
  if (last.started === false) {      // the visitor left at the graph: back to it, and the reading is not paid again
    try { if ([...mine.known.keys()].some((key) => key.startsWith("graph|"))) await mine.read(); else await mine.begin(); }
    catch { if (turn !== visit) return; await mine.begin(); }
    if (turn === visit) showBoard();
    return;
  }
  await mine.begin();
  if (turn !== visit) return;
  await mine.recall();      // nothing is asked for again, and all of it is part of what this run cost
  if (turn !== visit) return;
  if (!last.finished) mine.began -= (await store.time()) || 0;      // the clock goes on from where it stood
  if (turn !== visit) return;
  showBoard();
  work(true);
}
async function openExample() {
  const turn = ++visit;
  turning = null;
  notice("Opening the recording …");
  // If the thumbnail sheet is unavailable, show the paper's text.
  try {
    const [example, doc] = await Promise.all([recording(chosen), pagesOf(sample)]);
    if (turn !== visit) return;
    paper = { name: example.name, text: example.paper, doc };
    warmUp();
    showExample(example);
  } catch {
    if (turn === visit) notice("The recording could not be loaded. Check your connection and choose “Watch an example” to try again.", true);
  }
}

function showExample(example) {
  notice();
  take(example);
  stage("key");
  dealPages(paper.doc, $("pages"), paper.text);
}
/** This recording is the one that the introduction is about. `paper` is its paper already. */
function take(example) {
  turning = null;
  shelve(example.of);
  chosen = example.at;
  $("example-error").hidden = true;
  introduce(example);
  run = runOf(example);
  history = { prep: [], redo: [] };
  showChoice();
  showSample();
  showPages();
}

/* ---- the recordings of the example. Each is a run of the same paper, with the same graph, passages, and briefs, by another
   model or under the other condition (build.py checks that, and names each in the row). The visitor chooses the recording
   with the introduction and at the result. */

// The pages of a paper of the example, from its picture. If the picture is unavailable, the page shows the paper's text.
const pagesOf = (of) => picturedPages(new URL(`./example/${papers[of].folder}pages.webp`, import.meta.url), ...papers[of].pages).catch(() => null);
const loaded = new Map();      // file -> the recording, from the moment it is asked for
function recording(i, of = sample) {
  const file = papers[of].folder + papers[of].recordings[i].file;
  if (!loaded.has(file)) {
    loaded.set(file, fetch(new URL(`./example/${file}`, import.meta.url)).then((r) => { if (!r.ok) throw new Error(`The recording could not be loaded (${r.status}).`); return r.json(); })
      .then((example) => Object.assign(example, { at: i, of }))      // its place in the row, and its paper
      .catch((e) => { loaded.delete(file); throw e; }));
  }
  return loaded.get(file);
}
function runOf(example) {
  example.skip = false;      // a recording that was skipped before plays at its own speed again
  // lost: what the recorded run used for calls whose answers the recording does not hold, so that its cost is that of the whole run
  return new Run({ paper, provider: example.provider, model: example.model, condition: example.condition, example, graphSource: example.graph ? "given" : "model", lost: example.lost || null });
}
/** The words under "A recorded run." Those that the recording names in `link` lead to the website of the paper. */
function introduce(example) {
  const text = example.intro || `AI read this paper and redid each of its research activities with ${example.label}. You can watch the recording (faster than the actual run). No key needed.`;
  // The paired recordings share this introduction except for the model name. Size the
  // grid from the names we already have, so a different line break never moves the buttons.
  const copy = $("example-copy");
  if (pairs && !copy.querySelector(".lead-size")) {
    const models = new Set(recordings.map((r) => r.model));
    for (const model of models) {
      copy.append(el("p", { className: "lead lead-size", "aria-hidden": "true" }, text.replace(example.label, () => model)));
    }
  }
  const at = example.link ? text.indexOf(example.link) : -1;
  $("example-lead").replaceChildren(...(at < 0 ? [text]
    : [text.slice(0, at), el("a", { href: example.href || data.project, target: "_blank", rel: "noopener" }, example.link), text.slice(at + example.link.length)]));
  $("example-watch").textContent = example.watch || "Watch AI read it";
}

/** The recordings that can be shown, as a row of choices; null if there is only one. A row stands with the
    introduction of the example and one with its result, and one beside "AI" in the panel of an activity and of the two
    abstracts. All rows show the same choice. Recordings in pairs: the row has the models and, under them, the two
    conditions; a choice in one part keeps the choice of the other. The conditions have their name before them and are
    drawn as one switch (style.css), so that they are not taken for two more models. */
function models(name) {
  if (recordings.length < 2) return null;
  if (pairs) {
    const part = (kind, legend, group, labels, at, to, word = null) => el("fieldset", { className: `chips models-${kind}` }, el("legend", { className: "visually-hidden" }, legend),
      el("div", {}, word && el("span", { className: "models-word", "aria-hidden": "true" }, word), ...labels.map((label, i) => el("label", { className: "chip" },
        el("input", { type: "radio", name: group, value: String(i), checked: i === at, onchange: () => choose(to(i)) }), el("span", {}, label)))));
    return el("div", { className: "models models-two" },
      part("of", "The model whose recording is shown", name, recordings.filter((r, i) => i % 2 === 0).map((r) => r.model), chosen >> 1, (i) => 2 * i + headed() % 2),
      part("under", "The condition of the recording that is shown", `${name}-under`, [recordings[0].under, recordings[1].under], chosen % 2, (i) => headed() - headed() % 2 + i, "Condition"));
  }
  // more than three recordings: the row is too wide to stand beside "AI" in a panel, and its choices stand closer (style.css)
  const row = el("fieldset", { className: `chips models${recordings.length > 3 ? " models-many" : ""}` }, el("legend", { className: "visually-hidden" }, "The recording that is shown"),
    el("div", {}, ...recordings.map((r, i) => el("label", { className: "chip" },
      el("input", { type: "radio", name, value: String(i), checked: i === chosen, onchange: () => choose(i) }),
      // recordings of both conditions: the model, and under it the condition (the comma is for a reader that does not see the lines)
      el("span", {}, ...(r.under ? [r.model, el("i", { className: "visually-hidden" }, ", "), el("small", {}, r.under)] : [r.label]))))));
  return row;
}
const headed = () => wanted ?? chosen;      // the recording that the rows show: during a change, the last choice
const showChoice = () => {
  const to = headed();
  for (const input of all(".models input")) input.checked = Number(input.value) === (input.closest(".models-of") ? to >> 1 : input.closest(".models-under") ? to % 2 : to);
  // an arrow key has moved the focus to a choice that is not carried out, for example during a change: the focus goes back, too
  const at = document.activeElement;
  if (at?.matches(".models input:not(:checked)")) at.closest("fieldset").querySelector("input:checked")?.focus({ preventScroll: true });
};
/** The rows of the recordings of the paper that is shown, with the introduction and with the result. */
function rows() {
  for (const row of all("#example-intro .models, #models-done")) row.remove();
  for (const size of all("#example-copy .lead-size")) size.remove();      // the room for the longest introduction was that of the other paper
  if (recordings.length < 2) return;
  $("example-copy").before(models("model-intro"));
  $("done-title").before(Object.assign(models("model-done"), { id: "models-done" }));
}
rows();

/* ---- the papers of the example. The visitor chooses the paper with the introduction, above the row of its recordings. */

/** The page has the recordings of this paper of the example. */
function shelve(of) {
  if (of === undefined || of === sample) return;
  sample = of;
  recordings = papers[of].recordings;
  pairs = paired(recordings);
  chosen = 0;
  wanted = null;
  rows();
}
const showSample = () => {
  const to = turning ?? sample;
  for (const input of all(".samples input")) input.checked = Number(input.value) === to;
  const at = document.activeElement;      // as in showChoice: the keyboard does not stay on a choice that is not carried out
  if (at?.matches(".samples input:not(:checked)")) document.querySelector(".samples input:checked")?.focus({ preventScroll: true });
};
if (papers.length > 1) {
  $("example-intro").querySelector("h2").after(el("fieldset", { className: "chips samples" }, el("legend", { className: "visually-hidden" }, "The paper of the example"),
    el("div", {}, el("span", { className: "models-word", "aria-hidden": "true" }, "Paper"), ...papers.map((p, i) => el("label", { className: "chip" },
      el("input", { type: "radio", name: "sample", value: String(i), checked: i === sample, onchange: () => turnTo(i) }), el("span", {}, p.short))))));
}

/** With the introduction, to another paper of the example: its first recording and the picture of its pages are loaded, and
    the row of its recordings takes the place of the other one. Of several choices in a row only the last one is carried out.
    Until the other paper is there, the one on the screen stays, and "Show the activity graph" waits (ready). */
function turnTo(i) {
  if (i === (turning ?? sample) || opening || skipping || switching || !run?.example || document.body.dataset.stage !== "key") return showSample();
  const turn = ++visit;
  ++asked;      // a recording that was chosen before and is still on its way is not carried out any more
  $("example-error").hidden = true;
  if (i === sample) {      // back to the paper that is still there, while the other one was on its way
    turning = null;
    ready = Promise.resolve();
    introduce(run.example);
    chosen = run.example.at;
    showChoice();
    return showSample();
  }
  turning = i;
  showSample();
  $("example-lead").textContent = `Loading ${papers[i].short} …`;
  ready = Promise.all([recording(0, i), pagesOf(i)]).then(([example, doc]) => {
    if (turn !== visit) return;
    paper = { name: example.name, text: example.paper, doc };
    take(example);      // the stage stays, and the page where the visitor has scrolled to
    dealPages(paper.doc, $("pages"), paper.text);
  }, () => {
    if (turn !== visit) return;
    turning = null;
    showSample();
    introduce(run.example);
    $("example-error").textContent = `Could not load ${papers[i].short}. You can still watch ${papers[sample].short}, or check your connection and select the other paper again.`;
    $("example-error").hidden = false;
  });
}

function choose(i) {
  const at = document.body.dataset.stage;
  if (switching) wanted = i;      // arrow keys go through the row: every recording on the way would be loaded, so only the last choice is
  if (switching || skipping || opening || turning !== null || i === chosen || !run?.example || (at !== "key" && at !== "done")) return showChoice();
  if (at === "done") return switchTo(i);
  // With the introduction: the recording that is going to be watched. Of several choices in a row only the last one is carried
  // out, and whatever comes of it, the row then shows the recording that is there.
  const turn = ++asked;
  $("example-error").hidden = true;
  $("example-lead").textContent = `Loading ${recordings[i].label} …`;
  chosen = i;
  showChoice();
  const settle = () => { if (turn !== asked) return; if (run?.example) chosen = run.example.at; showChoice(); };
  ready = recording(i).then((example) => {
    if (turn === asked && run?.example && document.body.dataset.stage === "key") { run = runOf(example); introduce(example); }
    settle();
  }, () => {
    if (turn !== asked) return;
    settle();
    introduce(run.example);
    $("example-error").textContent = `Could not load ${recordings[i].label}. You can still watch ${recordings[chosen].label}, or check your connection and select the other recording again.`;
    $("example-error").hidden = false;
  });
}

function clearRecordingError() {
  const error = document.querySelector(".recording-error");
  if (!error) return;
  const inDock = error.closest("#models-done");
  error.remove();
  if (inDock) fitBar();
}

/** At the result of the example, to the result of another of its recordings: the same paper as another model redid it. The
    pipeline gets the recorded replies at once, as when a recording is skipped. What is on the screen stays until the other
    result is ready (finished), and a panel that is open then shows the same activity, or the abstract, of the other one. */
async function switchTo(i) {
  const before = chosen, was = run;
  let next = null;
  clearRecordingError();
  switching = true;
  chosen = i;
  showChoice();
  document.body.classList.add("is-switching");
  const said = $("spoken").textContent;
  $("spoken").textContent = `Loading ${recordings[i].label} …`;
  say($("detail"), $("spoken").textContent);
  try {
    const example = await recording(i);
    if (run !== was) return;      // the visitor has left the example meanwhile, here and below
    was.stop();
    clearInterval(clock);
    next = run = runOf(example);
    example.skip = true;
    await next.begin();
    if (run !== next) return;
    graph = example.graph;
    await next.skip();
    if (run !== next) return;
    $("start-hint").textContent = example.note || "";
    start();
  } catch (e) {
    if (run === was) {      // the other recording could not be loaded: the result on the screen stays
      switching = false;
      document.body.classList.remove("is-switching");
      chosen = was.example.at ?? before;
      const on = document.activeElement?.matches(".models input") ? document.activeElement : null, to = wanted;
      wanted = null;
      showChoice();
      $("spoken").textContent = said;
      say($("detail"), "");
      if (to !== null && to !== chosen && to !== i) return void switchTo(to);      // the visitor has gone on to another one meanwhile
      // The keyboard stays on the choice that failed, which is not checked: the next arrow key leads on from there, and not back into it.
      on?.focus({ preventScroll: true });
      const row = document.querySelector("#detail[open] .models") || $("models-done");
      row.append(el("p", { className: "recording-error trouble", role: "alert" },
        `Could not load ${recordings[i].label}. Check your connection and select it again to retry.`));
      if (row === $("models-done")) fitBar();
      return;
    }
    if (!next || run !== next) return;
    notSwitched();
    stopped({ kind: "broken", message: e.message });
  }
}
/** The other recording could not be shown: the page says so where the work is shown, as it does for any other failure. */
function notSwitched() {
  switching = false;
  wanted = null;
  document.body.classList.remove("is-switching");
  if ($("detail").open) $("detail").close();
  stage("run");
}
function reopen() {
  if (!$("detail").open || !opened) return;
  if (opened === "abstracts") abstracts(); else detail(opened);
}

await offerLast();
