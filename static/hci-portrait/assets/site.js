// Switch the activity chart between distance and concentration. The table is
// complete without this script; the script only redraws bars from data attributes.
(() => {
  const table = document.getElementById("activity-chart");
  const controls = document.getElementById("chart-controls");
  if (!table || !controls) return;

  const views = {
    dist: {
      min: 0, max: 0.6, ticks: ["0", ".2", ".4", ".6"], head: "Distance",
      caption: "Mean Human\u2013AI distributional distance for each of the 27 research activities (0 = identical category distributions, 1 = no overlap). Lines show the range across the six AI groups.",
    },
    desc: {
      min: -0.6, max: 0.3, ticks: ["\u2212.6", "\u2212.3", "0", "+.3"], head: "Difference",
      caption: "Normalized category entropy on descriptive dimensions, AI minus Human-Authored. Negative values mean AI outputs were more concentrated. Lines show 95% paper-bootstrap intervals.",
    },
    eval: {
      min: -0.6, max: 0.3, ticks: ["\u2212.6", "\u2212.3", "0", "+.3"], head: "Difference",
      caption: "Normalized category entropy on evaluative dimensions, AI minus Human-Authored. Negative values mean AI outputs were more concentrated. Lines show 95% paper-bootstrap intervals.",
    },
  };
  const caption = document.getElementById("chart-caption");
  const ticks = [...table.querySelectorAll(".ticks")];
  const heads = [...table.querySelectorAll(".value-head")];
  const rows = [...table.querySelectorAll("tbody tr:not(.group-row)")];

  const fmt = (value, signed) => {
    const text = Math.abs(value).toFixed(3).replace(/^0/, "");
    if (Number(text) === 0) return text;
    if (value < 0) return "\u2212" + text;
    return signed && value > 0 ? "+" + text : text;
  };
  const clamp = (x) => Math.max(0, Math.min(100, x));

  function show(metric) {
    const view = views[metric];
    const span = view.max - view.min;
    const at = (x) => clamp(((x - view.min) / span) * 100);
    table.dataset.metric = metric;
    caption.textContent = view.caption;
    for (const head of heads) head.textContent = view.head;
    for (const row of ticks) {
      row.replaceChildren(...view.ticks.map((t) => Object.assign(document.createElement("span"), { textContent: t })));
    }
    for (const row of rows) {
      const raw = row.dataset[metric];
      const bar = row.querySelector(".bar");
      const whisker = row.querySelector(".whisker");
      const value = row.querySelector(".value");
      row.classList.toggle("no-data", !raw);
      if (!raw) { value.textContent = "n/a"; value.title = "No dimensions of this kind"; continue; }
      value.removeAttribute("title");
      const [v, lo, hi] = raw.split(",").map(Number);
      const from = at(Math.min(v, 0)), to = at(Math.max(v, 0));
      for (const el of [bar, whisker]) {
        el.style.setProperty("--l", from + "%");
        el.style.setProperty("--w", (to - from) + "%");
        el.style.setProperty("--wl", at(lo) + "%");
        el.style.setProperty("--ww", (at(hi) - at(lo)) + "%");
      }
      value.textContent = fmt(v, metric !== "dist");
    }
    for (const button of controls.querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.dataset.metric === metric));
    }
  }

  controls.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-metric]");
    if (button) show(button.dataset.metric);
  });
  controls.hidden = false;
})();
