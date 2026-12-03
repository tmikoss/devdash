import { buildStatus } from "./status.ts";
import type {
  BuildsRaw,
  Config,
  GithubRaw,
  JiraRaw,
  MetaRaw,
  ReviewRaw,
  SentryProjectRaw,
  SentryTimeseriesRaw,
  Status,
} from "./types.ts";

const ALARM = "refresh";
const NATIVE_HOST = "dev.devdash.config";
const SPIKE_BADGE_COLOR = "#D92D20";
const REVIEW_BADGE_COLOR = "#1B3A80";

chrome.runtime.onInstalled.addListener(() => {
  void chrome.alarms.create(ALARM, { periodInMinutes: 1 });
  void refresh();
});

chrome.runtime.onStartup.addListener(() => {
  void chrome.alarms.create(ALARM, { periodInMinutes: 1 });
  void refresh();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) void refresh();
});

chrome.runtime.onMessage.addListener((message) => {
  if (message === "refresh") void refresh();
});

chrome.idle.onStateChanged.addListener((state) => {
  void fetchOnUnlock(state);
});

async function fetchOnUnlock(state: `${chrome.idle.IdleState}`): Promise<void> {
  const { idleState } = await chrome.storage.session.get<{ idleState?: `${chrome.idle.IdleState}` }>("idleState");
  await chrome.storage.session.set({ idleState: state });
  if (state === "active" && idleState === "locked") {
    await chrome.runtime.sendNativeMessage(NATIVE_HOST, { action: "fetch" });
  }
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

async function refresh(): Promise<void> {
  const config = await readJson<Config>("projects.json");
  if (!config) return;

  const repoProjects = config.projects.filter((project) => project.repos?.length);
  const jiraProjects = config.projects.filter((project) => project.jira);
  const sentryProjects = config.projects.filter((project) => project.sentry?.length);
  const idPaths = sentryProjects.flatMap((project) => project.sentry ?? []);

  const [meta, review, github, builds, jira, sentry, ids, stored] = await Promise.all([
    readJson<MetaRaw>("data/meta.json"),
    readJson<ReviewRaw>("data/review.json"),
    readJson<GithubRaw>("data/github.json"),
    Promise.all(
      repoProjects.map(async (project) =>
        [project.name, await readJson<BuildsRaw>(`data/builds-${project.name}.json`)] as const,
      ),
    ),
    Promise.all(
      jiraProjects.map(async (project) =>
        [project.name, await readJson<JiraRaw>(`data/jira-${project.name}.json`)] as const,
      ),
    ),
    Promise.all(
      sentryProjects.map(async (project) =>
        [project.name, await readJson<SentryTimeseriesRaw>(`data/sentry-${project.name}.json`)] as const,
      ),
    ),
    Promise.all(
      idPaths.map(async (key) =>
        [key, await readJson<SentryProjectRaw>(`data/sentry-project-${key.replace("/", "-")}.json`)] as const,
      ),
    ),
    chrome.storage.local.get<{ status?: Status }>("status"),
  ]);

  const status = buildStatus(
    config,
    {
      meta,
      review,
      github,
      builds: Object.fromEntries(builds),
      jira: Object.fromEntries(jira),
      sentry: Object.fromEntries(sentry),
      sentryProjects: Object.fromEntries(ids),
    },
    new Date(),
    stored.status,
  );

  await updateBadge(status);
  if (stored.status && sameData(stored.status, status)) return;
  await chrome.storage.local.set({ status });
}

function sameData(a: Status, b: Status): boolean {
  return JSON.stringify({ ...a, generatedAt: "" }) === JSON.stringify({ ...b, generatedAt: "" });
}

async function updateBadge(status: Status): Promise<void> {
  const spike = status.projects.some((project) => project.sentry?.series?.spike);
  const review = status.cards.find((card) => card.id === "review")?.value ?? 0;
  if (spike) {
    await chrome.action.setBadgeBackgroundColor({ color: SPIKE_BADGE_COLOR });
    await chrome.action.setBadgeText({ text: "!" });
  } else if (review > 0) {
    await chrome.action.setBadgeBackgroundColor({ color: REVIEW_BADGE_COLOR });
    await chrome.action.setBadgeText({ text: String(review) });
  } else {
    await chrome.action.setBadgeText({ text: "" });
  }
}
