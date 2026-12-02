import { DEFAULT_BUILD_REFS } from "./status.ts";
import type { BuildRefs, Config, ProjectConfig } from "./types.ts";

const NATIVE_HOST = "dev.devdash.config";
const NAME_PATTERN = /^[A-Za-z0-9-]+$/;
const PATH_PATTERN = /^[\w.-]+\/[\w.-]+$/;

interface Draft {
  name: HTMLInputElement;
  repos: string[];
  sentry: string[];
  builds: BuildRefs;
}

const drafts = new Map<Element, Draft>();
const list = byId("projects");
const reviewInput = inputById("review-query");
const saveButton = byId("save");
let dragged: HTMLElement | null = null;

list.addEventListener("dragover", (event) => {
  if (!dragged) return;
  event.preventDefault();
  const before = [...list.children].find((child) => {
    const box = child.getBoundingClientRect();
    return child !== dragged && event.clientY < box.top + box.height / 2;
  });
  list.insertBefore(dragged, before ?? null);
});
list.addEventListener("drop", (event) => event.preventDefault());
byId("add-project").addEventListener("click", () => addProject({ name: "" }).focus());
saveButton.addEventListener("click", () => void save());

void load();

async function load(): Promise<void> {
  const [config, repos, sentry] = await Promise.all([
    readJson<Config>("projects.json"),
    readJson<string[]>("data/catalog-github.json"),
    readJson<string[]>("data/catalog-sentry.json"),
  ]);
  fillDatalist("github-repos", repos ?? []);
  fillDatalist("sentry-projects", sentry ?? []);

  if (!config) {
    saveButton.hidden = true;
    show("Cannot read projects.json. Run npm run deploy.", true);
    return;
  }
  reviewInput.value = config.review?.query ?? "";
  for (const project of config.projects) addProject(project);
}

function addProject(project: ProjectConfig): HTMLInputElement {
  const row = element("div", "project");
  const handle = element("div", "handle", "⠿");
  handle.title = "Drag to reorder";
  handle.addEventListener("pointerdown", () => (row.draggable = true));
  handle.addEventListener("pointerup", () => (row.draggable = false));
  row.addEventListener("dragstart", () => {
    dragged = row;
    row.classList.add("dragging");
  });
  row.addEventListener("dragend", () => {
    row.draggable = false;
    row.classList.remove("dragging");
    dragged = null;
  });

  const name = document.createElement("input");
  name.value = project.name;
  name.placeholder = "project-name";
  name.autocomplete = "off";
  const remove = element("button", "link", "Remove");
  remove.addEventListener("click", () => {
    drafts.delete(row);
    row.remove();
  });
  const head = element("div", "project-head");
  head.append(name, remove);

  const draft: Draft = {
    name,
    repos: [...(project.repos ?? [])],
    sentry: [...(project.sentry ?? [])],
    builds: { ...(project.builds ?? DEFAULT_BUILD_REFS) },
  };
  row.append(
    handle,
    head,
    picker("GitHub", draft.repos, "github-repos", "owner/repo"),
    picker("Sentry", draft.sentry, "sentry-projects", "org/project"),
    buildToggles(draft.builds),
  );
  drafts.set(row, draft);
  list.append(row);
  return name;
}

function picker(label: string, values: string[], listId: string, placeholder: string): HTMLElement {
  const body = element("div", "picker-body");
  const entry = document.createElement("input");
  entry.setAttribute("list", listId);
  entry.placeholder = placeholder;
  entry.autocomplete = "off";

  const render = (): void => {
    body.replaceChildren(
      ...values.map((value, index) => {
        const chip = element("span", "chip", value);
        const remove = element("button", undefined, "×");
        remove.title = `Remove ${value}`;
        remove.addEventListener("click", () => {
          values.splice(index, 1);
          render();
        });
        chip.append(remove);
        return chip;
      }),
      entry,
    );
  };
  const add = (): void => {
    const value = entry.value.trim();
    if (!PATH_PATTERN.test(value)) {
      entry.classList.toggle("invalid", value !== "");
      return;
    }
    if (!values.includes(value)) values.push(value);
    entry.value = "";
    render();
    entry.focus();
  };

  entry.addEventListener("input", (event) => {
    entry.classList.remove("invalid");
    // A pick from the datalist fires an input event that is not typed text.
    if (!(event instanceof InputEvent) || event.inputType === "insertReplacementText") add();
  });
  entry.addEventListener("keydown", (event) => {
    if (event.key === "Enter") add();
  });
  render();

  const wrap = element("div", "picker");
  wrap.append(element("span", "picker-label", label), body);
  return wrap;
}

function buildToggles(refs: BuildRefs): HTMLElement {
  const toggle = (key: keyof BuildRefs, text: string): HTMLElement => {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = refs[key];
    box.addEventListener("change", () => (refs[key] = box.checked));
    const label = element("label", "toggle");
    label.append(box, text);
    return label;
  };
  const body = element("div", "picker-body");
  body.append(toggle("main", "Default branch"), toggle("tags", "Tags"), toggle("branches", "Other branches"));
  const wrap = element("div", "picker");
  wrap.append(element("span", "picker-label", "Builds"), body);
  return wrap;
}

function buildConfig(): Config | string {
  const names = new Set<string>();
  const projects: ProjectConfig[] = [];
  for (const row of list.children) {
    const draft = drafts.get(row);
    if (!draft) continue;
    const name = draft.name.value.trim();
    if (!NAME_PATTERN.test(name)) return `Use only letters, digits, and dashes in the project name "${name}".`;
    if (names.has(name)) return `Two projects have the name "${name}".`;
    names.add(name);

    if (new Set(draft.sentry.map((entry) => entry.split("/")[0])).size > 1) {
      return `The project "${name}" has Sentry projects from more than one organization.`;
    }
    const defaultBuilds =
      draft.builds.main === DEFAULT_BUILD_REFS.main &&
      draft.builds.tags === DEFAULT_BUILD_REFS.tags &&
      draft.builds.branches === DEFAULT_BUILD_REFS.branches;
    projects.push({
      name,
      ...(draft.repos.length ? { repos: draft.repos } : {}),
      ...(draft.sentry.length ? { sentry: draft.sentry } : {}),
      ...(defaultBuilds ? {} : { builds: draft.builds }),
    });
  }

  const query = reviewInput.value.trim();
  return { ...(query ? { review: { query } } : {}), projects };
}

async function save(): Promise<void> {
  const config = buildConfig();
  if (typeof config === "string") {
    show(config, true);
    return;
  }
  try {
    const reply = await chrome.runtime.sendNativeMessage(NATIVE_HOST, { action: "save", payload: config });
    if (reply?.ok) {
      show("Saved. New data arrives with the next fetch, in 2 minutes or less.");
      void chrome.runtime.sendMessage("refresh");
      return;
    }
  } catch {}
  show("Cannot save. Read ~/Library/Logs/devdash.log, or run npm run setup again.", true);
}

function show(text: string, error = false): void {
  const message = byId("message");
  message.textContent = text;
  message.classList.toggle("error", error);
}

function fillDatalist(id: string, values: string[]): void {
  byId(id).replaceChildren(
    ...values.map((value) => {
      const option = document.createElement("option");
      option.value = value;
      return option;
    }),
  );
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    const response = await fetch(chrome.runtime.getURL(path), { cache: "no-store" });
    if (!response.ok) return undefined;
    return await response.json();
  } catch {
    return undefined;
  }
}

function element(tag: string, className?: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function byId(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw new Error(`options.html has no #${id}`);
  return node;
}

function inputById(id: string): HTMLInputElement {
  const node = byId(id);
  if (!(node instanceof HTMLInputElement)) throw new Error(`#${id} in options.html is not an input`);
  return node;
}
