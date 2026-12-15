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
  style.textContent = globalThis.lifeProductStyle;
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
  const { drawMatter, matterPage, symbols } = globalThis.lifeProductWalk({
    button,
    byId,
    caseRows,
    cases,
    chapters,
    evidence,
    flows,
    h,
    hk,
    rows,
    section,
    seek: (...args) => seek(...args),
    stage,
  });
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
