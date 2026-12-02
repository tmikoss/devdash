import type {
  Alerts,
  BuildRefs,
  Builds,
  BuildsRaw,
  Card,
  Config,
  Count,
  GithubRaw,
  Jira,
  JiraRaw,
  Project,
  ProjectConfig,
  RawFiles,
  RepoBlock,
  Sentry,
  SentrySeries,
  SentryTimeseriesRaw,
  SourceHealth,
  Status,
  WorkflowRunRaw,
} from "./types.ts";

export const DEFAULT_BUILD_REFS: BuildRefs = { main: true, tags: true, branches: false };

const STALE_AFTER_MS = 6 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const BUCKETS_PER_HOUR = 6;
const HOURLY_BARS = 23;
const SPIKE_MIN_LAST_HOUR = 5;
const SPIKE_MIN_BUCKET = 3;
const SPIKE_FACTOR = 3;
const REVIEW_LINK = "https://github.com/pulls/review-requested";
const FAILED_CONCLUSIONS = new Set(["failure", "timed_out", "startup_failure"]);

export function buildStatus(config: Config, files: RawFiles, now: Date, previous?: Status): Status {
  const health = (key: string, fileMissing: boolean): SourceHealth => {
    const source = files.meta?.sources[key];
    const lastSuccess = source?.lastSuccess ?? null;
    return {
      lastSuccess,
      stale: fileMissing || lastSuccess === null || now.getTime() - Date.parse(lastSuccess) > STALE_AFTER_MS,
      lastError: source?.lastError?.message ?? null,
    };
  };

  const reviewHealth = health("review", files.review === undefined);
  const previousReview = previous?.cards.find((card) => card.id === "review");
  const reviewCount = files.review?.length ?? previousReview?.value ?? null;
  const reviewLink = config.review
    ? `https://github.com/pulls?q=${encodeURIComponent(config.review.query)}`
    : REVIEW_LINK;
  const review: Card = {
    id: "review",
    label: "Review",
    value: reviewCount,
    link: reviewCount ? reviewLink : null,
    stale: reviewHealth.stale,
  };

  const github = files.github;
  const githubHealth = health("github", github === undefined);
  const alertError = github?.errors?.find((error) => error.path?.[1] === "vulnerabilityAlerts");
  const repoError = github?.errors?.find((error) => error.path?.[1] !== "vulnerabilityAlerts");
  const blocks = repoBlocks(github);

  const sentryHealths: SourceHealth[] = [];
  const buildHealths: SourceHealth[] = [];
  const jiraHealths: SourceHealth[] = [];

  const projects = config.projects.map((projectConfig): Project => {
    const before = previous?.projects.find((project) => project.name === projectConfig.name);
    const repos = projectConfig.repos ?? [];
    const prs = github ? projectPrs(repos, blocks) : (before?.prs ?? null);
    const dependabot = github ? projectAlerts(repos, blocks) : (before?.dependabot ?? null);

    let builds: Builds | null = { failed: 0, label: null, link: null };
    if (repos.length) {
      const raw = files.builds[projectConfig.name];
      buildHealths.push(health(`builds-${projectConfig.name}`, raw === undefined));
      builds =
        raw && github
          ? projectBuilds(repos, projectConfig.builds ?? DEFAULT_BUILD_REFS, raw, blocks)
          : (before?.builds ?? null);
    }

    let jira: Jira | null = { open: 0, more: false, link: null };
    if (projectConfig.jira) {
      const raw = files.jira[projectConfig.name];
      jiraHealths.push(health(`jira-${projectConfig.name}`, raw === undefined));
      jira = raw ? projectJira(raw) : (before?.jira ?? null);
    }

    let sentry: Sentry | undefined;
    if (projectConfig.sentry?.length) {
      const raw = files.sentry[projectConfig.name];
      const sentryHealth = health(`sentry-${projectConfig.name}`, raw === undefined);
      sentryHealths.push(sentryHealth);
      const series = raw ? toSeries(raw, now) : (before?.sentry?.series ?? null);
      sentry = {
        series,
        link: series && hasErrors(series) ? sentryLink(projectConfig, files) : null,
        stale: sentryHealth.stale,
        lastSuccess: sentryHealth.lastSuccess,
      };
    }

    const series = sentry?.series;
    const critical = dependabot?.critical ?? 0;
    let reason: string | null = null;
    if (series?.spike) {
      reason = `Error spike · ${sum(series.tail)} in the last hour, ${usually(baseline(series.hours))}`;
    } else if (builds?.label) {
      reason = builds.label;
    } else if (critical > 0) {
      reason = `${critical} critical Dependabot alert${critical === 1 ? "" : "s"}`;
    }

    return {
      name: projectConfig.name,
      displayName: projectConfig.displayName ?? projectConfig.name,
      attention: reason !== null,
      reason,
      prs,
      dependabot,
      builds,
      jira,
      ...(sentry ? { sentry } : {}),
    };
  });

  const rank = (project: Project): number => {
    if (project.sentry?.series?.spike) return 0;
    if (project.attention) return 1;
    return 2;
  };
  const sorted = projects
    .map((project, index) => ({ project, index }))
    .sort((a, b) => rank(a.project) - rank(b.project) || a.index - b.index)
    .map(({ project }) => project);

  const updated = Math.max(
    ...[reviewHealth, githubHealth, ...buildHealths, ...jiraHealths, ...sentryHealths].map((source) =>
      source.lastSuccess === null ? 0 : Date.parse(source.lastSuccess),
    ),
  );

  return {
    generatedAt: now.toISOString(),
    updatedAt: updated > 0 ? new Date(updated).toISOString() : null,
    staleAt: updated > 0 ? new Date(updated + STALE_AFTER_MS).toISOString() : null,
    cards: [review],
    projects: sorted,
    health: {
      github: { ...githubHealth, lastError: githubHealth.lastError ?? repoError?.message ?? null },
      dependabot: { ...githubHealth, lastError: alertError?.message ?? githubHealth.lastError },
      builds: combineHealth(buildHealths),
      jira: combineHealth(jiraHealths),
      sentry: combineHealth(sentryHealths),
    },
  };
}

function repoBlocks(github: GithubRaw | undefined): Map<string, RepoBlock> {
  const blocks = new Map<string, RepoBlock>();
  for (const block of Object.values(github?.data ?? {})) {
    if (block) blocks.set(block.nameWithOwner.toLowerCase(), block);
  }
  return blocks;
}

function projectPrs(repos: string[], blocks: Map<string, RepoBlock>): Count | null {
  let open = 0;
  for (const repo of repos) {
    const block = blocks.get(repo.toLowerCase());
    if (!block) return null;
    open += block.pullRequests.totalCount;
  }
  if (open === 0) return { open, link: null };
  const [only] = repos;
  if (repos.length === 1 && only) return { open, link: `https://github.com/${only}/pulls` };
  const query = `is:pr is:open (${repos.map((repo) => `repo:${repo}`).join(" OR ")})`;
  return { open, link: `https://github.com/pulls?q=${encodeURIComponent(query)}` };
}

function projectAlerts(repos: string[], blocks: Map<string, RepoBlock>): Alerts | null {
  let open = 0;
  let high = 0;
  let critical = 0;
  let link: string | null = null;
  for (const repo of repos) {
    const alerts = blocks.get(repo.toLowerCase())?.vulnerabilityAlerts;
    if (!alerts) return null;
    open += alerts.totalCount;
    for (const node of alerts.nodes) {
      if (node.securityVulnerability.severity === "CRITICAL") critical += 1;
      if (node.securityVulnerability.severity === "HIGH") high += 1;
    }
    if (link === null && alerts.totalCount > 0) link = `https://github.com/${repo}/security/dependabot`;
  }
  const owners = new Set(repos.map((repo) => repo.split("/")[0]));
  const [owner] = owners;
  if (link !== null && repos.length > 1 && owners.size === 1 && owner) {
    const names = repos.map((repo) => repo.split("/")[1]).join(",");
    link = `https://github.com/orgs/${owner}/security/alerts/dependabot?q=${encodeURIComponent(`is:open repo:${names}`)}`;
  }
  return { open, high, critical, link };
}

function projectBuilds(
  repos: string[],
  refs: BuildRefs,
  raw: BuildsRaw,
  blocks: Map<string, RepoBlock>,
): Builds | null {
  const failed: WorkflowRunRaw[] = [];
  for (const repo of repos) {
    const runs = raw[repo];
    const block = blocks.get(repo.toLowerCase());
    if (!runs || !block) return null;
    const tags = new Set(block.refs.nodes.map((tag) => tag.name));
    const latest = new Map<string, WorkflowRunRaw>();
    for (const run of runs) {
      if (run.event === "dynamic" || run.status !== "completed" || run.conclusion === "cancelled") continue;
      let kind: keyof BuildRefs = "branches";
      if (run.head_branch === block.defaultBranchRef?.name) kind = "main";
      else if (run.head_branch !== null && tags.has(run.head_branch)) kind = "tags";
      if (!refs[kind]) continue;
      const key = `${run.workflow_id} ${kind === "branches" ? run.head_branch : kind}`;
      if (!latest.has(key)) latest.set(key, run);
    }
    for (const run of latest.values()) {
      if (run.conclusion !== null && FAILED_CONCLUSIONS.has(run.conclusion)) failed.push(run);
    }
  }
  failed.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  const [newest] = failed;
  if (!newest) return { failed: 0, label: null, link: null };
  return {
    failed: failed.length,
    label: failed.length === 1 ? `${newest.name} failed on ${newest.head_branch}` : `${failed.length} failed builds`,
    link: newest.html_url,
  };
}

function projectJira(raw: JiraRaw): Jira {
  const open = raw.keys.length;
  return {
    open,
    more: raw.hasNextPage,
    link: open > 0 ? `https://${raw.site}/issues/?jql=${encodeURIComponent(raw.jql)}` : null,
  };
}

function toSeries(raw: SentryTimeseriesRaw, now: Date): SentrySeries {
  const values = raw.timeSeries[0]?.values ?? [];
  const complete = values
    .filter((bucket) => !bucket.incomplete)
    .map((bucket) => bucket.value)
    .slice(-(HOURLY_BARS + 1) * BUCKETS_PER_HOUR);
  const hours: number[] = [];
  for (let hour = 0; hour < HOURLY_BARS; hour += 1) {
    hours.push(sum(complete.slice(hour * BUCKETS_PER_HOUR, (hour + 1) * BUCKETS_PER_HOUR)));
  }
  const tail = complete.slice(-BUCKETS_PER_HOUR);
  const since = now.getTime() - DAY_MS;
  const last24h = sum(values.filter((bucket) => bucket.timestamp >= since).map((bucket) => bucket.value));
  const threshold = SPIKE_FACTOR * baseline(hours);
  const lastHour = sum(tail);
  const spike = lastHour >= SPIKE_MIN_LAST_HOUR && lastHour >= threshold;
  const spikeBuckets = spike
    ? tail.flatMap((count, index) => (count >= SPIKE_MIN_BUCKET && count * BUCKETS_PER_HOUR >= threshold ? [index] : []))
    : [];
  return { spike, hours, tail, spikeBuckets, last24h };
}

function baseline(hours: number[]): number {
  return sum(hours) / HOURLY_BARS;
}

function usually(value: number): string {
  return value < 1 ? "usually under 1" : `usually about ${Math.round(value)}`;
}

function hasErrors(series: SentrySeries): boolean {
  return sum(series.hours) + sum(series.tail) + series.last24h > 0;
}

function sentryLink(project: ProjectConfig, files: RawFiles): string | null {
  const paths = project.sentry ?? [];
  const [first] = paths;
  if (!first) return null;
  const org = first.split("/")[0];
  const ids: string[] = [];
  for (const path of paths) {
    const id = files.sentryProjects[path]?.id;
    if (id === undefined) return null;
    ids.push(id);
  }
  const query = [...ids.map((id) => `project=${id}`), "statsPeriod=24h"].join("&");
  return `https://${org}.sentry.io/issues/?${query}`;
}

function combineHealth(healths: SourceHealth[]): SourceHealth {
  let lastSuccess: string | null = null;
  for (const health of healths) {
    if (health.lastSuccess === null) {
      lastSuccess = null;
      break;
    }
    if (lastSuccess === null || Date.parse(health.lastSuccess) < Date.parse(lastSuccess)) {
      lastSuccess = health.lastSuccess;
    }
  }
  return {
    lastSuccess,
    stale: healths.some((health) => health.stale),
    lastError: healths.find((health) => health.lastError !== null)?.lastError ?? null,
  };
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
