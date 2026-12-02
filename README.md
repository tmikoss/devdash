# devdash

devdash is a Chrome new tab page. It shows which projects need attention and how many pull requests wait for your review.

A shell script runs every 2 minutes from launchd. It gets raw data with the `gh` and `sentry` CLIs and writes JSON files into the extension folder. The extension reads these files, applies the rules, and draws the page from a local cache. No process stays running.

## Requirements

- macOS with Google Chrome
- Node 26 (see `.nvmrc`) to build
- `gh`, signed in with `gh auth login`
- `sentry` from cli.sentry.dev, signed in with `sentry auth login`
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

4. Register the launchd agent and the native messaging host:

   ```sh
   npm run setup
   ```

   The agent runs `~/devdash/fetch.sh` every 120 seconds and at login. The script writes its log to `~/Library/Logs/devdash.log`. The options page uses the native messaging host to save the configuration.

## Configuration

To change the configuration, right-click the devdash toolbar icon and select "Options". The options page writes `~/devdash/projects.json`. The next script run uses the new values.

- To change the order of the projects, drag a project by its handle. The order of the projects is the order of the quiet rows.
- To add a GitHub repository or a Sentry project, type in its field and select a suggestion, or type the full value and press Enter.
- The suggestions come from two lists that the script writes to `~/devdash/data/` one time per day. `catalog-github.json` holds the repositories of your user and of your organizations, without archived repositories. `catalog-sentry.json` holds the projects of all Sentry organizations that you can access.

You can also edit `~/devdash/projects.json` in a text editor:

```json
{
  "review": {
    "query": "is:open is:pr review-requested:example-user archived:false -label:dependencies"
  },
  "projects": [
    { "name": "client-portal", "repos": ["example-org/client-portal-web"], "sentry": ["example-org/client-portal-web"] },
    { "name": "booking-app", "repos": ["example-org/booking-app"], "sentry": ["example-partner/booking-app"] },
    { "name": "docs-site", "repos": ["example-org/docs-site"] }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `review.query` | Optional. The GitHub search for the "Review" count and link. Without it, devdash counts open pull requests that request your review. |
| `projects[].name` | The name on the page. It is also part of the data file names, so use letters, digits, and dashes. |
| `projects[].repos` | Optional. GitHub repositories as `owner/name`. devdash adds the counts of all repositories. |
| `projects[].sentry` | Optional. Sentry projects as `organization/slug`. All Sentry projects of one devdash project must be in the same organization. devdash adds the error counts of all projects. |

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
