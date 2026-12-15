# SmallTime day buttons implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Add GM-only `<<<` / `>>>` buttons beneath the existing SmallTime arrows, targeting yesterday/tomorrow at exactly 10:00:00.

**Architecture:** Patch the installed sibling SmallTime; keep Rebreya runtime unchanged. Preserve the exact original files and record a forward/reverse patch and SHA-256 manifest in Rebreya, following its established local-module-patches convention. Use one native world-time advance and existing hooks.

**Tech Stack:** SmallTime ApplicationV2/Handlebars/CSS, Node VM tests, PowerShell/Python Windows Job Object verification runner.

**Spec:** `docs/superpowers/specs/2026-12-08-smalltime-day-buttons-design.md` (approved by user, including further implementation and checks).

## Global constraints

- Existing checkout `lich_branch`; no other changes were present except this task's spec. Use this checkout as required by the user, without another worktree.
- `>>>` means tomorrow 10:00:00; `<<<` means yesterday 10:00:00, always an adjacent date.
- New buttons are GM-only. Preserve settings, trusted-player basic arrows, supplies confirmation, daily processes, calendar hooks and pinned-click fix.
- SmallTime local version `2.0.5` → `2.0.7`; version affected runtime resources. Template uses filename `smalltime-2.0.7.html` with no query/hash, matching Foundry server filesystem loading. No Rebreya runtime version bump for documentation/test/patch-only changes.
- No computer use, server restart or live-world mutations. Heavy checks run serially under a verified Windows Job Object hard cap of 25%; skip and report if unavailable.

## Review focus

- Seconds, midnight and negative world time must target the neighboring date exactly.
- A single click must produce exactly one native time update; failed updates must not simulate a successful clock change.
- Players/trusted users must retain old controls without receiving day buttons or extra blank space.
- Date tray and pinning must accommodate the new row without regressing no-move pinned clicks.
- A later upstream/local change must not be overwritten by applying this patch to mismatched originals.

### Task 1: Implement and deliver the local SmallTime patch

**Files:**
- Modify sibling: `smalltime/scripts/smalltime-app.mjs`, `smalltime/templates/smalltime.html`, `smalltime/styles/smalltime.css`, `smalltime/module.json`; add `smalltime/scripts/smalltime-app-2.0.7.mjs` and `smalltime/templates/smalltime-2.0.7.html`.
- Create: `tools/local-module-patches/2026-12-09-smalltime-day-buttons/{day-buttons.test.mjs,manifest.json,README.md,patches/smalltime.patch}` and verification scripts. Exact original snapshots live outside Git at `manifest.backupRoot`, following the existing patch convention.
- Modify: `docs/function-passport.md`, approved spec status; retain this plan.

**Interfaces:**
- Consumes `game.time.worldTime`, `game.time.advance(deltaSeconds)`, `Helpers.getWorldTimeSecondsOfDay()` and existing `updateWorldTime` handlers.
- Produces `SmallTimeApp.prototype.shiftDayToMorning(direction)` where direction is exactly `-1` or `1`, GM-only, resolving after one native time update; existing asynchronous hooks own the visual refresh. This is an implementation method, not a new public module API.
- `_prepareContext()` supplies GM row visibility; `applyDateTrayState()` adds 24px only for the visible GM row.

- [x] Save exact sibling originals; build real-class VM tests before changing product source. Assert next/previous day at 00:00, 08:00, 10:00, 23:59:59, negative/fractional world time, invalid direction, non-GM, update rejection, both click bindings, basic arrows and GM/player tray height.
- [x] Run tests serially (`node --test --test-concurrency=1 .../day-buttons.test.mjs`) and observe expected failures for missing behavior.
- [x] Add the minimum implementation, accessible buttons (`type=button`, title/aria labels), CSS row/date offset and heights. Await native time advance; the existing `updateWorldTime` hook alone owns visual refresh. Preserve ordinary arrow flow and hook ownership.
- [x] Bump sibling version/forwarder; version the template filename and stylesheet URL. Run the new tests and existing pinned-click/SmallTime integration suites.
- [x] Record originals and final hashes, generate a byte-preserving forward/reverse patch, validate in disposable copies. Update passport and patch README with behavior, tests, version/reload instructions and limitations.
- [x] Run runtime tests serially under verified CPU cap, JS syntax and JSON checks, and diff checks. Obtain a whole-change review, resolve material findings, inspect/stage only task paths, commit and push `lich_branch`.

## Execution record

User approved the spec and further implementation/checks. Implementation proceeds inline; no additional approval gate is needed for the already authorized work. Results are recorded in the patch README and final report.

## Follow-up: Foundry template loader regression

The user reported that 2.0.6 could not open SmallTime. Root cause: the template socket uses a filesystem path, and `path.extname('smalltime.html?v=2.0.6')` is not an allowed template extension. This was an implementation error; day-button behavior remains unchanged. Fix: versioned template filename without query/hash, SmallTime 2.0.7 loader/manifest, and 2 regression tests including the real installed Foundry server method. RED reproduced the exact error; focused GREEN is 49 passed. The cumulative patch/manifest and passport are updated. Fresh full checks: 6293 passed / 0 failed / 2 skipped; syntax 1503 passed; JSON 77 passed; forward/reverse 6 after / 4 before hashes matched. Independent review has no actionable findings. Git delivery follows the same process as Task 1.
