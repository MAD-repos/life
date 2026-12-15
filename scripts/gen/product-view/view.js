// Loaded by Floorplan after its viewer API. Only the packaged preview gets this extension.
if (globalThis.Floorplan?.version === 1) {
  const fp = globalThis.Floorplan;
  const {
    areas,
    domains,
    localText,
    journeys,
    unplaced,
    notes,
    promise,
    walks,
    behaviors,
    run,
  } = "LIFE_PRODUCT_DATA";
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
.life-view a.life-file { color: inherit; text-decoration: none; }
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
.life-board.life-domains { width: min(100%, 560px); }
.life-domains .life-heading { display: flex; align-items: baseline; gap: 10px; }
.life-domains .life-heading button { width: auto; font: inherit; padding: 0; color: var(--text-2); background: none; border: none; }
.life-domain-list { display: grid; gap: 7px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 205px), 1fr)); }
.life-domain-list button { font-size: 14px; font-weight: 560; padding: 12px 14px; border-radius: 12px; }
.life-domain-list small { font-weight: 400; font-size: 12px; margin: 5px 0 0; }
.life-domain-list button[aria-pressed=true] { border-color: var(--text-2); }
.life-top .life-crumb { color: var(--tone); }
@media(max-width: 760px) {
  .life-domain-list { grid-template-columns: 1fr 1fr; }
  .life-domain-list button { padding: 9px; font-size: 12px; }
  .life-domain-list small { display: none; }
  .life-domains .life-heading { margin-bottom: 9px; font-size: 17px; }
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
.life-view .life-start + .life-start { margin-top: -12px; }
.life-view .life-start.matter-start { color: var(--text); border: 1px solid var(--hair-2); background: var(--surface); }
.life-view .matter-start:hover { border-color: var(--tone); }
.life-view .matter-option { display: block; width: 100%; padding: 11px 13px; border: 1px dashed currentColor; border-radius: 11px; font-size: 13px; color: var(--detour); }
.life-view .matter-option:hover { background: var(--hair); }
.life-view .matter-option strong { display: block; }
.life-view, .matter-map { --detour: #f2b967; }
[data-theme="light"] :is(.life-view, .matter-map) { --detour: #935308; }
.matter-row[data-area="capture"] { --tone: #85b9ff; }
#flowmenu { max-height: calc(100dvh - 104px); overflow-y:auto; }
.repair-nav { display:flex; flex-wrap:wrap; gap:4px; margin: 7px 0 16px; }
.repair-nav button { padding:7px 10px; font:550 13px var(--sans); border-radius:9px; background: transparent; color: var(--text-2); border:1px solid transparent; }
.repair-nav button:hover { border-color:var(--hair-2); }
.repair-nav button[aria-current] { color:var(--tone); background:color-mix(in srgb,var(--tone) 10%,var(--surface)); border-color:color-mix(in srgb,var(--tone) 40%,transparent); }
.repair-head { font-size:12px; color:var(--text-2); }
.life-view .repair-context { font-size:13px; color:var(--text-2); }
.life-view .repair-review h3 { color:var(--tone); margin:14px 0 4px; }
.life-view .repair-review h3:last-of-type { color:var(--detour); }
[data-theme="light"] .matter-row[data-area="capture"] { --tone: #265da1; }
body:has(.matter-other[aria-pressed=true]) #flowbar .fk::after { content: " · Paused"; }
.matter-map { width: min(100%, 652px); padding: 12px; font: 14px/1.3 var(--sans); color: var(--text); }
.matter-map h2 { margin: 0 0 16px; font: 600 24px/1.14 var(--sans); letter-spacing: -.8px; }
.matter-row { --gap: clamp(24px, 4vw, 60px); display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); align-items: center; column-gap: var(--gap); position: relative; }
.matter-row + .matter-row { margin-top: 14px; }
.matter-row:first-of-type { font-size: 12px; color: var(--text-2); }
.matter-row button { font: inherit; color: inherit; position: relative; text-align: left; border: 1px solid var(--hair-2); background: var(--surface); border-radius: 13px; padding: 10px 12px; display: flex; align-items: center; gap: 12px; cursor: pointer; }
.matter-row button strong { font-size: 14px; font-weight: 570; letter-spacing: -.18px; display: block; }
.matter-row button small { font-size: 12px; color: var(--text-2); display: block; margin-top: 3px; }
.matter-row button b { font: 550 12px var(--mono); border: 1px solid color-mix(in srgb, var(--tone) 28%, transparent); border-radius: 50%; width: 25px; height: 25px; flex: none; display: grid; place-items: center; color: var(--tone); }
.matter-row .matter-other { --tone: var(--detour); border-style: dashed; }
.matter-row button:is(:hover,:focus-visible,[aria-pressed=true]) { border-color: var(--tone); background: color-mix(in srgb, var(--tone) 8%, var(--surface)); }
.matter-row button[aria-pressed=true] { box-shadow: 0 0 0 2px color-mix(in srgb, var(--tone) 14%, transparent); }
.matter-row button[aria-pressed=true] :is(b,strong) { color: var(--tone); }
.matter-row button:focus-visible { outline: 2px solid var(--tone); outline-offset: 3px; }
.matter-row:not(:last-child) .matter-main::after { content: ""; position: absolute; height: 14px; width: 1px; left: 24px; top: calc(100% + 1px); background: var(--text-3); }
.matter-row:not(:last-child) .matter-main::before { content: ""; position: absolute; border: solid var(--text-3); border-width: 0 1px 1px 0; width: 5px; height: 5px; transform: rotate(45deg); top: calc(100% + 6px); left: 21.5px; }
.matter-row .matter-other::before { content: ""; position: absolute; width: var(--gap); right: calc(100% + 1px); top: 50%; border-top: 1px dashed var(--text-3); }
.matter-row .matter-other[aria-pressed=true]::before { border-color: var(--detour); }
.matter-row:has([aria-pressed=true]) .matter-main::after { background: var(--tone); }
.matter-row:has(.matter-other[aria-pressed=true]) ~ .matter-row button:not(:hover,:focus-visible) { opacity: .53; }
#life-path:has(.matter-map) { container-type: inline-size; }
@container (max-width: 550px) {
  .matter-map { padding: 8px 5px; }
  .repair-nav { gap:2px; margin:4px 0 9px; }
  .repair-nav button { padding:7px 5px; font-size:12px; }
  .matter-map h2 { font-size: 18px; margin-bottom: 8px; }
  .matter-row { --gap: 16px; }
  .matter-row button { padding: 8px; gap: 5px; min-height: 44px; }
  .matter-row button small,.matter-row button b { display: none; }
  .matter-row button strong { font-size: 12px; }
}
@media(max-width:700px) {
  body.in-flow:has(.life-view) #life-path:has(.matter-map) { bottom: min(56vh + 14px, 494px); }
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
  const [matter, ...chapters] = walks;
  const flows = {
    ...Object.fromEntries(walks.map((walk) => [walk.id, walk])),
    promise,
  };
  const groups = areas.flatMap((area) =>
    area.groups.map((group) => ({ ...group, area }))
  );
  const groupBy = (id) => groups.find((group) => group.id === id);
  const domainBy = new Map(domains.map((domain) => [domain.id, domain]));
  const cases = domains.flatMap((domain) =>
    domain.items.map((item, index) => ({
      domain,
      item,
      key: `${domain.id}/${index}`,
      search: [
        item.title,
        item.answer,
        item.proof,
        item.trigger,
        item.outcome,
        item.limits,
        ...item.sources,
        ...item.tests,
        ...item.journeys,
      ]
        .join(" ")
        .toLowerCase(),
    }))
  );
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
        const [file, line] = path.split(":");
        const linkedFile = fp.exists(`f:${file}`);
        const name = file.split("/").at(-1);
        const at = line ? ` · L${h(line)}` : "";
        const label = `<span><strong>${h(name)}${at}</strong><small>${h(file.slice(0, -name.length))}</small></span>`;
        if (
          !linkedFile &&
          localText.includes(file) &&
          location.protocol === "file:"
        ) {
          const relative = file.split("/").map(encodeURIComponent).join("/");
          return `<a class="life-row life-file" href="../${hk(relative)}" target="_blank" rel="noopener noreferrer">${label}<small>Local text ↗</small></a>`;
        }
        return linkedFile
          ? button("file", file, label + arrow, "life-row life-file")
          : `<div class="life-row life-file">${label}<small>Outside graph</small></div>`;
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
  const domainRows = (list) =>
    list
      .map((domain) =>
        button(
          "domain",
          domain.id,
          `<span><strong>${h(domain.title)}</strong><small>${h(domain.question)}</small></span>${arrow}`,
          "life-row"
        )
      )
      .join("");
  const caseOrigin = (domain) =>
    `<small class="life-origin">${h(domain.title)}</small>`;
  const caseRows = (list, hasContext) =>
    list
      .map(({ domain, item, key }) =>
        button(
          "case",
          key,
          `<span>${hasContext === false ? "" : caseOrigin(domain)}${h(item.title)}</span>${arrow}`,
          "life-row"
        )
      )
      .join("");
  const caseLinks = (list) =>
    list.length > 0
      ? `<details class="life-summary"><summary>Across domains · ${list.length}</summary>${caseRows(list)}</details>`
      : "";
  const prose = (value) =>
    value
      .split("`")
      .map((part, index) =>
        index % 2 === 0 ? h(part) : `<code>${h(part)}</code>`
      )
      .join("");
  const domainPage = (domain) => {
    const list = cases.filter((entry) => entry.domain === domain);
    const questions = [...domain.gaps, ...domain.outside];
    const open = questions.map((gap) => `<p>${prose(gap)}</p>`).join("");
    return `<div class="life-id">${h(domain.title)}</div>
      <h2>${h(domain.question)}</h2><p>${h(domain.guide)}</p>
      ${domain.example ? `<aside>${h(domain.example)}</aside>` : ""}
      ${domain.id === "matters" || domain.id === "intent" ? startMatter() : ""}${startRepair(domain.id)}<h3>Explore · ${list.length}</h3>${caseRows(list, false)}
      ${open ? `<details class="life-summary"><summary>Open questions and gaps · ${questions.length}</summary><p>These are leads from code inspection. Confirm them before treating them as product defects.</p>${open}</details>` : ""}
      <h3>Related domains</h3>${domainRows(domain.related.map((id) => domainBy.get(id)))}`;
  };
  const casePage = ({ domain, item }) =>
    `${button("domain", domain.id, h(domain.title), "life-crumb")}
     <h2>${h(item.title)}</h2><p>${h(item.answer)}</p>
     <details><summary>How it works</summary><p>${prose(item.trigger)}</p><p>${prose(item.outcome)}</p></details>
     <details><summary>Limits and recovery</summary><p>${prose(item.limits)}</p></details>
     <details><summary>Evidence · ${h(domain.revision)}</summary><p>${prose(item.proof)}</p>
     <small>Line numbers refer to the reviewed revision. Test links show inspected evidence, not a new test run.</small></details>
     ${section(
       "In the product",
       item.behaviors.map((id) => byId.get(id))
     )}
     ${item.journeys.length > 0 ? `<h3>Related journeys</h3>${rows(item.journeys)}` : "<small>No OpenSpec journey linked.</small>"}
     ${evidence(item)}`;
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
  const findDomains = (term) => {
    if (!term) {
      return "";
    }
    const topics = domains.filter((d) =>
      [d.title, d.question, d.guide, d.example]
        .join(" ")
        .toLowerCase()
        .includes(term)
    );
    const examples = cases.filter((entry) => entry.search.includes(term));
    return (
      (topics.length > 0 ? `<h3>Domains</h3>${domainRows(topics)}` : "") +
      (examples.length > 0
        ? `<h3>Cases · ${examples.length}</h3>${caseRows(examples)}`
        : "")
    );
  };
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
    const domainMatches = findDomains(term);
    const awaiting =
      unplaced.length > 0 ? `<h3>Awaiting placement</h3>${rows(unplaced)}` : "";
    const heading =
      matches.length > 0 ? `<h3>Groups · ${matches.length}</h3>` : "";
    return (
      rows(direct) +
      domainMatches +
      (term ? heading : `<h2>${h(area.question)}</h2>`) +
      list +
      (found.length > 0
        ? `<h3>Behaviors · ${found.length}</h3>${behaviorRows(found, true)}`
        : "") +
      (domainMatches || list || found.length > 0 || direct.length > 0
        ? ""
        : "<p>Try another source, behavior or journey ID.</p>") +
      awaiting
    );
  };
  const startMatter = () =>
    button(
      "start",
      "matter",
      `<span aria-hidden="true">▶</span><span><strong>${h(matter.title)}</strong><small>${h(matter.example)} · ${matter.steps.length} steps</small></span>`,
      "life-start matter-start"
    );
  const startRepair = (domain) => {
    const chapter = domain
      ? chapters.find((c) => c.domain === domain)
      : chapters[0];
    if (!chapter) {
      return "";
    }
    const label = domain ? chapter.title : "Follow a repair appointment";
    const caption = domain
      ? chapter.example
      : `From a question to taking over · ${chapters.length} flows`;
    return button(
      "start",
      chapter.id,
      `<span aria-hidden="true">▶</span><span><strong>${h(label)}</strong><small>${h(caption)}</small></span>`,
      "life-start repair-start"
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
      <input type="search" placeholder="Search domains, files, behaviors or journeys…" aria-label="Search the product" value="${hk(page.query)}">
      ${button("start", "promise", start, "life-start")}
      ${startMatter()}
      ${startRepair()}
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
      ${caseLinks(cases.filter(({ item }) => item.journeys.includes(id)))}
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
      <h2>${h(item.title)}</h2><p>${prose(item.outcome)}</p>
      <aside><strong>Limits and recovery</strong><p>${h(item.limit)}</p></aside>
      <h3>What the tests check</h3><p>${h(item.evidence)}</p>${recorded}
      ${caseLinks(cases.filter((entry) => entry.item.behaviors.includes(item.id)))}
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
  const reviewStep = (walk, item, step) => {
    if (!item.proposal) {
      return "";
    }
    const next = chapters[chapters.indexOf(walk) + 1];
    const proceed =
      next && step === walk.steps.length - 1
        ? button(
            "start",
            next.id,
            `Continue to ${h(next.title)} →`,
            "life-start"
          )
        : "";
    return `<div class="repair-review"><h3>Proposed rule</h3><p>${h(item.proposal)}</p>
      <h3>Still unverified</h3><p>${h(item.unknown)}</p></div>${proceed}`;
  };
  const matterPage = ({ step, isAlternate, flow }) => {
    const walk = flows[flow];
    const item = walk.steps[step];
    const choice = isAlternate ? item.branch : item;
    const other = isAlternate ? item : item.branch;
    return `<div class="life-id">${walk.intro ? h(walk.title) : "Matter"} · ${step + 1} of ${walk.steps.length} · ${h(item.area)}</div>
      <h2>${h(choice.title)}</h2><small>${h(choice.note)}</small>
      ${walk.intro ? `<p class="repair-context">Fictional repair · ${h(walk.intro)}</p>` : ""}
      ${isAlternate ? "" : `<blockquote>“${h(item.quote)}”</blockquote>`}
      ${walk.intro ? "<h3>Current behavior</h3>" : ""}<p>${h(choice.outcome)}</p>
      ${button("toggleBranch", "", `<strong>${isAlternate ? "Return to the example" : "What if…"} </strong>${h(other.title)} →`, "matter-option")}
      ${reviewStep(walk, item, step)}
      <aside><strong>What the evidence shows</strong><p>${h(choice.proof ?? item.proof)}</p><small>${walk.intro ? `Code at ${h(walk.revision)} and separate fixtures. No live run of the repair.` : "Fictional example based on code and separate tests. No live conversation or payment."}</small></aside>
      <h3>Explore the decision</h3>${caseRows(item.cases.map((name) => cases.find((entry) => entry.item.title === name)))}
      ${section(
        "In the product",
        item.behaviors.map((id) => byId.get(id))
      )}
      ${item.journeys.length > 0 ? `<h3>Related journeys</h3>${rows(item.journeys)}` : ""}
      ${evidence(item)}`;
  };
  const chapterNav = (walk) => {
    if (!walk.intro) {
      return "";
    }
    const tabs = chapters
      .map(
        (c) =>
          `<button type="button" data-chapter value="${hk(c.id)}" aria-label="${hk(c.title)}" ${walk === c ? 'aria-current="step"' : ""}>${h(c.tab)}</button>`
      )
      .join("");
    return `<div class="repair-head">Repair appointment · ${chapters.indexOf(walk) + 1} of ${chapters.length}</div><div class="repair-nav">${tabs}</div>`;
  };
  const drawMatter = (page) => {
    const walk = flows[page.flow];
    const card = (item, i, other) => {
      const choice = other ? item.branch : item;
      const isActive = page.step === i && Boolean(page.isAlternate) === other;
      const number = other ? "" : `<b>${i + 1}</b>`;
      return `<button type="button" class="${other ? "matter-other" : "matter-main"}" value="${i}" aria-pressed="${isActive}">
        ${number}<span><strong>${h(choice.title)}</strong><small>${h(choice.note)}</small></span></button>`;
    };
    const steps = walk.steps
      .map(
        (item, i) =>
          `<div class="matter-row" data-area="${item.area.toLowerCase()}">${card(item, i, false)}${card(item, i, true)}</div>`
      )
      .join("");
    stage.innerHTML = `<div class="matter-map" data-area="act">${chapterNav(walk)}<h2>${h(walk.example)}</h2>
      <div class="matter-row"><span>Example path</span><span>What could change?</span></div>${steps}</div>`;
    stage.onclick = (ev) => {
      const target = ev.target.closest("button");
      if (target?.hasAttribute("data-chapter")) {
        seek(0, target.value);
        stage.scrollTop = 0;
        stage.querySelector("[aria-current]")?.focus({ preventScroll: true });
      } else if (target) {
        seek(
          Number(target.value),
          page.flow,
          target.classList.contains("matter-other")
        );
        stage
          .querySelector('[aria-pressed="true"]')
          ?.focus({ preventScroll: true });
      }
    };
    const next = document.querySelector("#fl-next");
    if (next && page.step < walk.steps.length - 1) {
      next.title = page.isAlternate ? "Return to the example" : "Next step";
      next.setAttribute("aria-label", next.title);
    }
    requestAnimationFrame(() => {
      stage
        .querySelector('[aria-pressed="true"]')
        ?.scrollIntoView({ block: "nearest" });
    });
  };
  const draw = (page) => {
    if (page.domain) {
      stage.innerHTML = `<div class="life-board life-domains"><div class="life-heading">${button("home", "", "Life")} / Domains</div>
        <div class="life-domain-list">${domains
          .map(
            (d) =>
              `<button data-life="domain" value="${hk(d.id)}" aria-pressed="${d === page.domain}">${h(d.title)}<small>${h(d.question)}</small></button>`
          )
          .join("")}</div></div>`;
      stage.onclick = (ev) => {
        const b = ev.target.closest("[data-life]");
        if (b) {
          actions[b.dataset.life](b.value);
        }
      };
      return;
    }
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
    if (page.domain) {
      return page.entry ? casePage(page.entry) : domainPage(page.domain);
    }
    if (page.behavior) {
      return behavior(page.behavior);
    }
    if (page.group) {
      return capability(page.group);
    }
    if (page.journey) {
      return journeyPage(page.journey);
    }
    return page.step === undefined ? overview(page) : trace(page.step);
  };
  const show = () => {
    const page = current();
    const isWalk = page.flow && page.flow !== "promise";
    const renderBoard = isWalk ? drawMatter : draw;
    renderBoard(page);
    const content = isWalk ? matterPage(page) : pageContent(page);
    const back =
      stack.length > 1
        ? button("back", "", "‹ Back")
        : "<strong>Product</strong>";
    const switchView = page.domain
      ? button("home", "", "Product", "life-crumb")
      : button(
          "domain",
          domains[0].id,
          `Domains · ${domains.length}`,
          "life-crumb"
        );
    fp.showPanel(
      `<div class="life-view" data-area="${page.area.id}"><div class="life-top">${back}${switchView}${button("architecture", "", "Architecture ↗")}</div>${content}</div>`,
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
    if (Object.hasOwn(flows, fp.state.flow?.f.id)) {
      fp.stopFlow();
    }
  };
  const actions = {
    home() {
      stop();
      stack.splice(1);
      restore();
    },
    domain(value) {
      const domain = domainBy.get(value);

      remember();
      stop();
      if (current().entry && stack.at(-2)?.domain === domain) {
        stack.pop();
      } else {
        if (current().domain && !current().entry) {
          stack.pop();
        }
        stack.push({ domain, area: current().area });
      }
      show();
    },
    case(value) {
      const entry = cases.find((c) => c.key === value);
      remember();
      stop();
      stack.push({ domain: entry.domain, entry, area: current().area });
      show();
    },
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
    start(id) {
      remember();
      fp.startFlow(id);
    },
    toggleBranch() {
      seek(current().step, current().flow, !current().isAlternate);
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
  const seek = (index, id = "promise", isAlternate = false) => {
    if (fp.state.flow?.f.id !== id) {
      fp.startFlow(id);
    }
    const offset = index - fp.state.flow.i;
    if (offset > 0 && current().isAlternate) {
      syncStep(id, fp.state.flow.i);
    }
    for (let i = 0; i < Math.abs(offset); i += 1) {
      document.querySelector(offset > 0 ? "#fl-next" : "#fl-prev").click();
    }
    syncStep(id, index, isAlternate);
  };
  const restore = () => {
    const page = current();
    if (page.step !== undefined) {
      seek(page.step, page.flow, page.isAlternate);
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
    const refs = target.startsWith("f:")
      ? cases.filter(({ item }) =>
          [...item.sources, ...item.tests].some((ref) =>
            ref.startsWith(`${id}:`)
          )
        )
      : [];
    const references =
      refs.length > 0
        ? `<details class="life-uses"><summary>Domain cases · ${refs.length}</summary>
      ${refs.map(({ item, key }) => button("case", key, h(item.title), "life-link")).join("")}</details>`
        : "";
    const links =
      uses.length > 0
        ? `<details class="life-uses"><summary>Related behaviors · ${uses.length}</summary>
      ${uses.map((item) => button("behavior", item.id, h(item.title), "life-link")).join("")}</details>`
        : "";
    return {
      top: true,
      html:
        button("return", "", `${h(label)} →`, "life-link") + links + references,
      bind: (el) => {
        for (const b of el.querySelectorAll(".life-uses button")) {
          b.onclick = () => actions[b.dataset.life](b.value);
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
  // Floorplan can finish its graph layout after we have already selected a branch.
  // Preserve that selection when its panel event catches up with the canvas.
  const syncStep = (id, step, isAlternate = false) => {
    const page = current();
    if (
      page.flow !== id ||
      page.step !== step ||
      Boolean(page.isAlternate) !== isAlternate
    ) {
      if (page.flow) {
        stack.pop();
      }
      const title = flows[id].steps[step].area;
      stack.push({
        flow: id,
        step,
        isAlternate,
        area: areas.find((a) => a.title === title),
      });
    }
    show();
  };
  fp.on("panel", () => {
    const { flow } = fp.state;
    if (!Object.hasOwn(flows, flow?.f.id) || panel() || fp.state.selected) {
      return;
    }
    const page = current();
    const isSame = page.flow === flow.f.id && page.step === flow.i;
    syncStep(flow.f.id, flow.i, isSame && page.isAlternate);
  });
  document.addEventListener(
    "click",
    (ev) => {
      const { flow } = fp.state;
      if (!Object.hasOwn(flows, flow?.f.id)) {
        return;
      }
      const next = ev.target.closest("#fl-next");
      const isLast = flow.i === flow.f.steps.length - 1;
      if (next && !isLast && current().isAlternate) {
        ev.stopImmediatePropagation();
        actions.toggleBranch();
      } else if ((next && isLast) || ev.target.closest("#fl-x")) {
        requestAnimationFrame(() => {
          if (current().flow) {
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
