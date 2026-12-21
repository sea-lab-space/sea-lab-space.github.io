// HCI-Portrait codebook page. The page is complete without this script: every activity,
// dimension and category is in the HTML. The script shows the list of all activities first and
// then one activity at a time, and adds search, a filter by kind, and a switch that opens the
// coding guidance of every dimension.
(() => {
  const root = document.documentElement;
  const acts = [...document.querySelectorAll("section.act")];
  const directory = document.getElementById("activities");
  if (!acts.length || !directory) return;

  const KIND = { d: "descriptive", e: "evaluative" };
  const HOME = directory.id;
  const byId = new Map(acts.map((section) => [section.id, section]));
  const cards = [...document.querySelectorAll("article.dim")];
  const indexItems = [...document.querySelectorAll(".act-index li")];
  const guides = [...document.querySelectorAll("details.guide")];
  const nav = document.getElementById("x-nav");
  const navLinks = [...nav.querySelectorAll("a")];
  const toolbar = document.getElementById("x-toolbar");
  const select = document.getElementById("act-select");
  const search = document.getElementById("x-q");
  const status = document.getElementById("x-status");
  const kindButtons = [...document.querySelectorAll("#x-kind button")];
  const guideButtons = [...document.querySelectorAll("#x-guide button")];
  // act: the activity on screen, or null while the list of all activities is shown.
  const state = { act: null, kind: "all", query: "" };
  let texts = null;

  const plural = (n, one, many) => n + " " + (n === 1 ? one : many);

  function searchText(card) {
    const parts = [card.querySelector("h3").textContent, card.querySelector(".q").textContent,
      card.querySelector(".def").textContent, card.querySelector(".cats").textContent];
    return parts.join(" ").toLowerCase();
  }

  function apply() {
    const tokens = state.query.toLowerCase().split(/\s+/).filter(Boolean);
    const searching = tokens.length > 0;
    const listing = !searching && state.act === null;
    if (searching && !texts) texts = cards.map(searchText);
    const hits = new Set();
    let shown = 0;
    let inActivity = 0;
    cards.forEach((card, i) => {
      const section = card.parentElement.parentElement;
      const mine = section.id === state.act;
      if (mine) inActivity += 1;
      let keep = state.kind === "all" || card.dataset.k === state.kind;
      if (keep && searching) keep = tokens.every((token) => texts[i].includes(token));
      card.hidden = !keep;
      if (keep && (searching || mine || listing)) shown += 1;
      if (keep && searching) hits.add(section);
    });
    for (const item of indexItems) item.hidden = state.kind !== "all" && item.dataset.k !== state.kind;
    root.classList.toggle("searching", searching);
    root.classList.toggle("in-dir", listing);
    directory.hidden = !listing;
    directory.dataset.kind = state.kind;
    const current = "#" + (state.act === null ? HOME : state.act);
    for (const link of navLinks) {
      // During a search the page shows several activities, so none is marked as current.
      if (!searching && link.hash === current) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
    for (const section of acts) {
      section.classList.toggle("on", section.id === state.act);
      section.classList.toggle("hit", hits.has(section));
    }
    const kind = state.kind === "all" ? "" : KIND[state.kind] + " ";
    if (searching) {
      status.textContent = shown
        ? plural(shown, kind + "dimension", kind + "dimensions") + " in " + plural(hits.size, "activity", "activities") + " match \u201c" + state.query.trim() + "\u201d."
        : "No " + kind + "dimension matches \u201c" + state.query.trim() + "\u201d.";
    } else if (state.kind !== "all" && listing) {
      status.textContent = plural(shown, kind + "dimension", kind + "dimensions") + " of " + cards.length + " in the codebook.";
    } else if (state.kind !== "all") {
      status.textContent = shown
        ? plural(shown, kind + "dimension", kind + "dimensions") + " of " + inActivity + " in this activity."
        : "This activity has no " + kind + "dimensions.";
    } else {
      status.textContent = "";
    }
  }

  // id of an activity, or null for the list of all activities
  function show(id) {
    state.act = id;
    select.value = id === null ? HOME : id;
    apply();
    const current = navLinks.find((link) => link.hasAttribute("aria-current"));
    if (current && (current.offsetTop < nav.scrollTop || current.offsetTop + current.offsetHeight > nav.scrollTop + nav.clientHeight)) {
      nav.scrollTop = current.offsetTop - nav.clientHeight / 2;
    }
  }

  function clearSearch() {
    state.query = "";
    search.value = "";
  }

  function press(buttons, key, value) {
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset[key] === value));
  }
  function setKind(kind) {
    state.kind = kind;
    press(kindButtons, "kind", kind);
  }

  // #activities shows the list, #activity an activity, #activity-D3 one of its dimensions.
  function route(first) {
    const target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (target && target.classList.contains("dim")) {
      clearSearch();
      if (state.kind !== "all" && target.dataset.k !== state.kind) setKind("all");
      show(target.closest("section").id);
      target.scrollIntoView({ block: "start", behavior: "instant" });
    } else if (target && byId.has(target.id)) {
      clearSearch();
      show(target.id);
      target.scrollIntoView({ block: "start", behavior: "instant" });
    } else if (target === directory) {
      clearSearch();
      show(null);
      if (!first) directory.scrollIntoView({ block: "start", behavior: "instant" });
    } else if (first) {
      show(null);
    }
  }

  document.getElementById("x-kind").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-kind]");
    if (!button) return;
    setKind(button.dataset.kind);
    apply();
  });
  document.getElementById("x-guide").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-guide]");
    if (!button) return;
    const open = button.dataset.guide === "open";
    for (const guide of guides) guide.open = open;
    press(guideButtons, "guide", button.dataset.guide);
  });
  search.addEventListener("input", () => {
    state.query = search.value;
    apply();
  });
  search.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && search.value) {
      clearSearch();
      apply();
    }
  });
  select.addEventListener("change", () => { location.hash = select.value; });
  window.addEventListener("hashchange", () => route(false));
  for (const link of navLinks) {
    // The current view again, for example after a search: show it without a new hash.
    link.addEventListener("click", () => {
      if (link.hash !== location.hash) return;
      clearSearch();
      show(link.hash === "#" + HOME ? null : link.hash.slice(1));
    });
  }

  // On a phone the reading notes start closed, so the activities come first.
  const how = document.getElementById("x-how");
  const phone = window.matchMedia("(max-width: 620px)");
  const fold = () => { how.open = !phone.matches; };
  phone.addEventListener("change", fold);
  fold();

  // Headings stop below the toolbar, whatever its height.
  toolbar.hidden = false;
  const fit = () => root.style.setProperty("--bar-top", Math.ceil(toolbar.getBoundingClientRect().height) + "px");
  if ("ResizeObserver" in window) new ResizeObserver(fit).observe(toolbar);
  fit();
  route(true);
})();
