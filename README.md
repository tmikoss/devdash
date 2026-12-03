# devdash

devdash is a Chrome new tab page. It shows which projects need attention and how many pull requests wait for your review.

A shell script runs every 2 minutes from launchd. It does not get data while the screen is locked, and it runs again when you unlock the screen. It gets raw data with the `gh` and `sentry` CLIs and writes JSON files into the extension folder. The data includes open pull requests, Dependabot alerts, failed GitHub Actions builds, and Sentry errors. The extension reads these files, applies the rules, and draws the page from a local cache. No process stays running.

## Requirements

- macOS with Google Chrome
- Node 26 (see `.nvmrc`) to build
- `gh`, signed in with `gh auth login`
- `sentry` from cli.sentry.dev, signed in with `sentry auth login`
- `twg`, the Atlassian Teamwork Graph CLI, signed in with `twg login`. Only the Jira column needs it.
- `jq`

## Install

1. Install the build tools:

   ```sh
   npm ci
   ```

2. Build the extension and copy it to `~/devdash/`:

   ```sh
   npm run deploy
   ```

   The first deploy creates `~/devdash/projects.json`. It copies `projects.json` from the repository root if that file exists. Otherwise it copies `projects.example.json`.

3. Load the extension in Chrome:
   1. Open `chrome://extensions`.
   2. Turn on "Developer mode".
   3. Click "Load unpacked" and select `~/devdash`.

4. Register the launchd agent, the native messaging host, and the log rotation. Run this command in a terminal app, because `sudo` asks for your password:

   ```sh
   npm run setup
   ```

   The agent runs `~/devdash/fetch.sh` every 120 seconds and at login. The script stops at once while the screen is locked. When you unlock the screen, the extension uses the native messaging host to start the script. This needs Chrome to be open. A wake from sleep without a screen lock does not start the script. The next 120-second run gets the data. The script writes its log to `~/Library/Logs/devdash.log`. The options page uses the native messaging host to save the configuration.

   The setup writes the log rotation config to `/etc/newsyslog.d/devdash.conf`. macOS rotates the log when it reaches 1024 KB and keeps 5 compressed old files. To change these values, set `DEVDASH_LOG_SIZE_KB` and `DEVDASH_LOG_COUNT` before you run `npm run setup`.

## Configuration

To change the configuration, right-click the devdash toolbar icon and select "Options". The options page writes `~/devdash/projects.json`. The next script run uses the new values.

- To change the order of the projects, drag a project by its handle. The order of the projects is the order of the quiet rows.
- To add a GitHub repository or a Sentry project, type in its field and select a suggestion, or type the full value and press Enter.
- To select the builds that devdash checks, use the "Builds" checkboxes of the project. "Default branch" and "Tags" are on by default. "Other branches" is off by default.
- The suggestions come from two lists that the script writes to `~/devdash/data/` one time per day. `catalog-github.json` holds the repositories of your user and of your organizations, without archived repositories. `catalog-sentry.json` holds the projects of all Sentry organizations that you can access.

You can also edit `~/devdash/projects.json` in a text editor:

```json
{
  "review": {
    "query": "is:open is:pr review-requested:example-user archived:false -label:dependencies"
  },
  "projects": [
    { "name": "client-portal", "repos": ["example-org/client-portal-web"], "sentry": ["example-org/client-portal-web"] },
    {
      "name": "booking-app",
      "repos": ["example-org/booking-app"],
      "sentry": ["example-partner/booking-app"],
      "builds": { "main": true, "tags": false, "branches": true }
    },
    { "name": "docs-site", "repos": ["example-org/docs-site"] }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `review.query` | Optional. The GitHub search for the "Review" count and link. Without it, devdash counts open pull requests that request your review. |
| `projects[].name` | The name on the page. It is also part of the data file names, so use letters, digits, and dashes. |
| `projects[].repos` | Optional. GitHub repositories as `owner/name`. devdash adds the counts of all repositories. |
| `projects[].builds` | Optional. The GitHub Actions runs that devdash checks for failures. `main` is the default branch of each repository, `tags` is runs from tag pushes, and `branches` is all other branches. Without it, devdash uses `{ "main": true, "tags": true, "branches": false }`. |
| `projects[].sentry` | Optional. Sentry projects as `organization/slug`. All Sentry projects of one devdash project must be in the same organization. devdash adds the error counts of all projects. |

## Failed builds

The "Failed builds" column counts the GitHub Actions workflows whose latest finished run failed. A failure stays on the page until a newer run of the same workflow succeeds, for example a re-run.

- devdash groups the runs of the default branch by workflow. It groups the runs of tags by workflow, so the newest tag run of a workflow counts. It groups the runs of other branches by workflow and branch.
- devdash counts the conclusions `failure`, `timed_out`, and `startup_failure`. It skips cancelled runs, runs that are not finished, and the jobs that GitHub starts itself (event `dynamic`), for example Dependabot updates and code scanning.
- The script reads the latest 100 runs of each repository and the latest 100 tags. A run on an older tag counts as a run on another branch.
- A project with a failed build moves to "Needs attention". The count links to the newest failed run.

The script writes the runs to `~/devdash/data/builds-<project>.json`.

## Update

1. Pull the changes and run `npm run deploy`. The deploy replaces all files in `~/devdash/` except `projects.json` and `data/`.
2. If the change touches `manifest.json` or `background.js`, click the reload icon of devdash on `chrome://extensions`. Chrome keeps the loaded background worker until you reload the extension. The new tab page uses new files without a reload.

## Troubleshooting

- To see script errors, read `~/Library/Logs/devdash.log`.
- To run the script one time by hand, run `~/devdash/fetch.sh`.
- To check the agent, run `launchctl print gui/$(id -u)/dev.devdash.fetch`.
- If the options page shows "Cannot save", read the log. If the log has no new lines, run `npm run setup` again.
- To get a new repository or Sentry project into the suggestions before the next daily update, delete `~/devdash/data/catalog-github.json` or `~/devdash/data/catalog-sentry.json`, then run `~/devdash/fetch.sh`.
- If the top-right label is red, the script did not get new data in the last 6 minutes. Read the log.

## Development

| Command | Purpose |
| --- | --- |
| `npm test` | Runs the unit tests of the rules function. |
| `npm run typecheck` | Checks the TypeScript types. |
| `npm run build` | Writes the extension to `dist/`. It deletes `dist/` first. |
| `npm run fixtures` | Writes sample data and a sample `projects.json` into `dist/`. Run it again to see an open tab update. |

To use `dist/` with your own config, run `npm run build`, then `dist/fetch.sh`.
