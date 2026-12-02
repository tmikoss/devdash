export interface Config {
  review?: { query: string };
  projects: ProjectConfig[];
}

export interface ProjectConfig {
  name: string;
  displayName?: string;
  repos?: string[];
  sentry?: string[];
  builds?: BuildRefs;
  jira?: string;
}

export interface BuildRefs {
  main: boolean;
  tags: boolean;
  branches: boolean;
}

export type ReviewRaw = { url: string }[];

export type Severity = "CRITICAL" | "HIGH" | "MODERATE" | "LOW";

export interface RepoBlock {
  nameWithOwner: string;
  defaultBranchRef: { name: string } | null;
  refs: { nodes: { name: string }[] };
  pullRequests: { totalCount: number };
  vulnerabilityAlerts: {
    totalCount: number;
    nodes: { securityVulnerability: { severity: Severity } }[];
  } | null;
}

export interface GraphqlError {
  type?: string;
  path?: (string | number)[];
  message: string;
}

export interface GithubRaw {
  data: Record<string, RepoBlock | null> | null;
  errors?: GraphqlError[];
}

export interface WorkflowRunRaw {
  name: string;
  workflow_id: number;
  head_branch: string | null;
  event: string;
  status: string;
  conclusion: string | null;
  html_url: string;
  created_at: string;
}

export type BuildsRaw = Record<string, WorkflowRunRaw[]>;

export interface JiraRaw {
  site: string;
  jql: string;
  keys: string[];
  hasNextPage: boolean;
}

export interface SentryBucket {
  timestamp: number;
  value: number;
  incomplete: boolean;
}

export interface SentryTimeseriesRaw {
  timeSeries: { values: SentryBucket[] }[];
}

export interface SentryProjectRaw {
  id: string;
  slug: string;
}

export interface MetaSource {
  lastSuccess: string | null;
  lastError: { at: string; message: string } | null;
}

export interface MetaRaw {
  sources: Record<string, MetaSource>;
}

export interface RawFiles {
  meta?: MetaRaw;
  review?: ReviewRaw;
  github?: GithubRaw;
  builds: Record<string, BuildsRaw | undefined>;
  jira: Record<string, JiraRaw | undefined>;
  sentry: Record<string, SentryTimeseriesRaw | undefined>;
  sentryProjects: Record<string, SentryProjectRaw | undefined>;
}

export interface SourceHealth {
  lastSuccess: string | null;
  stale: boolean;
  lastError: string | null;
}

export interface Card {
  id: "review";
  label: string;
  value: number | null;
  link: string | null;
  stale: boolean;
}

export interface Count {
  open: number;
  link: string | null;
}

export interface Alerts {
  open: number;
  high: number;
  critical: number;
  link: string | null;
}

export interface Builds {
  failed: number;
  label: string | null;
  link: string | null;
}

export interface Jira {
  open: number;
  more: boolean;
  link: string | null;
}

export interface SentrySeries {
  spike: boolean;
  hours: number[];
  tail: number[];
  spikeBuckets: number[];
  last24h: number;
}

export interface Sentry {
  series: SentrySeries | null;
  link: string | null;
  stale: boolean;
  lastSuccess: string | null;
}

export interface Project {
  name: string;
  displayName: string;
  attention: boolean;
  reason: string | null;
  prs: Count | null;
  dependabot: Alerts | null;
  builds: Builds | null;
  jira: Jira | null;
  sentry?: Sentry;
}

export interface Status {
  generatedAt: string;
  updatedAt: string | null;
  staleAt: string | null;
  cards: Card[];
  projects: Project[];
  health: {
    github: SourceHealth;
    dependabot: SourceHealth;
    builds: SourceHealth;
    jira: SourceHealth;
    sentry: SourceHealth;
  };
}
