---
name: github-issue
description: >-
  End-to-end workflow for handling and implementing GitHub issues (both bugs and
  feature requests / enhancements) in the Stow repository (`kc9wwh/stow`) — inspecting
  the issue and triage analysis, branching from `main`, moving the card to `In Progress`
  on the `Stow Intake` project board, implementing with Stow's DB/migration/backup/offline
  checklists, verifying against CI checks, and opening a structured PR targeting `main`
  that funnels into the upcoming release.
---

# GitHub Issue Implementation & PR Workflow

Use this skill when the user asks to work on, fix, implement, or open a PR for a GitHub issue (bug or feature request / enhancement) in the Stow repository (`kc9wwh/stow`).

---

## Project Board & Release Flow Reference

All issue work flows through the **Stow Intake** GitHub Projects v2 board and merges into `main`:

- **Project:** `Stow Intake` (`#4`, owner `kc9wwh`)
- **URL:** `https://github.com/users/kc9wwh/projects/4`
- **Project ID:** `PVT_kwHOAJI7NM4BuLkU`

*(If fields or options ever change in GitHub, refresh IDs with `gh project field-list 4 --owner kc9wwh --format json`.)*

| Field | Field ID | Options (`Name` → `Option ID`) |
| :--- | :--- | :--- |
| **Status** | `PVTSSF_lAHOAJI7NM4BuLkUzhsRSac` | `Inbox` → `093efc1f` · `Triaged` → `5828c168` · `Approved` → `9eebe3dd` · `In Progress` → `790141c6` · `Done` → `eab46c69` · `Parked` → `2ec7c451` |

### Release Funnel Rule

- **All issue PRs target `main`.** Merging into `main` triggers `.github/workflows/ci.yml` and `.github/workflows/docker.yml`.
- **Do not** bump `package.json` versions, update release changelogs, or create git tags (e.g., `v1.1`) inside individual issue PRs. Merged PRs accumulate on `main` to funnel into the next release once bugs and planned features are complete.

---

## Step 1: Inspect Issue, Triage Notes & Workspace

1. **Fetch the issue and comments:**
   ```bash
   gh issue view <N> --repo kc9wwh/stow --json number,title,body,labels,comments,state
   ```
   *(Note: `gh` reads `~/.config/gh/config.yml` and requires network access; retry with `BypassSandbox: true` if sandboxed execution blocks it.)*

2. **Review triage context & classify:**
   - Read any `<!-- stow-triage -->` comment for root causes, affected files, blast radius, and open questions.
   - Classify the issue as a **Bug** (`fix/issue-<N>-<short-slug>`) or **Feature / Enhancement** (`feat/issue-<N>-<short-slug>`).
   - For feature requests with unresolved product, schema, or UX ambiguities (especially those flagged under `Open questions / dependencies`), clarify with the user before implementing.

3. **Check workspace state:**
   - Run `git status --short` and confirm you are starting from a clean, up-to-date `main` (`git checkout main` and `git pull --ff-only origin main` if needed).
   - **Never** mix unrelated uncommitted changes into an issue branch.

---

## Step 2: Branch & Move Card to `In Progress`

1. **Create a feature/fix branch from `main`:**
   ```bash
   git checkout -b <fix|feat>/issue-<N>-<short-slug>
   ```
   *(If branch creation inside `.git/refs/heads/...` is blocked by the terminal sandbox, retry with `BypassSandbox: true`.)*

2. **Move the card to `In Progress` on `Stow Intake`:**
   - Look up the issue's `PVTI_...` item ID:
     ```bash
     gh project item-list 4 --owner kc9wwh --limit 100 --format json
     ```
   - If the issue is not yet on the board, add it first:
     ```bash
     gh project item-add 4 --owner kc9wwh --url https://github.com/kc9wwh/stow/issues/<N> --format json
     ```
   - Set `Status` to **`In Progress`** (`790141c6`):
     ```bash
     gh project item-edit --project-id PVT_kwHOAJI7NM4BuLkU --id <PVTI_...> --field-id PVTSSF_lAHOAJI7NM4BuLkUzhsRSac --single-select-option-id 790141c6
     ```

---

## Step 3: Investigate & Implement (Stow Checklist)

Trace every layer touched by the issue and apply Stow's invariants:

- **Database Schema & Migrations (`src/db/schema.ts`, `src/db/migrate.ts`):**
  - Update Drizzle table definitions in `src/db/schema.ts`.
  - Update `CREATE TABLE IF NOT EXISTS` statements in `src/db/migrate.ts` **and** add idempotent `PRAGMA table_info(...)` / `ALTER TABLE` guards in `runMigrations(sqlite)` so existing SQLite databases upgrade cleanly without data loss.
- **Backup & Restore Compatibility (`src/lib/backup/schema.ts`, `src/lib/backup/service.ts`):**
  - Add any new columns to the corresponding Zod schema in `src/lib/backup/schema.ts` with backwards-compatible `.default(...)` values so older backups import cleanly.
  - If adding a new table, wire export and FK-safe delete/insert ordering in `src/lib/backup/service.ts`.
- **All Read / Write / Recompute Callers:**
  - Search across `src/app/api/`, `src/lib/`, `src/app/`, and `src/components/` for every caller touching the modified table or helper (e.g., total recalculations, catalog backfills, duplicate checks, sync diffs, seed/start-fresh cleanup).
- **Client State & Offline Resilience:**
  - Guard background polling (`setInterval`) against in-flight mutations and discard stale responses using a mutation epoch counter.
  - Avoid unstable `useCallback`/`useEffect` dependencies (like state setters' own values) that cause extra mount/poll loops.
  - Reconcile optimistic or offline `localStorage` mutations cleanly across polls and reconnects.
- **Tests (`tests/`, `e2e/`):**
  - Add pure unit tests and in-memory SQLite integration tests (`new Database(":memory:")` + `runMigrations(sqlite)` + `seedDatabaseIfEmpty(db)`) in `tests/`.
  - When adding columns to existing tables, test `runMigrations` upgrading a legacy table missing the new columns.
  - When changing backup-tracked tables, test export/import round-trips and legacy backup compatibility in `tests/backup.test.ts`.
  - Add or update Playwright E2E coverage in `e2e/stow.spec.ts` when changing core multi-step UI workflows.

---

## Step 4: Local Verification (Mirrors `.github/workflows/ci.yml`)

1. **Node 22 native module note (`better-sqlite3`):**
   - `node_modules/better-sqlite3` is compiled for Node 22 (`NODE_MODULE_VERSION 127`). If the default `node` on `PATH` is another major version, prefix test/build commands with Node 22 (e.g. `PATH="/Users/josh/.nvm/versions/node/v22.14.0/bin:$PATH"`) rather than running `npm rebuild` or modifying `node_modules`.

2. **Run all local checks after your final edit:**
   ```bash
   npm run typecheck
   PATH="/Users/josh/.nvm/versions/node/v22.14.0/bin:$PATH" npm test
   PATH="/Users/josh/.nvm/versions/node/v22.14.0/bin:$PATH" npm run build
   ```
   - For major UI or multi-page flow changes, also run `PATH="/Users/josh/.nvm/versions/node/v22.14.0/bin:$PATH" npm run test:e2e` when Playwright Chromium is installed.
   - All checks must exit `0` with no skipped or failing tests before opening the PR.

---

## Step 5: Commit, Push & Open Structured PR

1. **Review diff scope:**
   - Run `git diff --stat` and `git status --short` to ensure only files scoped to the issue are modified and no temporary/scratch files are in the workspace.

2. **Commit with Conventional Commits:**
   ```bash
   git add <scoped-paths>
   git commit -m "<fix|feat>: <concise summary> (#<N>)"
   ```

3. **Push branch to `origin`:**
   ```bash
   git push -u origin <branch-name>
   ```
   *(Retry with `BypassSandbox: true` if sandbox blocks network or git credentials.)*

4. **Write PR body to a scratch file and open the PR targeting `main`:**
   - Save the PR body to `<Artifact Directory Path>/scratch/pr-<N>.md` to avoid shell-quoting issues with backticks and `$`.
   - Formatting rules:
     - Start with `Fixes #<N>` (bugs) or `Closes #<N>` (features) so GitHub auto-links and closes the issue on merge.
     - Use repo-relative paths in backticks (e.g., `` `src/app/shop/page.tsx` ``). **Never** use local `file:///` links in GitHub PR descriptions.
     - Write dollar amounts plainly (e.g., `$3.49`).
     - Only cite commands, file paths, symbol names, and test counts directly observed after the final edit.
   - Create the PR:
     ```bash
     gh pr create --repo kc9wwh/stow --base main --head <branch-name> --title "<fix|feat>: <concise summary> (#<N>)" --body-file <Artifact Directory Path>/scratch/pr-<N>.md
     ```

### PR Description Template

```markdown
<Fixes | Closes> #<N>

<1–2 sentence overview of the root cause fixed or capability added.>

### Summary of Changes

1. **<Logical Area 1>**
   - <Change with `repo/relative/path.ts`>
2. **<Logical Area 2>**
   - <Change with `repo/relative/path.ts`>
3. **Tests**
   - <Added/updated unit, integration, backup, or E2E coverage>

### Verification

- `npm test` — passed (`<X>` test files, `<Y>` tests passed)
- `npm run typecheck` (`tsc --noEmit`) — passed with 0 errors
- `npm run build` (`next build`) — passed
```

---

## Step 6: Verify & Handoff

1. Confirm `gh pr view --repo kc9wwh/stow` (or `gh pr create` output) shows the PR open against `main` with the expected title and `Fixes`/`Closes #<N>`.
2. Confirm `gh project item-list 4 --owner kc9wwh --limit 100 --format json` shows the issue with `status: "In Progress"`.
3. Optionally switch back to clean `main` (`git checkout main`) so the workspace is ready for the next issue.
4. Report the PR URL, branch name, board status, and verification results to the user (noting that merging the PR into `main` funnels into the upcoming release).
