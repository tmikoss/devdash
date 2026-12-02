import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BuildsRaw, JiraRaw, MetaRaw } from "../src/types.ts";
import { designSentry, designSentryProjects } from "../test/fixtures/timeseries.ts";

const target = process.argv[2] ?? "dist";
const fixtures = new URL("../test/fixtures/", import.meta.url);
const data = join(target, "data");
const now = new Date();
const minutesAgo = (minutes: number): string => new Date(now.getTime() - minutes * 60 * 1000).toISOString();
const write = (name: string, value: unknown): void => writeFileSync(join(data, name), JSON.stringify(value, null, 2));

mkdirSync(data, { recursive: true });
copyFileSync(new URL("config.json", fixtures), join(target, "projects.json"));
copyFileSync(new URL("review.json", fixtures), join(data, "review.json"));
copyFileSync(new URL("github.json", fixtures), join(data, "github.json"));
copyFileSync(new URL("catalog-github.json", fixtures), join(data, "catalog-github.json"));
copyFileSync(new URL("catalog-sentry.json", fixtures), join(data, "catalog-sentry.json"));

const sentry = designSentry(now);
const meta: MetaRaw = {
  sources: {
    review: { lastSuccess: minutesAgo(0), lastError: null },
    github: { lastSuccess: minutesAgo(0), lastError: null },
  },
};
for (const [name, body] of Object.entries(sentry)) {
  write(`sentry-${name}.json`, body);
  meta.sources[`sentry-${name}`] =
    name === "ops-scripts"
      ? { lastSuccess: minutesAgo(14), lastError: { at: minutesAgo(0), message: "sentry api: 401 Unauthorized" } }
      : { lastSuccess: minutesAgo(0), lastError: null };
}
const builds: Record<string, BuildsRaw> = JSON.parse(readFileSync(new URL("builds.json", fixtures), "utf8"));
for (const [name, body] of Object.entries(builds)) {
  write(`builds-${name}.json`, body);
  meta.sources[`builds-${name}`] = { lastSuccess: minutesAgo(0), lastError: null };
}
const jira: Record<string, JiraRaw> = JSON.parse(readFileSync(new URL("jira.json", fixtures), "utf8"));
for (const [name, body] of Object.entries(jira)) {
  write(`jira-${name}.json`, body);
  meta.sources[`jira-${name}`] = { lastSuccess: minutesAgo(0), lastError: null };
}
for (const [key, body] of Object.entries(designSentryProjects)) {
  write(`sentry-project-${key.replace("/", "-")}.json`, body);
}
write("meta.json", meta);

console.log(`Fixture data written to ${target} at ${now.toISOString()}`);
