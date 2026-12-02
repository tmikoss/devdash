type DashStatus = import("./types.ts").Status;
type DashProject = import("./types.ts").Project;
type DashSentry = import("./types.ts").Sentry;

const CACHE_KEY = "devdash.status";
const MINUTE_MS = 60 * 1000;
const MIN_BAR_SCALE = 6;
const COLUMNS = ["prs", "dependabot", "builds", "jira", "sentry"];

let shown: DashStatus | null = loadCached();
renderPage(shown);

pullStored();
chrome.storage.local.onChanged.addListener((changes) => {
  if ("status" in changes) pullStored();
});
setInterval(() => renderPage(shown), 30 * 1000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) renderPage(shown);
});
void chrome.runtime.sendMessage("refresh");

function loadCached(): DashStatus | null {
  const cached = localStorage.getItem(CACHE_KEY);
  return cached ? JSON.parse(cached) : null;
}

function pullStored(): void {
  void chrome.storage.local.get<{ status?: DashStatus }>("status").then(({ status }) => accept(status));
}

function accept(next: DashStatus | undefined): void {
  if (!next) return;
  const json = JSON.stringify(next);
  if (json === localStorage.getItem(CACHE_KEY)) return;
  localStorage.setItem(CACHE_KEY, json);
  shown = next;
  renderPage(next);
}

function element(tag: string, className?: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function byId(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`newtab.html has no #${id}`);
  return node;
}

function clock(iso: string): string {
  const date = new Date(iso);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function renderPage(status: DashStatus | null): void {
  const now = Date.now();
  const updated = byId("updated");
  updated.classList.toggle("old", Boolean(status?.staleAt && now > Date.parse(status.staleAt)));
  if (!status?.updatedAt) updated.textContent = "Waiting for first data";
  else if (updated.classList.contains("old")) updated.textContent = `Not updated since ${clock(status.updatedAt)}`;
  else updated.textContent = `Updated ${clock(status.updatedAt)}`;

  const cards = byId("cards");
  cards.replaceChildren(
    ...(status?.cards ?? []).flatMap((card) => {
      if (!card.value) return [];
      const pill = element(card.link ? "a" : "div", "card");
      if (pill instanceof HTMLAnchorElement && card.link) pill.href = card.link;
      pill.append(
        element("span", card.stale ? "card-count stale" : "card-count", String(card.value)),
        element("span", "card-label", card.label),
      );
      return [pill];
    }),
  );

  const projects = status?.projects ?? [];
  const hot = projects.filter((project) => project.attention);
  byId("first-label").textContent = hot.length ? "Needs attention" : "Projects";
  const quiet = projects.filter((project) => !project.attention && !isEmpty(project));
  byId("quiet-label").hidden = hot.length === 0 || quiet.length === 0;
  const hotRows = hot.map((project) => renderRow(status, project, "hot", now));
  const quietRows = quiet.map((project) => renderRow(status, project, "quiet", now));
  byId("hot").replaceChildren(...hotRows);
  byId("quiet").replaceChildren(...quietRows);

  const rows = [...hotRows, ...quietRows];
  const table = byId("table");
  COLUMNS.forEach((column, index) => {
    const empty = rows.length > 0 && rows.every((row) => !row.children[index + 1]?.hasChildNodes());
    table.classList.toggle(`no-${column}`, empty);
  });
}

function isEmpty(project: DashProject): boolean {
  const series = project.sentry?.series;
  return (
    project.prs?.open === 0 &&
    project.dependabot?.open === 0 &&
    project.builds?.failed === 0 &&
    project.jira?.open === 0 &&
    !project.jira.more &&
    (!project.sentry || (series != null && series.last24h === 0 && ![...series.hours, ...series.tail].some(Boolean)))
  );
}

function renderRow(status: DashStatus | null, project: DashProject, kind: "hot" | "quiet", now: number): HTMLElement {
  const row = element("div", `row ${kind}`);

  const name = element("div", "name");
  const line = element("div", "name-line");
  line.append(element("span", "project-name", project.displayName));
  if (project.sentry?.stale) line.append(element("span", "stale-tag", staleText(project.sentry, now)));
  name.append(line);
  if (kind === "hot" && project.reason) name.append(element("span", "reason", project.reason));
  row.append(name);

  if (project.prs) {
    row.append(numberCell(project.prs.open > 0 ? String(project.prs.open) : "", project.prs.link, ""));
  } else {
    row.append(unknownCell(status?.health.github.lastError ?? "No GitHub data yet"));
  }

  const alerts = project.dependabot;
  if (alerts) {
    let text = alerts.open > 0 ? String(alerts.open) : "";
    let tone = "";
    if (alerts.critical > 0) {
      text += ` · ${alerts.critical} crit`;
      tone = "alert";
    } else if (alerts.high > 0) {
      text += ` · ${alerts.high} high`;
      tone = "warn";
    }
    row.append(numberCell(text, alerts.link, tone));
  } else {
    row.append(unknownCell(status?.health.dependabot.lastError ?? "No Dependabot data yet"));
  }

  if (project.builds) {
    const failed = project.builds.failed;
    row.append(numberCell(failed > 0 ? String(failed) : "", project.builds.link, failed > 0 ? "alert" : ""));
  } else {
    // A cached status from an older build has no health.builds. A throw here stops the script before it loads new data.
    row.append(unknownCell(status?.health.builds?.lastError ?? "No build data yet"));
  }

  if (project.jira) {
    const { open, more, link } = project.jira;
    row.append(numberCell(more ? `>${open}` : open > 0 ? String(open) : "", link, ""));
  } else {
    row.append(unknownCell(status?.health.jira?.lastError ?? "No Jira data yet"));
  }

  row.append(renderSentry(project.sentry));
  return row;
}

function staleText(sentry: DashSentry, now: number): string {
  if (!sentry.lastSuccess) return "stale";
  return `stale ${Math.floor((now - Date.parse(sentry.lastSuccess)) / MINUTE_MS)} min`;
}

function numberCell(text: string, link: string | null, tone: string): HTMLElement {
  const cell = element(link ? "a" : "span", `num ${tone}`.trim(), text);
  if (cell instanceof HTMLAnchorElement && link) {
    cell.href = link;
    cell.classList.add("hit");
  }
  return cell;
}

function unknownCell(reason: string): HTMLElement {
  const cell = element("span", "num unknown", "?");
  cell.title = reason;
  return cell;
}

function renderSentry(sentry: DashSentry | undefined): HTMLElement {
  const series = sentry?.series;
  const link = sentry?.link;
  const area = element(link ? "a" : "div", "spark");
  if (area instanceof HTMLAnchorElement && link) {
    area.href = link;
    area.classList.add("hit");
    area.setAttribute("aria-label", "Sentry errors, last 24 hours");
  }
  if (!sentry || !series) return area;
  if (sentry.stale) area.classList.add("stale");

  const scale = Math.max(MIN_BAR_SCALE, ...series.hours, ...series.tail.map((count) => count * 6));
  const bar = (value: number, spike: boolean): HTMLElement => {
    const node = element("span", `bar${value === 0 ? " zero" : ""}${spike ? " spike" : ""}`);
    node.style.height = `${Math.max(value === 0 ? 6 : 12, Math.round((value / scale) * 100))}%`;
    return node;
  };

  const hours = element("span", "bars");
  hours.append(...series.hours.map((count) => bar(count, false)));
  const tail = element("span", "tail");
  tail.append(...series.tail.map((count, index) => bar(count * 6, series.spikeBuckets.includes(index))));
  const total = element("span", sentry.stale ? "total stale" : "total", series.last24h > 0 ? String(series.last24h) : "");
  area.append(hours, tail, total);
  return area;
}
