// Loaded by Floorplan after its viewer API. Only the packaged preview gets this extension.
if (globalThis.Floorplan?.version === 1) {
  const fp = globalThis.Floorplan;
  const { areas, journeys, unplaced, notes, promise, behaviors, run } =
    "LIFE_PRODUCT_DATA";
  const { h, hk } = fp;
  // Use the same self-contained style injection as Floorplan's built-in UI extensions.
  const style = document.createElement("style");
  style.textContent = `
.life-local #ask { display: none; }
#life-product { color: var(--text); background: var(--raise); }
@media (min-width: 1150px) {
  :root { --panel-w: 424px; }
}
.life-view { --tone: #85b9ff; padding: 19px 21px 26px; font: 14px / 1.48 var(--sans); color: var(--text); overflow-wrap: anywhere; }
[data-area="memorize"] { --tone: #c6a9ff; }
[data-area="act"] { --tone: #70d8ac; }
[data-area="shared"] { --tone: #edbd84; }
[data-theme="light"] .life-view { --tone: #265da1; }
[data-theme="light"] [data-area="memorize"] { --tone: #7348ac; }
[data-theme="light"] [data-area="act"] { --tone: #067052; }
[data-theme="light"] [data-area="shared"] { --tone: #94561a; }
.life-view button,
button.life-link { padding: 0; font: inherit; color: inherit; text-align: left; cursor: pointer; background: none; border: none; }
.life-view button:focus-visible,
.life-view summary:focus-visible,
button.life-link:focus-visible { outline: 2px solid var(--tone, var(--text)); outline-offset: 2px; }
.life-top,
.life-tabs { display: flex; align-items: center; justify-content: space-between; }
.life-top { margin-bottom: 15px; }
.life-top button { font-size: 13px; color: var(--text-2); }
.life-top button:hover { color: var(--text); text-decoration: underline; }
.life-tabs { gap: 1px; margin-bottom: 14px; border-bottom: 1px solid var(--hair-2); }
.life-tabs button { padding: 5px 0 10px; font-size: 13px; font-weight: 550; color: var(--text-2); letter-spacing: -0.25px; border-bottom: 2px solid transparent; }
.life-tabs button:last-child { font-weight: 400; color: var(--text-3); }
.life-tabs button.chosen,
.life-tabs button:hover { color: var(--tone); border-color: currentColor; }
.life-view input { width: 100%; padding: 11px 12px; font-size: 13px; color: var(--text); outline: none; background: var(--raise); border: 1px solid var(--hair-2); border-radius: 10px; }
.life-view input:focus { border-color: var(--tone); }
.life-view h2 { margin: 8px 0 10px; font: 600 20px / 1.22 var(--sans); letter-spacing: -0.65px; }
.life-view h3 { margin: 19px 0 4px; font-size: 13px; color: var(--text); }
.life-view p { margin: 5px 0 12px; color: var(--text-2); }
.life-view strong { font-weight: 570; }
.life-view small { display: block; margin-top: 3px; font-size: 12px; line-height: 1.45; color: var(--text-2); }
.life-view .life-start,
.life-view .life-row { display: flex; gap: 10px; align-items: center; width: 100%; padding: 11px 0; }
.life-view .life-start { padding: 12px 13px; margin: 12px 0 19px; color: var(--tone); background: color-mix(in srgb, var(--tone) 9%, transparent); border-radius: 13px; }
.life-start small { margin-top: 1px; }
.life-view .life-row { line-height: 1.37; border-top: 1px solid var(--hair-2); }
.life-view .life-row:hover,
.life-view .life-start:hover,
button.life-link:hover { color: var(--tone); background: var(--hair); }
.life-arrow { margin-left: auto; font-size: 20px; color: var(--text-3); }
.life-id,
.life-view .life-origin { font: 12px / 1.6 var(--mono); color: var(--tone); }
.life-view ol { padding: 0 0 0 20px; color: var(--text-2); }
.life-view li { padding: 3px; }
.life-view li::marker { font-family: var(--mono); color: var(--tone); }
.life-view blockquote { padding: 2px 0 2px 12px; margin: 14px 0; font-size: 16px; color: var(--tone); letter-spacing: -0.3px; border-left: 2px solid var(--tone); }
.life-view aside { padding: 13px; margin: 15px 0; font-size: 13px; background: var(--hair); border-radius: 12px; }
.life-view aside strong { color: var(--tone); }
.life-view .life-summary { margin-top: 18px; }
.life-view .life-summary summary { color: var(--tone); }
.life-view .life-summary summary:hover { text-decoration: underline; }
.life-view .life-crumb { font-size: 12px; color: var(--tone); }
.life-view .life-crumb:hover { text-decoration: underline; }
#panel .life-uses { margin: 4px 16px 12px; font-size: 13px; }
#panel .life-uses summary { cursor: pointer; }
#panel .life-uses button { display: block; margin: 5px 0; width: 100%; }
.life-view summary { padding: 8px 0; font-size: 13px; cursor: pointer; }
.life-view details { border-top: 1px solid var(--hair-2); }
.life-view details p,
.life-view .life-file { font-size: 13px; }
.life-view code { font: 12px var(--mono); }
.life-view button.life-link,
button.life-link { padding: 10px 12px; font-size: 13px; color: var(--text); background: var(--raise); border-radius: 10px; }
#panel [data-ext] button.life-link { margin: 6px 16px; }
@media (max-width: 760px) {
  .life-view { padding: 14px 16px; }
  .life-top { margin-bottom: 8px; }
  .life-view .life-start { margin: 8px 0 12px; }
  .life-view h2 { font-size: 17px; }
}
.life-id { flex-shrink: 0; white-space: nowrap; }
.life-row > span:not(.life-id) { min-width: 0; }
.life-local:has(.life-view):not(.no-panel)
  :is(#svg, #context, #zoom, #loading, #empty) { visibility: hidden; }
#life-path { display: none; }
body:has(.life-view):not(.no-panel) #life-path { position: fixed; top: var(--hh); right: calc(var(--pw) + 6px); bottom: 16px; left: 12px; display: flex; align-items: safe center; justify-content: center; overflow: auto; }
.life-board { width: min(100%, 360px); padding: 9px 6px; }
.life-heading { margin: 0 0 17px; font-size: 25px; font-weight: 620; letter-spacing: -1px; }
.life-board button { --tone: #85b9ff; position: relative; display: block; width: 100%; padding: 16px 19px; font-family: var(--sans); color: var(--text); text-align: left; cursor: pointer; background: var(--surface); border: 1px solid var(--hair-2); border-radius: 18px; }
.life-board button[data-area="memorize"] { --tone: #c6a9ff; }
.life-board button[data-area="act"] { --tone: #70d8ac; }
.life-board button[data-area="shared"] { --tone: #edbd84; padding: 12px 19px; margin-top: 22px; background: transparent; border-style: dashed; }
.life-board button:focus-visible,
.life-board button:hover,
.life-board button[aria-pressed="true"] { background: color-mix(in srgb, var(--tone) 7%, var(--surface)); border-color: var(--tone); }
.life-name { display: flex; gap: 11px; align-items: center; font-size: 18px; font-weight: 570; letter-spacing: -0.45px; }
.life-name svg { width: 22px; height: 22px; fill: none; stroke: var(--tone); stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.life-board small,
.life-stop { display: block; margin: 6px 0 0 33px; font-size: 13px; line-height: 1.42; color: var(--text-2); }
.life-stop.here { font-weight: 600; color: var(--tone); }
.life-board button:is([data-area="capture"], [data-area="memorize"]) { margin-bottom: 32px; }
.life-board button:is([data-area="capture"], [data-area="memorize"])::after { position: absolute; top: 100%; left: 29px; width: 1px; height: 32px; content: ""; background: linear-gradient(var(--tone), var(--text-3)); }
.life-board button:is([data-area="capture"], [data-area="memorize"])::before { position: absolute; top: calc(100% + 20px); left: 26px; width: 6px; height: 6px; content: ""; border-right: 1px solid var(--text-2); border-bottom: 1px solid var(--text-2); transform: rotate(45deg); }
body.in-flow:has(.life-view) #life-path { bottom: 96px; }
body.in-flow:has(.life-view) #flowbar { top: auto; bottom: 16px; gap: 6px; max-width: 380px; padding: 10px 12px; }
body.in-flow:has(.life-view) #flowbar .ft > *:not(.dots, .fk) { display: none; }
body.in-flow:has(.life-view) #flowbar .fk { font-size: 11px; }
@media (max-width: 960px) {
  .life-view { padding: 16px; }
  .life-board button { padding: 12px 14px; }
  .life-board .life-heading { font-size: 21px; }
  .life-board button:is([data-area="capture"], [data-area="memorize"]) { margin-bottom: 26px; }
  .life-board button:is([data-area="capture"], [data-area="memorize"])::after { height: 26px; }
}
@media (max-width: 700px) {
  body:has(.life-view):not(.no-panel) #life-path { right: 12px; bottom: min(56vh + 14px, 494px); }
  .life-board { display: grid; gap: 5px; max-width: 420px; }
  .life-board .life-heading,
  .life-board button[data-area="shared"],
  .life-board button::before,
  .life-board button::after,
  .life-stop:not(.here) { display: none; }
  .life-board button:is([data-area]) { display: block; padding: 8px 11px; margin: 0; }
  .life-board button[data-area="shared"] { display: none; }
  .life-name { gap: 7px; font-size: 14px; }
  .life-name svg { width: 16px; height: 16px; }
  .life-board small,
  .life-stop { margin: 2px 0 0 23px; font-size: 11px; }
  body.in-flow:has(.life-view):not(.no-panel) #life-path { top: calc(var(--hh) + 62px); }
  body.in-flow:has(.life-view) #flowbar { top: calc(var(--hh) + 2px); bottom: auto; left: 50%; width: calc(100% - 16px); padding: 4px 8px; }
  body:has(.life-view) #panel { height: min(56vh, 480px); }
}
.life-stop:hover { text-decoration: underline; }
.life-stop { padding: 3px 0; }
.life-view .life-tabs button:last-child.chosen { font-weight: 560; }
#life-product .bl { font-size: 13px; }
@media (max-width: 999px) {
  #life-product .bl { display: inline; font-size: 12px; }
  #life-product.btn { width: auto; padding: 0 11px; }
  #life-product svg { display: none; }
}
@media (max-width: 460px) {
  #life-product .bl { display: none; }
  #life-product svg { display: block; }
  #life-product.btn { width: 44px; padding: 0; }
}
`;
  document.head.append(style);
  const stage = document.createElement("nav");
  stage.id = "life-path";
  stage.setAttribute("aria-label", "Life capabilities");
  document.body.append(stage);
  const linked = fp.state.selected || fp.state.container !== "root";
  if (!location.hash) {
    try {
      history.replaceState(history.state, "", "#tour=0");
    } catch {
      /* Embedded read-only frame */
    }
  }
  if (!globalThis.FLOORPLAN_SERVER) {
    document.body.classList.add("life-local");
  }
  const groups = areas.flatMap((area) =>
    area.groups.map((group) => ({ ...group, area }))
  );
  const groupBy = (id) => groups.find((group) => group.id === id);
  const byId = new Map(behaviors.map((item) => [item.id, item]));
  const gaps = behaviors.filter((item) => item.journeys.length === 0);
  const home = (area = areas[0]) => ({ area, query: "", scroll: 0 });
  const stack = [home()];
  const current = () => stack.at(-1);
  const panel = () => document.querySelector(".life-view")?.parentElement;
  const button = (action, value, html, cls = "") =>
    `<button type="button" class="${cls}" data-life="${action}" value="${hk(value)}">${html}</button>`;
  const arrow = '<span aria-hidden="true" class="life-arrow">›</span>';
  const rows = (ids) =>
    ids
      .map((id) =>
        button(
          "journey",
          id,
          `<span class="life-id">${id}</span><span>${h(journeys[id].title)}</span>${arrow}`,
          "life-row"
        )
      )
      .join("");
  const files = (paths) =>
    paths
      .map((path) => {
        const linkedFile = fp.exists(`f:${path}`);
        const name = path.split("/").at(-1);
        const label = `<span><strong>${h(name)}</strong><small>${h(path.slice(0, -name.length))}</small></span>`;
        return linkedFile
          ? button("file", path, label + arrow, "life-row life-file")
          : `<div class="life-row life-file">${label}<small>Unmapped</small></div>`;
      })
      .join("");
  const behaviorRows = (items, shouldShowContext = false) =>
    items
      .map((item) => {
        const group = groupBy(item.group);
        const label = shouldShowContext
          ? `<small class="life-origin">${h(group.area.title)} · ${h(group.title)}</small>`
          : "";
        return button(
          "behavior",
          item.id,
          `<span>${label}${h(item.title)}</span>${arrow}`,
          "life-row"
        );
      })
      .join("");
  const section = (title, items) =>
    items.length > 0 ? `<h3>${h(title)}</h3>${behaviorRows(items)}` : "";
  const evidence = ({
    sources,
    tests,
  }) => `<h3>Implementation</h3>${files(sources)}
    <h3>Linked tests</h3>${files(tests) || "<p>No tests linked.</p>"}`;
  const lookup = (group) =>
    [
      group.area.title,
      group.title,
      group.body,
      group.summary,
      ...group.journeys.map((id) => [
        id,
        journeys[id].title,
        journeys[id].steps,
        journeys[id].scenarios,
        notes[id],
      ]),
    ]
      .flat(Number.POSITIVE_INFINITY)
      .join(" ")
      .toLowerCase();
  const journeyPrefix = /^life-j/u;
  const results = ({ area, query }) => {
    const term = query.trim().toLowerCase().replace(journeyPrefix, "j");
    const matches = term
      ? groups.filter((g) => lookup(g).includes(term))
      : area.groups;
    const direct = Object.keys(journeys).filter(
      (id) => id.toLowerCase() === term
    );
    const origin = (group) =>
      term ? `<small class="life-origin">${h(group.area.title)}</small>` : "";
    const list = matches
      .map((group) =>
        button(
          "group",
          group.id,
          `<span>${origin(group)}<strong>${h(group.title)}</strong><small>${h(group.summary)}</small></span>${arrow}`,
          "life-row"
        )
      )
      .join("");
    const found = term
      ? behaviors.filter((item) =>
          [item.title, item.outcome, item.limit, ...item.sources, ...item.tests]
            .join(" ")
            .toLowerCase()
            .includes(term)
        )
      : [];
    const awaiting =
      unplaced.length > 0 ? `<h3>Awaiting placement</h3>${rows(unplaced)}` : "";
    const heading =
      matches.length > 0 ? `<h3>Groups · ${matches.length}</h3>` : "";
    return (
      rows(direct) +
      (term ? heading : `<h2>${h(area.question)}</h2>`) +
      list +
      (found.length > 0
        ? `<h3>Behaviors · ${found.length}</h3>${behaviorRows(found, true)}`
        : "") +
      (list || found.length > 0 || direct.length > 0
        ? ""
        : "<p>Try another source, behavior or journey ID.</p>") +
      awaiting
    );
  };
  const overview = (page) => {
    const tabs = areas
      .map((a) =>
        button(
          "area",
          a.id,
          h(a.title),
          a.id === page.area.id && !page.query ? "chosen" : ""
        )
      )
      .join("");
    const start = `<span aria-hidden="true">▶</span>
      <span><strong>Follow a spoken promise</strong>
      <small>From a recording to a task · ${promise.steps.length} steps</small></span>`;
    return `<div class="life-tabs">${tabs}</div>
      <input type="search" placeholder="Search a source, behavior or journey…" aria-label="Search the product" value="${hk(page.query)}">
      ${button("start", "", start, "life-start")}
      <div class="life-results">${results(page)}</div>
      <details class="life-summary"><summary>${behaviors.length} behaviors · ${Object.keys(journeys).length} journeys</summary>
        <p>Each behavior links to code and explains the limits of its evidence. Related journeys can cover just one part of it.</p>
        <h3>Local run · ${h(run.revision)}</h3><p>${h(run.result)}</p>
        <h3>No journey linked · ${gaps.length}</h3>
        <small>These behaviors appear in code. A neighboring journey may mention them.</small>
        ${behaviorRows(gaps, true)}</details>`;
  };
  const journeyPage = (id) => {
    const j = journeys[id];
    const historyNote = j.history ? `<p>${h(j.history)}</p>` : "";
    return `<div class="life-id">OpenSpec · ${id}</div><h2>${h(j.title)}</h2><p>${h(j.rule)}</p>
      <ol>${j.steps.map((step) => `<li>${h(step)}</li>`).join("")}</ol>
      ${notes[id] ? `<aside>${h(notes[id])}</aside>` : ""}
      ${section(
        "In the product",
        behaviors.filter((item) => item.journeys.includes(id))
      )}
      <h3>Scenarios</h3>${j.scenarios.map(([label, then, limit]) => `<details><summary>${limit ? "Limit · " : ""}${h(label)}</summary><p>${h(then)}</p></details>`).join("")}
      <h3>Named iOS examples</h3><p>${j.methods.length > 0 ? j.methods.map((m) => `<code>${h(m)}</code>`).join("<br>") : "None named here. Other tests may exist."}</p>
      ${historyNote}<small>Links alone do not establish a passing run.</small>${evidence(j)}`;
  };
  const capability = (g) => {
    const related =
      g.journeys.length > 0
        ? `<h3>Journeys</h3>${rows(g.journeys)}`
        : "<aside>No OpenSpec journey has its primary home here. Individual behaviors may link to journeys in other groups.</aside>";
    return `<div class="life-id">${h(g.area.title)}</div><h2>${h(g.title)}</h2><p>${h(g.body)}</p>
      ${button("node", g.id, "Explore implementation →", "life-link")}
      ${section(
        "What happens",
        behaviors.filter((item) => item.group === g.id)
      )}
      ${related}
      ${section(
        "Elsewhere in Life",
        (g.related ?? []).map((id) => byId.get(id))
      )}`;
  };
  const behavior = (item) => {
    const group = groupBy(item.group);
    const checked = item.tests.filter((path) => run.tests.includes(path));
    const recorded =
      checked.length > 0
        ? `<details><summary>Fixture tests passed · ${h(run.revision)}</summary>
        ${checked.map((path) => `<small>${h(path.split("/").at(-1))}</small>`).join("")}
        <small>${h(run.result)}</small></details>`
        : "<small>No test file here was part of this fixture run.</small>";
    const links =
      item.journeys.length > 0
        ? `<h3>Related journeys</h3>${rows(item.journeys)}`
        : "<small>No OpenSpec journey linked to this behavior.</small>";
    const breadcrumb = `${group.area.title} › ${group.title}`;
    return `${button("group", group.id, h(breadcrumb), "life-crumb")}
      <h2>${h(item.title)}</h2><p>${h(item.outcome)}</p>
      <aside><strong>Limits and recovery</strong><p>${h(item.limit)}</p></aside>
      <h3>What the tests check</h3><p>${h(item.evidence)}</p>${recorded}
      ${links}${section(
        "Follow the connection",
        item.related.map((id) => byId.get(id))
      )}
      ${evidence(item)}`;
  };
  const trace = (index) => {
    const step = promise.steps[index];
    return `<div class="life-id">${step.area} · ${index + 1} of ${promise.steps.length}</div>
      <h2>${h(step.title)}</h2><blockquote>“${h(promise.quote)}”</blockquote>
      <p>${h(step.outcome)}</p><h3>What can stop it?</h3><p>${h(step.limit)}</p>
      <aside><strong>Observed in the pilot</strong><p>${h(step.proof)}</p>
      <details><summary>How this was tested</summary><small>${h(promise.run)}</small></details></aside>
      <h3>Related journeys</h3>${rows(step.journeys)}${evidence(step)}`;
  };
  // A vertical reading order in Product. Architecture keeps Floorplan's native dependency layout.
  const symbols = {
    capture: "M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4",
    memorize: "m2 8 10-5 10 5-10 5z M2 12l10 5 10-5 M2 16l10 5 10-5",
    act: "M5 19 19 5M6 5h13v13",
    shared:
      "M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  };
  const draw = (page) => {
    const isTracing = page.step !== undefined;
    const nodes = areas
      .filter((area) => !isTracing || area.id !== "shared")
      .map((area) => {
        const node = fp.nodes.get(area.id);
        const isSelected = area === page.area;
        const icon = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${symbols[area.id]}"/></svg>`;
        const stops = promise.steps
          .map((step, i) =>
            step.area === area.title
              ? `<span data-stop="${i}" class="life-stop ${i === page.step ? "here" : ""}">${i + 1} · ${h(step.title)}</span>`
              : ""
          )
          .join("");
        const info = isTracing ? stops : `<small>${h(node.summary)}</small>`;
        return `<button data-area="${area.id}" aria-pressed="${isSelected}" value="${area.id}">
        <span class="life-name">${icon}${h(node.label)}</span>${info}</button>`;
      });
    stage.innerHTML = `<div class="life-board"><div class="life-heading">${isTracing ? "A spoken promise" : "Life"}</div>${nodes.join("")}</div>`;
    stage.onclick = (ev) => {
      const b = ev.target.closest("button");
      if (!b) {
        return;
      }
      if (isTracing) {
        const first = promise.steps.findIndex(
          (step) => step.area.toLowerCase() === b.value
        );
        seek(Number(ev.target.closest("[data-stop]")?.dataset.stop ?? first));
        return;
      }
      stop();
      stack.splice(1);
      actions.area(b.value);
    };
  };
  const remember = () => {
    const el = panel();
    if (el) {
      current().scroll = el.scrollTop;
      current().expanded = Array.from(
        el.querySelectorAll(".life-view details"),
        (detail) => detail.open
      );
    }
  };
  const pageContent = (page) => {
    if (page.behavior) {
      return behavior(page.behavior);
    }
    if (page.group) {
      return capability(page.group);
    }
    if (page.journey) {
      return journeyPage(page.journey);
    }
    if (page.step !== undefined) {
      return trace(page.step);
    }
    return overview(page);
  };
  const show = () => {
    const page = current();
    draw(page);
    const content = pageContent(page);
    const back =
      stack.length > 1
        ? button("back", "", "‹ Back")
        : "<strong>Product</strong>";
    fp.showPanel(
      `<div class="life-view" data-area="${page.area.id}"><div class="life-top">${back}${button("architecture", "", "Architecture ↗")}</div>${content}</div>`,
      (el) => {
        const view = el.querySelector(".life-view");
        for (const [i, detail] of view.querySelectorAll("details").entries()) {
          detail.open = page.expanded?.[i] ?? false;
        }
        view.addEventListener("keydown", (ev) => ev.stopPropagation());
        view.addEventListener("click", (ev) => {
          const b = ev.target.closest("[data-life]");
          if (b) {
            actions[b.dataset.life](b.value);
          }
        });
        view.querySelector("input")?.addEventListener("input", (ev) => {
          page.query = ev.target.value;
          view.querySelector(".life-results").innerHTML = results(page);
          view.querySelector(".chosen")?.classList.remove("chosen");
          if (!page.query) {
            view
              .querySelector(`[value="${page.area.id}"]`)
              .classList.add("chosen");
          }
        });
        requestAnimationFrame(() => {
          if (view.isConnected) {
            el.scrollTop = page.scroll || 0;
            fp.fit(false);
          }
        });
      }
    );
  };
  const stop = () => {
    if (fp.state.flow?.f.id === "promise") {
      fp.stopFlow();
    }
  };
  const actions = {
    behavior(value) {
      const item = byId.get(value);
      remember();
      stop();
      stack.push({ behavior: item, area: groupBy(item.group).area });
      show();
    },
    area(value) {
      stack[0] = home(areas.find((a) => a.id === value));
      fp.go("root", { select: `n:${value}`, after: show });
    },
    group(value) {
      const group = groupBy(value);
      remember();
      stack.push({ group, area: group.area });
      fp.go(`n:${group.area.id}`, { select: `n:${value}`, after: show });
    },
    journey(value) {
      remember();
      stop();
      const area =
        groups.find((g) => g.journeys.includes(value))?.area || current().area;
      stack.push({ journey: value, area });
      show();
    },
    start() {
      remember();
      fp.startFlow("promise");
    },
    back() {
      stop();
      stack.pop();
      restore();
    },
    file(value) {
      remember();
      stop();
      fp.reveal(`f:${value}`);
    },
    node(value) {
      remember();
      stop();
      fp.open(`n:${value}`);
    },
    architecture() {
      remember();
      stop();
      fp.closePanel();
      fp.fit(true);
    },
  };
  // Floorplan v1 exposes startFlow and its previous/next controls, with no jump API.
  const seek = (index) => {
    if (fp.state.flow?.f.id !== "promise") {
      fp.startFlow("promise");
    }
    const offset = index - fp.state.flow.i;
    for (let i = 0; i < Math.abs(offset); i += 1) {
      document.querySelector(offset > 0 ? "#fl-next" : "#fl-prev").click();
    }
    if (!offset) {
      show();
    }
  };
  const restore = () => {
    const page = current();
    if (page.step !== undefined) {
      seek(page.step);
    } else if (page.group) {
      fp.go(`n:${page.area.id}`, { select: `n:${page.group.id}`, after: show });
    } else if (page.journey || page.behavior) {
      show();
    } else {
      fp.go("root", { after: show });
    }
  };
  fp.addHeaderButton({
    id: "life-product",
    label: "Product",
    icon: "home",
    title: "Return to the product view",
    onClick: restore,
  });
  fp.addPanelSection("item", (target) => {
    const id = target.slice(2);
    const area = areas.find((a) => a.id === id);
    const group = groupBy(id);
    const label =
      area || group ? `Browse ${(area || group).title}` : "Back to product";
    const uses = target.startsWith("f:")
      ? behaviors.filter(
          (item) => item.sources.includes(id) || item.tests.includes(id)
        )
      : [];
    const links =
      uses.length > 0
        ? `<details class="life-uses"><summary>Related behaviors · ${uses.length}</summary>
      ${uses.map((item) => button("behavior", item.id, h(item.title), "life-link")).join("")}</details>`
        : "";
    return {
      top: true,
      html: button("return", "", `${h(label)} →`, "life-link") + links,
      bind: (el) => {
        for (const b of el.querySelectorAll(".life-uses button")) {
          b.onclick = () => actions.behavior(b.value);
        }
        el.querySelector("button").onclick = () => {
          if (area || group) {
            stack.splice(0, stack.length, home(area || group.area));
            if (group) {
              stack.push({ area: group.area, group });
            }
          }
          restore();
        };
      },
    };
  });
  fp.on("panel", () => {
    const { flow } = fp.state;
    if (flow?.f.id !== "promise" || panel() || fp.state.selected) {
      return;
    }
    const step = flow.i;
    if (current().step !== step) {
      if (current().step !== undefined) {
        stack.pop();
      }
      stack.push({
        step,
        area: areas.find((a) => a.title === promise.steps[step].area),
      });
    }
    show();
  });
  document.addEventListener(
    "click",
    (ev) => {
      const done =
        ev.target.closest("#fl-next") &&
        current().step === promise.steps.length - 1;
      if (
        (done || ev.target.closest("#fl-x")) &&
        fp.state.flow?.f.id === "promise"
      ) {
        requestAnimationFrame(() => {
          if (current().step !== undefined) {
            stack.pop();
          }
          restore();
        });
      }
    },
    true
  );
  fp.on("ready", () => {
    if (!linked) {
      show();
    }
  });
}
