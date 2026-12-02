---
name: triage
description: >-
  Triages new or untriaged GitHub issues (both bugs and feature requests / enhancements)
  in the Stow repository by investigating the codebase, estimating severity or user impact,
  risk, effort, and lines of code, ranking issues, posting structured markdown triage
  comments via the GitHub CLI (gh), and updating the Stow Intake GitHub Project board.
---

# Issue Triage

Use this skill when the user asks to triage, estimate, rank, or comment on new or untriaged GitHub issues (bugs or feature requests) in the Stow repository (`kc9wwh/stow`).

---

## Project Board Reference (`Stow Intake`)

All issue intake flows through the **Stow Intake** GitHub Projects v2 board:

- **Project:** `Stow Intake` (`#4`, owner `kc9wwh`)
- **URL:** `https://github.com/users/kc9wwh/projects/4`
- **Project ID:** `PVT_kwHOAJI7NM4BuLkU`

*(If options or fields are ever modified in the GitHub UI, refresh these IDs with `gh project field-list 4 --owner kc9wwh --format json`.)*

| Field | Field ID | Options (`Name` → `Option ID`) |
| :--- | :--- | :--- |
| **Status** | `PVTSSF_lAHOAJI7NM4BuLkUzhsRSac` | `Inbox` → `093efc1f` · `Triaged` → `5828c168` · `Approved` → `9eebe3dd` · `In Progress` → `790141c6` · `Done` → `eab46c69` · `Parked` → `2ec7c451` |
| **Priority** | `PVTSSF_lAHOAJI7NM4BuLkUzhsRSjc` | `P0 Critical` → `919c24d2` · `P1 High` → `ffc1ca2d` · `P2 Medium` → `ef148e07` · `P3 Low` → `7f3d0d74` |
| **Effort** | `PVTSSF_lAHOAJI7NM4BuLkUzhsRSpw` | `S` → `8788e7e2` · `M` → `c3903303` · `L` → `b64b6bbe` |

---

## Step 1: Discover Untriaged Issues & Workspace State

1. **Inspect the `Stow Intake` board and open issues:**
   ```bash
   gh project item-list 4 --owner kc9wwh --limit 100 --format json
   gh issue list --state open --json number,title,body,labels,comments
   ```
   For specific issues, use:
   ```bash
   gh issue view <number> --json number,title,body,labels,comments
   ```
   *(Note: `gh` reads `~/.config/gh/config.yml` and requires network access, so retry with `BypassSandbox: true` if sandboxed execution blocks it.)*

2. **Reconcile & filter for untriaged issues:**
   - Cross-check `gh issue list --state open` against `gh project item-list 4`. If any open issue is not yet on the board, add it and set `Status` to `Inbox`:
     ```bash
     gh project item-add 4 --owner kc9wwh --url https://github.com/kc9wwh/stow/issues/<N> --format json
     ```
   - Target issues currently in **`Inbox`** (or newly added), skipping any issue whose comments already include `<!-- stow-triage -->` or `**Effort / LOC:**` unless the user explicitly asks to re-triage.
   - **Never overwrite or move** items already in **`Approved`**, **`In Progress`**, **`Done`**, or **`Parked`** unless the user explicitly instructs you to.
   - Classify each issue as a **Bug** (`bug` label or defect report) or **Feature Request / Enhancement** (`enhancement` label or feature proposal).

3. **Check workspace state:**
   - Run `git status` and `git diff --stat`.
   - If uncommitted WIP changes already partially address an issue, explicitly separate **incremental remaining effort/LOC on top of WIP** from **total effort/LOC from clean `HEAD`**.

---

## Step 2: Investigate the Codebase (Read-Only)

Trace the exact files involved before estimating. Do not modify application files during triage.

- **Core locations to check:**
  - Database & migrations: `src/db/schema.ts`, `src/db/migrate.ts`, `src/db/seed.ts`
  - Backup / restore compatibility: `src/lib/backup/schema.ts`, `src/lib/backup/service.ts`
  - API routes: `src/app/api/**`
  - Domain logic (pricing, units, matching, shopping sync, AI, scraping, stores): `src/lib/**`
  - UI pages & modals: `src/app/**`, `src/components/**`
  - Tests: `tests/**`, `e2e/**`
  - Architecture & planned milestones: `ROADMAP.md`, `stores/`

- **For Bugs:**
  - Identify every root cause (watch for compounding issues across DB, API, sync/pricing logic, and client state/polling).
  - Verify whether existing unit or E2E tests cover the broken path.

- **For Feature Requests / Enhancements:**
  - Check `ROADMAP.md` and `src/db/schema.ts` for existing scaffolding or architectural readiness.
  - Identify dependencies on other open issues or schema/backup changes.
  - Surface any UX or product ambiguities that need a design decision before implementation.

---

## Step 3: Score, Estimate, and Rank

Use consistent scales across all issues:

- **Severity (Bugs) / User Impact (Feature Requests):**
  - `Critical` — active data/state loss, security issue, or core workflow blocker
  - `High` — breaks a primary feature or corrupts calculations/prices; painful workaround
  - `High–Medium` — significant accuracy or workflow degradation without hard data loss
  - `Medium` — hurts usability or completeness on a subset of inputs/flows
  - `Low–Medium` / `Low` — minor UX friction, polish, or nice-to-have convenience

- **Fix / Implementation Risk:**
  - `Very Low` — isolated UI/copy change; no DB, API, or pricing side effects
  - `Low–Medium` — additive schema/API/UI changes with minimal regression surface
  - `Medium` — touches core matching, pricing, AI parsing, or receipt normalization
  - `Medium–High` / `High` — touches DB lifecycle, sync state machines, auth, or concurrency/offline races

- **Effort & LOC Buckets:**
  - `Small`: ~1–3 hrs · ~50–200 LOC
  - `Small–Medium`: ~2–4 hrs · ~120–250 LOC
  - `Medium`: ~3–8 hrs · ~150–350 LOC
  - `Medium–Large`: ~6–12 hrs · ~350–600 LOC
  - `Large`: ~12+ hrs · ~600+ LOC
  - Always estimate realistic LOC ranges and approximate file counts (`across ~X–Y files`), noting whether DB/migration/backup updates or tests are included.

- **Rank Issues:**
  - Present a **Summary Ranking Table** sorted highest to lowest by combined severity/impact and risk, followed by per-issue technical breakdowns and a **Recommended Implementation Order** (e.g., quick low-risk wins vs. high-severity blockers and natural vertical slices).

---

## Step 4: Post Markdown Triage Comments & Update Board

- **Permission check:** If the user only asked to review, assess, or triage issues, present the ranked summary and analysis in chat first and ask before posting comments or moving cards on GitHub. If the user explicitly asked to triage and update the issues/board (or run `/triage`), proceed directly.
- **Formatting rules for GitHub comments:**
  - Start every comment with `<!-- stow-triage -->` so future triage runs detect it automatically.
  - Reference files using repo-relative paths in backticks with line ranges where helpful (e.g., `` `src/app/shop/page.tsx` (lines 79–159) ``). **Never** use local `file:///` paths in GitHub comments.
  - Write dollar amounts plainly (e.g., `$0.00`, `$3.29/lb`) without LaTeX escaping.
  - Write each comment body to a scratch file (e.g., `<Artifact Directory Path>/scratch/issue-<N>.md`) and post using `--body-file` to avoid shell-quoting issues with backticks and `$`:
    ```bash
    gh issue comment <N> --repo kc9wwh/stow --body-file /path/to/scratch/issue-<N>.md
    ```

- **Update the `Stow Intake` Project board:**
  Map each triaged issue's scores deterministically to board fields:
  - **Severity / User Impact → `Priority`:**
    - `Critical` → `P0 Critical` (`919c24d2`)
    - `High` / `High–Medium` → `P1 High` (`ffc1ca2d`)
    - `Medium` → `P2 Medium` (`ef148e07`)
    - `Low–Medium` / `Low` → `P3 Low` (`7f3d0d74`)
  - **Effort → `Effort`:**
    - `Small` / `Small–Medium` → `S` (`8788e7e2`)
    - `Medium` → `M` (`c3903303`)
    - `Medium–Large` / `Large` → `L` (`b64b6bbe`)
  - **`Status` → `Triaged` (`5828c168`)** *(leave `Approved`, `In Progress`, `Done`, and `Parked` untouched)*

  Apply updates with `gh project item-edit` (using each item's `PVTI_...` ID):
  ```bash
  gh project item-edit --project-id PVT_kwHOAJI7NM4BuLkU --id <PVTI_...> --field-id PVTSSF_lAHOAJI7NM4BuLkUzhsRSjc --single-select-option-id <PRIORITY_OPTION_ID>
  gh project item-edit --project-id PVT_kwHOAJI7NM4BuLkU --id <PVTI_...> --field-id PVTSSF_lAHOAJI7NM4BuLkUzhsRSpw --single-select-option-id <EFFORT_OPTION_ID>
  gh project item-edit --project-id PVT_kwHOAJI7NM4BuLkU --id <PVTI_...> --field-id PVTSSF_lAHOAJI7NM4BuLkUzhsRSac --single-select-option-id 5828c168
  ```

### Bug Triage Comment Template

```markdown
<!-- stow-triage -->
- **Severity:** <Critical | High | High–Medium | Medium | Low–Medium> (<brief impact>)
- **Fix Risk:** <Very Low | Low–Medium | Medium | Medium–High | High> (<brief blast radius>)
- **Effort / LOC:** <Effort bucket> (<hours>) · **~<min>–<max> LOC** across ~<N> files
- **Why this happens:**
  - <Root cause 1 with `repo/relative/path.ts` (lines X–Y)>
  - <Root cause 2 / edge case>
- **What changes & why (~<min>–<max> LOC):**
  - <Concrete code/schema/UI/test change 1>
  - <Concrete code/schema/UI/test change 2>
```

### Feature Request / Enhancement Triage Comment Template

```markdown
<!-- stow-triage -->
- **User Impact:** <High | Medium | Low–Medium | Low> (<who benefits and how often>)
- **Implementation Risk:** <Very Low | Low–Medium | Medium | Medium–High | High> (<brief blast radius>)
- **Effort / LOC:** <Effort bucket> (<hours>) · **~<min>–<max> LOC** across ~<N> files
- **Current state & readiness:**
  - <Relevant existing code/schema/roadmap notes with `repo/relative/path.ts`>
  - <Any missing endpoints, schema columns, or dependencies>
- **Proposed changes & why (~<min>–<max> LOC):**
  - <Concrete schema/API/domain/UI/test change 1>
  - <Concrete schema/API/domain/UI/test change 2>
- **Open questions / dependencies:**
  - <Design choice or related issue `#N` to resolve before building, or `None`>
```

---

## Step 5: Verify

- Confirm each `gh issue comment` command exits with status `0` and prints a `https://github.com/kc9wwh/stow/issues/<N>#issuecomment-...` URL.
- Re-run `gh project item-list 4 --owner kc9wwh --limit 100 --format json` to confirm every triaged item shows `Status: "Triaged"` along with its updated `Priority` and `Effort`.
- Report all posted comment URLs and updated board items back to the user.
