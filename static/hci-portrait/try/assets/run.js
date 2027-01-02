/* One run: which step of the pipeline comes when, and who answers its questions. The steps themselves are the
   released Python (engine/web.py). Here are only the order of the steps, the calls that are open at the same
   time, the spending limit, and what happens when a provider is busy or the connection is lost. */
import { python } from "./engine.js";
import { callModel, dollars, ModelError } from "./models.js";
import { endStudy, prepare as prepareSandbox, runCode } from "./sandbox.js";
import * as store from "./store.js";

const AT_ONCE = 8;
const PARTS = ["input", "output", "written", "reread"];      // the token counts of a reply (models.js)
// A text as the pipeline takes it, and the words of a task brief, by which a brief that the visitor has seen is known again.
const plain = (text) => String(text ?? "").replace(/\r\n?/g, "\n").trim();
const words = (brief) => JSON.stringify([plain(brief?.task), plain(brief?.background)]);
const RANK = { graph: 0, graph_fix: 0, extract: 1, brief: 1, conversion: 3, annotation: 4 };   // all other calls: 2
const CODE = new Set(["system_tool_implementation", "algorithm_model_development", "statistical_quantitative_analysis"]);
const seconds = (s) => new Promise((go) => setTimeout(go, s * 1000));
const nodeOf = (job) => job.split("/").pop();
class Dropped extends Error {}      // a call that waited for a place and is not made, because its step has failed
function gate() {
  const g = {};
  g.passed = new Promise((go) => { g.open = go; });
  return g;
}

export class Run {
  constructor({ paper, provider, model, key = "", condition = "ai-alone", limit = 5, example = null, kept = [], free = [], lost = null, passed = [], cap = null, reviewed = null, seen = null, graphSource = "model", given = null }) {
    Object.assign(this, { paper, provider, model, key, condition, limit, example, graphSource });      // graphSource: model, edited, or given
    this.given = given || example?.given || null;      // passages and briefs that came with the paper, by activity
    this.graph = null;
    this.known = new Map(kept);       // answers, by the key of the question
    this.free = new Set(free);        // the keys of answers that an earlier run on this paper paid for: they do not count again
    this.asked = new Map();
    this.counted = new Set();         // the keys of the answers whose tokens are in the sums below
    this.state = new Map();           // activity -> { prepared, ai, labels: { ai }, side: { ai } }
    // what this run paid for answers that "Try again" has dropped since: kept with the run, and the sums below start from it
    this.lost = { calls: 0, input: 0, output: 0, written: 0, reread: 0, ...lost };
    ({ calls: this.calls, input: this.input, output: this.output } = this.lost);
    ({ written: this.written, reread: this.reread } = this.lost);      // of the input, what a provider wrote to its cache and read from it (models.js)
    this.began = 0;
    this.pausedAt = 0;
    this.stopped = new AbortController();
    this.paused = null;
    this.line = [];                   // calls that wait for a place
    this.open = 0;
    this.room = AT_ONCE;
    this.quiet = 0;                   // no new call before this time
    this.refusals = 0;                // "too many requests", one after the other
    this.fine = 0;
    this.listeners = {};
    this.failures = [];               // activities that have failed and wait for the visitor's word
    this.passed = new Set(passed);    // the failed activities that the visitor went on without
    this.cap = cap || null;           // the most participants that a study simulates, if the visitor set a limit (engine/web.py)
    // The visitor has seen the task briefs before AI gets them. A run that was kept before the page asked for this review has
    // answers of its activities already, and is not held up.
    this.reviewed = reviewed ?? [...this.known.keys()].some((key) => key.startsWith("node/"));
    // The task briefs as they were when the visitor passed the review, by activity. A later pass of the same paper (after
    // "Back to the graph") stops again only if a brief is not among them: that of a new activity, or a new draft.
    this.seen = seen || null;
    this.reviewing = null;            // the gate that "Start the work" opens, while the run waits at the review
    this.briefs = {};                 // the task brief of every activity, as the pipeline has it: { task, background, ... }
    this.flags = {};                  // by activity: words that its brief shares with the paper's passages about it
  }

  on(name, listener) { (this.listeners[name] ||= []).push(listener); return this; }
  tell(name, detail) { for (const f of this.listeners[name] || []) f(detail); }
  /** How long the work has gone on, without the time in a pause. */
  get elapsed() { return Math.max(0, (this.paused ? this.pausedAt : Date.now()) - this.began); }
  get cost() {
    const price = this.example?.price;      // the list prices at the time of the recording, in the order of models.js
    if (!price) return dollars(this.provider, this.model, this.input, this.output, this.written, this.reread);
    const [plain, out, toWrite = plain, toRead = plain] = price;
    return ((this.input - this.written - this.reread) * plain + this.written * toWrite + this.reread * toRead + this.output * out) / 1e6;
  }

  /* ---- who answers */

  /** Waits for a place among the open calls. Earlier steps of the pipeline go first. */
  async place(rank, m = null) {
    const ready = new Promise((go, drop) => {
      const at = this.line.findIndex((x) => x.rank > rank);
      this.line.splice(at < 0 ? this.line.length : at, 0, { rank, go, drop, job: m?.job, key: m?.key });
    });
    this.next();
    await ready;
    this.stopped.signal.throwIfAborted();
  }
  next() {
    clearTimeout(this.timer);
    if (this.paused || this.stopped.signal.aborted || !this.line.length) return;
    const rest = this.quiet - Date.now();
    if (rest > 0) { this.timer = setTimeout(() => this.next(), rest + 20); return; }
    if (!this.example) {
      if (!this.key) return this.pause("account", "Enter your key to continue.");
      if (this.cost !== null && this.cost >= this.limit) return this.pause("limit", `This run has reached your limit of $${this.limit}.`);
    }
    while (this.line.length && this.open < this.room) { this.open++; this.line.shift().go(); }
  }
  pause(kind, message = "", more = {}) {
    if (this.paused) return;
    this.paused = { kind, message, ...more };
    this.pausedAt = Date.now();
    this.tell("pause", this.paused);
  }
  resume(changes = {}) {
    Object.assign(this, changes);
    if (this.paused && this.began) this.began += Date.now() - this.pausedAt;
    this.paused = null;
    this.quiet = 0;
    this.tell("resume");
    this.next();
    this.tellFailure();
  }
  stop() {
    this.stopped.abort();
    for (const { go } of this.line.splice(0)) go();
  }

  async askModel(m) {
    const about = { node: nodeOf(m.job), purpose: m.purpose, who: m.scope, job: m.job };
    // Replies without text are paid for as well. Their tokens count at once, so that the cost and the limit hold, and stay
    // with the answer that follows (empties), so that the cost is the same after the page was closed.
    const empties = { input: 0, output: 0, written: 0, reread: 0 };
    let empty = 0;
    const kept = (a) => (empty ? { ...a, empties } : a);
    for (let lost = 0; ;) {
      await this.place(RANK[m.purpose] ?? 2, m);
      this.tell("call", about);
      try {
        const reply = await (this.example ? this.replay(m, about) : callModel({
          provider: this.provider, model: this.model, key: this.key, messages: m.messages, signal: this.stopped.signal,
          onText: (text) => this.tell("text", { ...about, text }),
        }));
        this.refusals = 0;
        if (++this.fine % 4 === 0 && this.room < AT_ONCE) this.room++;
        return kept(reply);
      } catch (e) {
        if (!(e instanceof ModelError)) throw e;
        // what the provider says a declined request used stays with the answer, so that it is part of the cost (answer)
        if (e.kind === "refused") return kept({ refused: e.message, ...Object.fromEntries(PARTS.filter((part) => e.used?.[part]).map((part) => [part, e.used[part]])) });
        if (e.kind === "failed") return kept({ error: e.message });
        if (e.kind === "empty") {
          for (const part of PARTS) { empties[part] += e.used?.[part] || 0; this[part] += e.used?.[part] || 0; }
          this.tell("spent");
          // A reply that used up all the tokens it may have before any text (a model that thinks to the end) costs as much as
          // a long reply, every time. The page does not repeat such a call by itself: the visitor decides.
          const spent = /^(MAX_TOKENS|length|max_tokens)$/.test(e.finish || "");
          if (++empty <= 2 && !spent) continue;
          // A participant's turn without text. The released pipeline gets the empty text from its provider and goes on by its
          // own rules: a participant who uses a system is asked to try again (studies.py). So the page hands the empty turn
          // to the pipeline. Only for Gemini, which does this when it tries to call a function in place of writing, and which
          // takes a conversation with an empty turn; another provider may refuse one. For every other call, a reply without
          // text is a failure.
          if (m.purpose === "participant" && this.provider === "google") return kept({ text: "", model: this.model, finish: e.finish || "", input: 0, output: 0, ms: 0 });
          const cost = spent ? dollars(this.provider, this.model, e.used?.input || 0, e.used?.output || 0, e.used?.written || 0, e.used?.reread || 0) : null;
          return kept({ error: e.message + (spent ? ` The page did not try again by itself${cost ? `: one such reply costs about $${cost.toFixed(2)}` : ""}.` : "") });
        }
        if (e.kind === "account") this.pause("account", e.message);
        else if (e.kind === "busy") {
          // fewer calls at once, and none for a while: 3, 6, 12, ... seconds as long as no call gets through
          if (Date.now() > this.quiet) {
            this.room = Math.max(1, Math.ceil(this.room / 2));
            this.quiet = Date.now() + 1000 * (e.wait || Math.min(60, 3 * 2 ** this.refusals++));
          }
          this.tell("busy", e.message);
          if (this.refusals > 8) { this.refusals = 0; this.pause("busy", e.message); }
        } else if (++lost > 4) { lost = 0; this.pause("lost", e.message); } else await seconds([2, 5, 10, 20][lost - 1]);
      } finally {
        this.open--;
        this.next();
      }
    }
  }

  /** The recorded reply of an example, at a speed that can be watched. */
  async replay(m, about) {
    const a = this.example.answers[m.key];
    if (!a) return { error: "This reply is not part of the recording." };
    const time = m.purpose.startsWith("graph") ? 12000 : Math.min(6000, Math.max(600, (a.ms || 8000) / this.example.speed)), began = performance.now();
    for (;;) {
      if (this.example.skip) return a;
      await seconds(0.06);
      this.stopped.signal.throwIfAborted();
      const part = (performance.now() - began) / time;
      if (part >= 1) return a;
      if (a.text) this.tell("text", { ...about, text: a.text.slice(0, Math.ceil(a.text.length * part)) });
    }
  }

  async answer(m) {
    let a = this.known.get(m.key);
    const asked = !a && m.kind === "model" && !this.example;      // a call of this visit: its empty replies are counted already (askModel)
    if (!a) {
      if (m.kind === "model") a = await this.askModel(m);
      else {
        this.tell("call", { node: nodeOf(m.job), purpose: m.kind, who: m.scope, job: m.job });
        a = this.example ? this.example.answers[m.key] : await runCode(m, this.stopped.signal);
      }
      this.stopped.signal.throwIfAborted();
      this.known.set(m.key, a);
      if (!this.example) store.keep(m.key, a);
    }
    if (m.kind === "model" && !this.free.has(m.key) && !this.counted.has(m.key)) {
      this.counted.add(m.key);
      this.calls++;
      for (const part of PARTS) this[part] += (a[part] || 0) + (asked ? 0 : a.empties?.[part] || 0);
      this.tell("spent");
    }
    await python("learn", m.key, JSON.stringify(a));
  }

  /** Counts the kept answers under a prefix that this run paid for and does not ask for again: those of the reading of the
      graph, when a run is opened again after the page was closed. */
  recount(prefix) {
    for (const [key, a] of this.known) {
      if (!key.startsWith(prefix) || this.free.has(key) || this.counted.has(key) || a.stdout !== undefined || a.result !== undefined) continue;
      this.counted.add(key);
      this.calls++;
      for (const part of PARTS) this[part] += (a[part] || 0) + (a.empties?.[part] || 0);
    }
    this.tell("spent");
  }

  /** A run that is opened again: the pipeline gets all kept answers at once, and they count at once as what the run has
      cost. The page is back where it was without a step taking its time, and without the cost going up again as if it
      were paid again. */
  async recall() {
    this.recount("");
    await python("learn_many", JSON.stringify(Object.fromEntries(this.known)));
  }

  /** Skips a recording to its end: the pipeline gets all recorded replies at once, and its steps run through without waiting. */
  async skip() {
    this.example.skip = true;
    // the replies that the pipeline now uses without asking count as well, so that the cost is that of the whole recording
    for (const [key, a] of Object.entries(this.example.answers)) {
      if (this.counted.has(key) || a.stdout !== undefined || a.result !== undefined) continue;      // not the runs of code
      this.counted.add(key);
      this.calls++;
      for (const part of PARTS) this[part] += (a[part] || 0) + (a.empties?.[part] || 0);
    }
    await python("learn_many", JSON.stringify(this.example.answers));
  }

  /** Repeats a step until all its questions are answered. */
  async finish(id, step, given = {}, part = null) {
    for (;;) {
      this.stopped.signal.throwIfAborted();
      const r = JSON.parse(await python("step", JSON.stringify({ id, step, with: given })));
      if (r.status !== "waiting") return r;
      part?.(r.result);
      for (const m of r.missing) {
        if (this.asked.has(m.key)) continue;
        const a = this.answer(m);
        a.catch(() => {});      // a call that is dropped (unqueue) has nobody waiting for it
        this.asked.set(m.key, a);
      }
      await Promise.race(r.missing.map((m) => this.asked.get(m.key)));
      await seconds(0.02);      // answers that arrive together are used together
    }
  }

  /* ---- the steps */

  /** Hands the paper to the pipeline. */
  async begin() {
    this.began = Date.now();
    await python("start", JSON.stringify({
      provider: this.example?.provider || this.provider, model: this.model, paper: this.paper.text,
    }));
  }

  /** Hands the paper to the pipeline and lets the model draw the activity graph. */
  async read() {
    await this.begin();
    const r = await this.finish("graph", "graph");
    if (r.status === "failed") throw new Error(r.error);
    return r.result;
  }

  /** Everything after the visitor has seen the graph. */
  async reproduce(graph) {
    this.graph = graph;
    this.byId = new Map(graph.nodes.map((n) => [n.id, n]));
    if (!this.example && graph.nodes.some((n) => CODE.has(n.activity_type))) prepareSandbox().catch(() => {});
    for (const n of graph.nodes) this.state.set(n.id, { prepared: gate(), ai: gate(), labels: {}, side: {}, limited: false });
    const ready = (result) => { for (const id of result?.ready || []) this.state.get(id).prepared.open(); };
    // A visitor's own paper: the run stops when every task is prepared, so that the visitor can read the task briefs, and
    // change them, before AI gets them. The released pipeline asks for this review (REVIEW.md of its preparation), and in
    // the paper people did it. Until then no activity starts. A recording was reviewed before it was made.
    // A run that was reviewed stops again only for briefs that the visitor has not seen (seen, below).
    const first = !this.example && !this.reviewed, later = !this.example && this.reviewed && Boolean(this.seen), hold = first || later;
    const work = Promise.all(graph.nodes.map(async (n) => {
      await this.state.get(n.id).prepared.passed;
      await this.redo(n);
    }));
    work.catch(() => {});      // it is awaited below; until then a failure in it is not a loose end
    let result = await this.prepare(hold ? null : ready);
    const unseen = later ? Object.keys(this.briefs).filter((id) => this.seen[id] !== words(this.briefs[id])) : [];
    if (first || unseen.length) {
      const review = this.reviewing = gate();
      this.pause("review", "", { flagged: Object.keys(this.flags).length, ...(later ? { unseen } : {}) });
      await review.passed;      // proceed() has taken this.reviewing away
      result = this.prepared || result;
      this.reviewed = true;
    }
    if (!this.example && this.reviewed) {      // what the visitor has seen now, and what a run that was reviewed earlier works with
      this.seen = Object.fromEntries(Object.entries(this.briefs).map(([id, brief]) => [id, words(brief)]));
      this.tell("dropped");      // kept with the run, so that it does not ask again when it is opened again
    }
    ready(result);
    await work;
    await this.summarize();
    this.tell("finished");
  }

  /** The passages and the task brief of every activity (engine/web.py, step_prepare). */
  async prepare(part) {
    const r = await this.finish("prepare", "prepare", { graph: this.graph, source: this.graphSource, given: this.given }, part);
    if (r.status === "failed") throw new Error(r.error);
    this.briefs = r.result.briefs || {};
    this.flags = r.result.flags || {};
    return r.result;
  }
  /** At the review, the visitor has changed a task brief: the pipeline gets it in place of the model's draft, as it gets a
      brief that comes with a paper (given). No model is asked. */
  async rewrite(id, task, background) {
    const now = this.briefs[id];
    [task, background] = [plain(task), plain(background)];
    if (task === plain(now.task) && background === plain(now.background)) return;      // saved as it is: nothing changes
    // The model's draft stays with a changed brief, so that a brief that is changed back to it counts as the draft again. A
    // changed brief that was kept before this has no draft with it: it stays a changed brief.
    const briefs = { ...(this.given?.briefs || {}) };
    const draft = briefs[id] ? briefs[id].draft : { task: plain(now.task), background: plain(now.background) };
    if (draft && task === draft.task && background === draft.background) delete briefs[id];
    else briefs[id] = { ...now, task, background, ...(draft ? { draft } : {}) };
    const given = { ...(this.given || {}), briefs };
    if (!Object.keys(briefs).length) delete given.briefs;
    this.given = Object.keys(given).length ? given : null;
    this.prepared = await this.prepare(null);
    this.tell("dropped");
  }
  /** "Start the work": the review is over. */
  proceed() {
    const review = this.reviewing;
    if (!review) return;
    this.reviewing = null;      // at once: from here the page shows the activities as waiting for their turn, not for the visitor
    this.resume();
    review.open();
  }

  /** The abstract of the paper that AI's work would make, and the abstract of the paper itself (engine/web.py,
      step_abstract). The result is shown without them if this step fails, or if a recording has no reply for it. */
  async summarize() {
    this.abstract = null;
    if (![...this.state.values()].some((s) => ["labeled", "empty", "unlabeled"].includes(s.side.ai?.value))) return;
    const r = await this.finish(`abstract/${this.condition}`, "abstract", { condition: this.condition });
    if (r.status === "done" && r.result.ai) this.abstract = r.result;
  }

  set(id, side, value, error = "") {
    const s = this.state.get(id);
    s.side[side] = { value, error };
    this.tell("activity", { id, side, value, error });
  }

  /** The calls of a step that still wait for a place are not made: the step has failed, and their answers would not be used. */
  unqueue(job) {
    for (const x of this.line.filter((y) => y.job === job)) {
      this.line.splice(this.line.indexOf(x), 1);
      this.asked.delete(x.key);
      x.drop(new Dropped());
    }
  }
  /** The answers of an activity that say a call failed (an empty reply, a refusal). */
  broken(id) {
    const job = `node/${this.condition}/${id}|`;
    return [...this.known].filter(([key, a]) => key.startsWith(job) && (a.error || a.refused)).map(([key]) => key);
  }
  /** Whether "Try again" goes on from the call that failed, however often: a model that gives no text for a call often
      does at a later try. Not when the activity failed by a rule of the pipeline: then it starts from its beginning. */
  resumable(id) { return this.broken(id).length > 0; }
  /** The activities that are skipped when this one has no output: under AI-Alone, all that build on it. */
  after(id) {
    const out = new Set([id]);
    if (this.condition === "ai-alone") for (let more = true; more;) {
      more = false;
      for (const n of this.graph.nodes) if (!out.has(n.id) && n.depends_on.some((d) => out.has(d))) { out.add(n.id); more = true; }
    }
    out.delete(id);
    return [...out];
  }
  /** An activity has failed. The run waits (no new call is made) until the visitor says whether AI tries it again. */
  decide(n, error) {
    return new Promise((go) => { this.failures.push({ id: n.id, error, go }); this.tellFailure(); });
  }
  tellFailure() {
    const f = this.failures[0];
    if (!f || this.paused || this.stopped.signal.aborted) return;
    this.pause("failed", f.error, { node: f.id, fresh: !this.resumable(f.id), skipped: this.after(f.id).length });
  }
  /** The visitor's word on the activity that the run waits for: try it again, or go on without it. */
  settle(again) {
    const f = this.failures.shift();
    if (!f) return;
    if (!again) this.passed.add(f.id);
    this.resume();
    f.go(again);
  }
  /** Before an activity is tried again. Where a call had failed, only that answer is dropped, and the activity goes on from
      there with the answers that it has, which are paid for. Otherwise all its answers are dropped, and it starts anew. */
  async forget(d) {
    const drop = (key) => {
      // this question is asked again, so its answer is paid for again and counts again; what the answer so far cost stays (lost)
      const a = this.known.get(key);
      if (a && this.counted.has(key)) { this.lost.calls++; for (const part of PARTS) this.lost[part] += (a[part] || 0) + (a.empties?.[part] || 0); }
      for (const kept of [this.asked, this.known, this.counted, this.free]) kept.delete(key);
    };
    this.passed.delete(d);
    if (this.resumable(d)) {
      for (const key of this.broken(d)) {
        drop(key);
        await Promise.all([python("forget", key), store.drop(key)]);
      }
      return;
    }
    for (const step of ["node", "convert", "label"]) {
      const job = `${step}/${this.condition}/${d}|`;
      // the kept answers too: after the run was opened again, the page has not asked for them itself (recall)
      for (const key of new Set([...this.asked.keys(), ...this.known.keys()])) if (key.startsWith(job)) drop(key);
      await Promise.all([python("forget", job), store.drop(job)]);
    }
  }

  /** The AI carries out one activity, once the activities that it builds on are there. */
  async redo(n) {
    const s = this.state.get(n.id);
    const first = this.condition === "ai-alone" ? n.depends_on : n.hard_depends_on.filter((d) => CODE.has(this.byId.get(d).activity_type));
    await Promise.all([...n.depends_on.map((d) => this.state.get(d).prepared.passed), ...first.map((d) => this.state.get(d).ai.passed)]);
    const job = `node/${this.condition}/${n.id}`;
    let r, value;
    for (;;) {
      this.set(n.id, "ai", "working");
      r = await this.finish(job, "node", { condition: this.condition, node: n.id, ...(this.cap ? { cap: this.cap } : {}) });
      endStudy(job);
      value = r.status === "failed" ? "failed" : r.result.status;
      s.limited = Boolean(r.result?.limited);      // the visitor's limit made this study smaller than AI designed it
      // A failed activity of one's own run: the visitor decides, before the activities that build on it are skipped.
      if (value !== "failed" || this.example || this.passed.has(n.id)) break;
      this.unqueue(job);
      this.set(n.id, "ai", "failed", r.error || r.result.error);
      if (!await this.decide(n, r.error || r.result.error)) break;
      await this.forget(n.id);
      this.tell("dropped");
    }
    if (value === "done") this.set(n.id, "ai", "written");
    else this.set(n.id, "ai", value, r.error || r.result.error);
    s.ai.open();
    if (value !== "done") return;
    await this.finish(`convert/${this.condition}/${n.id}`, "convert", { condition: this.condition, node: n.id });
    await this.label(n);
  }

  /** The categories of the codebook for what AI wrote. The passages of the paper are shown as they are, without categories. */
  async label(n) {
    const r = await this.finish(`label/${this.condition}/${n.id}`, "label", { side: this.condition, node: n.id });
    if (r.status === "failed") return this.set(n.id, "ai", "unlabeled", r.error);
    this.state.get(n.id).labels.ai = r.result;
    this.set(n.id, "ai", r.result.rows.length ? "labeled" : "empty");
  }

  /** Tries a failed activity again, and those that were skipped because of it. */
  async again(id) {
    const todo = [id], later = new Set();
    while (todo.length) {
      const d = todo.pop();
      if (later.has(d)) continue;
      later.add(d);
      for (const n of this.graph.nodes) if (n.depends_on.includes(d) && this.state.get(n.id).side.ai?.value === "skipped") todo.push(n.id);
    }
    for (const d of later) {
      const s = this.state.get(d);
      await this.forget(d);
      s.ai = gate();
      delete s.labels.ai;
      this.set(d, "ai", "waiting");
    }
    this.tell("dropped");
    await Promise.all([...later].map((d) => this.redo(this.byId.get(d))));
    await this.summarize();
    this.tell("finished");
  }

  async view(id) { return JSON.parse(await python("view", JSON.stringify({ node: id, condition: this.condition }))); }
  bundle() { return python("bundle"); }
}
