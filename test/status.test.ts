import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { buildStatus } from "../src/status.ts";
import type {
  BuildRefs,
  BuildsRaw,
  Config,
  GithubRaw,
  JiraRaw,
  MetaRaw,
  Project,
  RawFiles,
  ReviewRaw,
  Status,
} from "../src/types.ts";
import { designHours, designSentry, designSentryProjects, timeseries, zeros } from "./fixtures/timeseries.ts";

const fixture = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(`fixtures/${name}`, import.meta.url), "utf8"));

const NOW = new Date("2026-12-02T13:02:00Z");

function files(): RawFiles {
  return {
    meta: fixture<MetaRaw>("meta.json"),
    review: fixture<ReviewRaw>("review.json"),
    github: fixture<GithubRaw>("github.json"),
    builds: fixture<Record<string, BuildsRaw>>("builds.json"),
    jira: fixture<Record<string, JiraRaw>>("jira.json"),
    sentry: designSentry(NOW),
    sentryProjects: { ...designSentryProjects },
  };
}

const config = fixture<Config>("config.json");

function project(status: Status, name: string): Project {
  const found = status.projects.find((entry) => entry.name === name);
  assert.ok(found, `project ${name} is missing`);
  return found;
}

function singleProject(hours: number[], tail: number[]): Project {
  const status = buildStatus(
    { projects: [{ name: "solo", sentry: ["acme/solo"] }] },
    { builds: {}, jira: {}, sentry: { solo: timeseries(NOW, hours, tail) }, sentryProjects: {} },
    NOW,
  );
  const [only] = status.projects;
  assert.ok(only);
  return only;
}

describe("buildStatus on the fixture files", () => {
  const status = buildStatus(config, files(), NOW);

  it("puts spike projects first, then other attention projects, then config order", () => {
    assert.deepEqual(
      status.projects.map((entry) => entry.name),
      ["client-portal", "marketing-site", "meter-readings", "docs-site", "billing-api", "mobile-backend", "ops-scripts"],
    );
    assert.deepEqual(
      status.projects.map((entry) => entry.attention),
      [true, true, true, true, false, false, false],
    );
  });

  it("writes the reason lines", () => {
    assert.equal(project(status, "client-portal").reason, "Error spike · 19 in the last hour, usually under 1");
    assert.equal(project(status, "marketing-site").reason, "1 critical Dependabot alert");
    assert.equal(project(status, "meter-readings").reason, "Test failed on main");
    assert.equal(project(status, "docs-site").reason, "Release failed on v3.0.0");
    assert.equal(project(status, "billing-api").reason, null);
  });

  it("marks the spike buckets of a spiking project", () => {
    const sentry = project(status, "client-portal").sentry;
    assert.deepEqual(sentry?.series?.tail, [0, 1, 0, 2, 4, 12]);
    assert.deepEqual(sentry?.series?.spikeBuckets, [4, 5]);
    assert.deepEqual(sentry?.series?.hours, designHours.clientPortal);
  });

  it("counts the last 24 hours, including the current partial bucket", () => {
    assert.equal(project(status, "client-portal").sentry?.series?.last24h, 1 + 1 + 19 + 2);
    assert.equal(project(status, "billing-api").sentry?.series?.last24h, 34 - 2 + 1);
  });

  it("sums PRs and alerts across repos and links them", () => {
    const portal = project(status, "client-portal");
    assert.deepEqual(portal.prs, {
      open: 3,
      link: "https://github.com/pulls?q=is%3Apr%20is%3Aopen%20(repo%3Aacme%2Fclient-portal-web%20OR%20repo%3Aacme%2Fclient-portal-api)",
    });
    assert.deepEqual(portal.dependabot, {
      open: 2,
      high: 1,
      critical: 0,
      link: "https://github.com/orgs/acme/security/alerts/dependabot?q=is%3Aopen%20repo%3Aclient-portal-web%2Cclient-portal-api",
    });
    assert.equal(
      portal.sentry?.link,
      "https://acme.sentry.io/issues/?project=104&project=105&statsPeriod=24h",
    );
  });

  it("links Dependabot to the first repo with alerts when the repos have different owners", () => {
    const github = fixture<GithubRaw>("github.json");
    assert.ok(github.data?.r4);
    github.data.r4.nameWithOwner = "other/client-portal-api";
    const mixed = buildStatus(
      { projects: [{ name: "mixed", repos: ["acme/client-portal-web", "other/client-portal-api"] }] },
      { github, builds: {}, jira: {}, sentry: {}, sentryProjects: {} },
      NOW,
    );
    assert.equal(mixed.projects[0]?.dependabot?.link, "https://github.com/other/client-portal-api/security/dependabot");
  });

  it("links the PRs of a single repo to the pull request page of the repo", () => {
    assert.deepEqual(project(status, "marketing-site").prs, {
      open: 2,
      link: "https://github.com/acme/marketing-site/pulls",
    });
  });

  it("links a single repo to its own Dependabot page", () => {
    assert.equal(
      project(status, "marketing-site").dependabot?.link,
      "https://github.com/acme/marketing-site/security/dependabot",
    );
  });

  it("links to the Sentry org of the project entries", () => {
    assert.equal(
      project(status, "mobile-backend").sentry?.link,
      "https://acme-eu.sentry.io/issues/?project=201&statsPeriod=24h",
    );
  });

  it("gives zero counts no link", () => {
    assert.deepEqual(project(status, "meter-readings").prs, { open: 0, link: null });
    assert.deepEqual(project(status, "billing-api").dependabot, { open: 0, high: 0, critical: 0, link: null });
    assert.equal(project(status, "marketing-site").sentry?.link, null);
  });

  it("treats refused Dependabot alerts as unknown but keeps the PR count", () => {
    const ops = project(status, "ops-scripts");
    assert.equal(ops.dependabot, null);
    assert.deepEqual(ops.prs, { open: 0, link: null });
    assert.equal(status.health.dependabot.lastError, "Resource not accessible by integration");
  });

  it("shows the display name and falls back to the name", () => {
    const named = buildStatus(
      { projects: [{ name: "bao-sia", displayName: "BAO SIA Scoro–APUS" }, { name: "docs" }] },
      { builds: {}, jira: {}, sentry: {}, sentryProjects: {} },
      NOW,
    );
    assert.deepEqual(
      named.projects.map((entry) => [entry.name, entry.displayName]),
      [["bao-sia", "BAO SIA Scoro–APUS"], ["docs", "docs"]],
    );
  });

  it("leaves Sentry out for a project without Sentry config", () => {
    assert.equal("sentry" in project(status, "docs-site"), false);
  });

  it("marks a Sentry source stale after 6 minutes", () => {
    const ops = project(status, "ops-scripts").sentry;
    assert.equal(ops?.stale, true);
    assert.equal(ops?.lastSuccess, "2026-12-02T12:48:00Z");
    assert.equal(project(status, "billing-api").sentry?.stale, false);
    assert.deepEqual(status.health.sentry, {
      lastSuccess: "2026-12-02T12:48:00Z",
      stale: true,
      lastError: "sentry api: 401 Unauthorized",
    });
    assert.equal(status.health.github.stale, false);
  });

  it("builds the review card", () => {
    assert.deepEqual(status.cards, [
      { id: "review", label: "Review", value: 2, link: "https://github.com/pulls/review-requested", stale: false },
    ]);
  });

  it("links the review card to the custom query when the config has one", () => {
    const custom = buildStatus(
      { ...config, review: { query: "is:open is:pr review-requested:octo -label:dependencies" } },
      files(),
      NOW,
    );
    assert.equal(
      custom.cards[0]?.link,
      "https://github.com/pulls?q=is%3Aopen%20is%3Apr%20review-requested%3Aocto%20-label%3Adependencies",
    );
  });

  it("stamps the generation time and the newest data time", () => {
    assert.equal(status.generatedAt, "2026-12-02T13:02:00.000Z");
    assert.equal(status.updatedAt, "2026-12-02T13:00:40.000Z");
    assert.equal(status.staleAt, "2026-12-02T13:06:40.000Z");
  });

  it("flags the spike on the series", () => {
    assert.equal(project(status, "client-portal").sentry?.series?.spike, true);
    assert.equal(project(status, "billing-api").sentry?.series?.spike, false);
  });
});

describe("buildStatus with failed sources", () => {
  const previous = buildStatus(config, files(), NOW);
  const later = new Date(NOW.getTime() + 2 * 60 * 1000);

  it("keeps the previous GitHub data and marks it stale when github.json is missing", () => {
    const status = buildStatus(config, { ...files(), github: undefined }, later, previous);
    assert.deepEqual(project(status, "client-portal").prs, project(previous, "client-portal").prs);
    assert.deepEqual(project(status, "marketing-site").dependabot, project(previous, "marketing-site").dependabot);
    assert.deepEqual(project(status, "meter-readings").builds, project(previous, "meter-readings").builds);
    assert.equal(status.health.github.stale, true);
    assert.equal(status.health.dependabot.stale, true);
  });

  it("keeps the previous Sentry series and marks it stale when the file is missing", () => {
    const status = buildStatus(config, { ...files(), sentry: { ...files().sentry, "billing-api": undefined } }, later, previous);
    const sentry = project(status, "billing-api").sentry;
    assert.deepEqual(sentry?.series, project(previous, "billing-api").sentry?.series);
    assert.equal(sentry?.stale, true);
  });

  it("keeps the previous review count when review.json is missing", () => {
    const status = buildStatus(config, { ...files(), review: undefined }, later, previous);
    assert.equal(status.cards[0]?.value, 2);
    assert.equal(status.cards[0]?.stale, true);
  });

  it("keeps the previous build data when a builds file is missing", () => {
    const status = buildStatus(config, { ...files(), builds: { ...files().builds, "meter-readings": undefined } }, later, previous);
    assert.deepEqual(project(status, "meter-readings").builds, project(previous, "meter-readings").builds);
    assert.equal(status.health.builds.stale, true);
  });

  it("marks everything stale and unknown on the very first run with no files", () => {
    const status = buildStatus(config, { builds: {}, jira: {}, sentry: {}, sentryProjects: {} }, NOW);
    assert.equal(status.cards[0]?.value, null);
    assert.equal(status.updatedAt, null);
    assert.equal(status.staleAt, null);
    assert.equal(project(status, "billing-api").prs, null);
    assert.equal(project(status, "billing-api").builds, null);
    assert.equal(project(status, "billing-api").sentry?.series, null);
    assert.equal(status.health.github.stale, true);
    assert.equal(status.health.sentry.stale, true);
  });

  it("treats a repo that GitHub cannot resolve as unknown", () => {
    const github = fixture<GithubRaw>("github.json");
    assert.ok(github.data);
    github.data.r4 = null;
    github.errors = [{ type: "NOT_FOUND", path: ["r4"], message: "Could not resolve to a Repository" }];
    const status = buildStatus(config, { ...files(), github }, NOW);
    assert.equal(project(status, "client-portal").prs, null);
    assert.equal(project(status, "client-portal").dependabot, null);
    assert.equal(project(status, "client-portal").builds, null);
    assert.equal(status.health.github.lastError, "Could not resolve to a Repository");
  });

  it("gives no Sentry link when a project ID file is missing", () => {
    const { "acme/client-portal-api": _missing, ...sentryProjects } = files().sentryProjects;
    const status = buildStatus(config, { ...files(), sentryProjects }, NOW);
    assert.equal(project(status, "client-portal").sentry?.link, null);
  });
});

describe("spike rules", () => {
  it("needs at least 5 errors in the last hour", () => {
    const solo = singleProject(zeros(23), [0, 0, 0, 0, 1, 3]);
    assert.equal(solo.attention, false);
    assert.deepEqual(solo.sentry?.series?.spikeBuckets, []);
  });

  it("needs at least 3 times the baseline", () => {
    const steady = new Array<number>(23).fill(2);
    assert.equal(singleProject(steady, [1, 1, 1, 1, 1, 0]).attention, false);
    const spiking = singleProject(steady, [1, 1, 1, 1, 1, 1]);
    assert.equal(spiking.attention, true);
    assert.equal(spiking.reason, "Error spike · 6 in the last hour, usually about 2");
  });

  it("marks only buckets with at least 3 errors at 3 times the baseline rate", () => {
    const steady = new Array<number>(23).fill(6);
    const solo = singleProject(steady, [3, 3, 3, 0, 3, 6]);
    assert.equal(solo.attention, true);
    assert.deepEqual(solo.sentry?.series?.spikeBuckets, [0, 1, 2, 4, 5]);
    const highBaseline = singleProject(new Array<number>(23).fill(8), [5, 5, 5, 0, 5, 5]);
    assert.deepEqual(highBaseline.sentry?.series?.spikeBuckets, [0, 1, 2, 4, 5]);
    const tooLow = singleProject(new Array<number>(23).fill(8), [3, 3, 3, 3, 3, 12]);
    assert.deepEqual(tooLow.sentry?.series?.spikeBuckets, [5]);
  });

  it("shows the spike reason when a spiking project also has a critical alert", () => {
    const github = fixture<GithubRaw>("github.json");
    github.data?.r4?.vulnerabilityAlerts?.nodes.push({ securityVulnerability: { severity: "CRITICAL" } });
    const status = buildStatus(config, { ...files(), github }, NOW);
    assert.equal(status.projects[0]?.name, "client-portal");
    assert.equal(project(status, "client-portal").dependabot?.critical, 1);
    assert.equal(project(status, "client-portal").reason, "Error spike · 19 in the last hour, usually under 1");
  });

  it("does not move a project up for open PRs or high alerts", () => {
    const github = fixture<GithubRaw>("github.json");
    const billing = github.data?.r0;
    assert.ok(billing?.vulnerabilityAlerts);
    billing.pullRequests.totalCount = 9;
    billing.vulnerabilityAlerts = { totalCount: 3, nodes: zeros(3).map(() => ({ securityVulnerability: { severity: "HIGH" } })) };
    const status = buildStatus(config, { ...files(), github }, NOW);
    assert.equal(project(status, "billing-api").attention, false);
    assert.equal(project(status, "billing-api").dependabot?.high, 3);
    assert.equal(status.projects[4]?.name, "billing-api");
  });
});

describe("failed builds", () => {
  const status = buildStatus(config, files(), NOW);
  const withRefs = (name: string, builds: BuildRefs): Project =>
    project(
      buildStatus(
        { projects: config.projects.map((entry) => (entry.name === name ? { ...entry, builds } : entry)) },
        files(),
        NOW,
      ),
      name,
    );

  it("counts a failed run on main when a newer branch run succeeds", () => {
    assert.deepEqual(project(status, "meter-readings").builds, {
      failed: 1,
      label: "Test failed on main",
      link: "https://github.com/acme/meter-readings/actions/runs/3101",
    });
  });

  it("clears a failure on main after a newer run of the same workflow succeeds", () => {
    assert.deepEqual(project(status, "billing-api").builds, { failed: 0, label: null, link: null });
  });

  it("ignores Dependabot update jobs, cancelled runs, and runs in progress", () => {
    assert.deepEqual(project(status, "client-portal").builds, { failed: 0, label: null, link: null });
  });

  it("counts the newest tag run per workflow and uses the repo default branch name", () => {
    assert.deepEqual(project(status, "docs-site").builds, {
      failed: 1,
      label: "Release failed on v3.0.0",
      link: "https://github.com/acme/docs-site/actions/runs/7102",
    });
  });

  it("follows the ref flags of the project", () => {
    assert.equal(withRefs("billing-api", { main: true, tags: true, branches: true }).builds?.label, "Test failed on feature/export");
    assert.equal(withRefs("docs-site", { main: true, tags: false, branches: false }).builds?.failed, 0);
    assert.equal(withRefs("meter-readings", { main: false, tags: true, branches: false }).builds?.failed, 0);
  });

  it("sums failures across repos and links the newest one", () => {
    const merged = buildStatus(
      { projects: [{ name: "pair", repos: ["acme/billing-api", "acme/meter-readings"], builds: { main: true, tags: true, branches: true } }] },
      {
        ...files(),
        builds: { pair: { ...files().builds["billing-api"], ...files().builds["meter-readings"] } },
      },
      NOW,
    );
    assert.deepEqual(merged.projects[0]?.builds, {
      failed: 2,
      label: "2 failed builds",
      link: "https://github.com/acme/billing-api/actions/runs/1102",
    });
  });

  it("puts a failed build ahead of a critical alert in the reason", () => {
    const builds = files().builds;
    builds["marketing-site"] = { "acme/marketing-site": [...(builds["meter-readings"]?.["acme/meter-readings"] ?? [])] };
    const status = buildStatus(config, { ...files(), builds }, NOW);
    assert.equal(project(status, "marketing-site").reason, "Test failed on main");
  });

  it("treats a missing builds file as unknown and reports its error", () => {
    assert.equal(project(status, "ops-scripts").builds, null);
    assert.equal(status.health.builds.lastError, "gh: Not Found (HTTP 404)");
  });
});

describe("Jira", () => {
  const status = buildStatus(config, files(), NOW);

  it("counts the work items and links the JQL search", () => {
    assert.deepEqual(project(status, "billing-api").jira, {
      open: 3,
      more: false,
      link: "https://acme.atlassian.net/issues/?jql=project%20in%20(BILL)%20AND%20assignee%20%3D%20currentUser()%20AND%20statusCategory%20!%3D%20Done",
    });
  });

  it("marks a count with a next page", () => {
    assert.equal(project(status, "client-portal").jira?.more, true);
    assert.equal(project(status, "client-portal").jira?.open, 3);
  });

  it("gives a zero count no link", () => {
    assert.deepEqual(project(status, "meter-readings").jira, { open: 0, more: false, link: null });
  });

  it("gives a project without Jira config an empty count", () => {
    assert.deepEqual(project(status, "docs-site").jira, { open: 0, more: false, link: null });
  });

  it("does not move a project up for Jira work items", () => {
    assert.equal(project(status, "billing-api").attention, false);
  });

  it("treats a missing Jira file as unknown and reports its error", () => {
    assert.equal(project(status, "ops-scripts").jira, null);
    assert.equal(status.health.jira.lastError, "twg: project OPS not found");
  });

  it("keeps the previous Jira count when the file is missing", () => {
    const later = new Date(NOW.getTime() + 2 * 60 * 1000);
    const next = buildStatus(config, { ...files(), jira: { ...files().jira, "billing-api": undefined } }, later, status);
    assert.deepEqual(project(next, "billing-api").jira, project(status, "billing-api").jira);
    assert.equal(next.health.jira.stale, true);
  });
});

describe("24-hour count", () => {
  it("skips buckets that start more than 24 hours before now", () => {
    const hours = zeros(23);
    hours[0] = 100;
    hours[1] = 1;
    assert.equal(singleProject(hours, zeros(6)).sentry?.series?.last24h, 1);
  });
});
