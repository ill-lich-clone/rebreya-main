# Configurable Crafting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add configurable crafting and a player order queue to the inventory tab, with 15 tool families available at ranks 0–9.

**Architecture:** A validated profile catalog ships with the module and merges with revisioned GM rules through the world-setting repository. CraftingService owns authoritative quotes, debits, calendar progress and delivery. Existing Foundry compendium synchronization publishes ranked tools and InventoryApp is the UI entry point.

**Tech Stack:** ESM, Foundry v14.369, dnd5e, ApplicationV2, Handlebars, Node.js test runner and Foundry QA.

**Spec:** [Configurable crafting and tool ranks](../specs/2026-12-01-configurable-crafting-design.md)

## Global Constraints

- Local work and delivery use `lich_branch`. Recheck fetch, branch and clean status before runtime edits. The reviewed specification and this plan are in-scope pending files.
- Preserve prior downtime and alchemy routes, old gear identities, saved projects, authored values and stock precision. Use the active-GM gateway for player mutations and the group/world repositories for storage.
- The home magic base multiplier is ×5. Tools use 100 gp/hour. Ordinary minimum is 30 minutes per order. Preserve the 8–16 hour overtime table and apply user-authored modifiers in the documented order.
- Verify actual behavior through stable fixtures and focused tests before adding product code. Bump manifest and forwarder together, update passport and README, run full repo verification, then commit and push.
- Use Foundry QA in memory. Live UI requires the user's explicit permission for computer use.

## Review Focus

- A retry of a partially applied calendar stage must not grant an item, advance a project, spend stock or publish chat twice. Pin in Task 4.
- A stale recipe edit or invalid resource request cannot overwrite a newer revision or debit stock. Pin in Tasks 2 and 3.
- The tool that makes a tool is a different relationship from the tool's own family. Pin legacy flag order and rank 0 identity in Task 1.
- A blocked downtime slot, a processed slot and a retry of the same cross-date transition must preserve the crafter's actual daily hour budget. Pin in Task 4.
- A shipped profile update preserves master overrides, archived records, and persisted snapshots used by existing orders. Pin in Tasks 2 and 3.

---

## Task 1. Ranked tool catalog and tool selection

**Files:** `data/craft-tool-ranks.json`, `scripts/data/importer.js`, `scripts/data/normalizer.js`, `scripts/data/rebreya-tool-proficiencies.js`, `scripts/data/item-classification.js`, `scripts/data/gear-compendium.js`, `scripts/data/inventory-service.js`, `tests/gear-catalog-sync.test.mjs`, `tests/gear-compendium.test.mjs`, `tests/crafting-service.test.mjs`.

**Produces:** `expandRankedTools(gear, rankRows) -> Gear[]`; `InventoryService.listCraftToolChoices(actorId, toolId) -> Promise<ToolAccess[]>` with item ID, UUID, family, rank and source. Keep `resolveMemberToolAccess(actorId, toolId)` forwarding the best candidate plus existing manual fallback.

- [ ] Write coverage for 15 stable IDs per rank, 135 added entries, exact author prices from the spec and unchanged rank 0 identity. Test one old alchemy item with `linkedTool: "Кузнеца"` and native alchemy ID, one new rank 9 item, a broken item, a foreign item and a manual fallback. Assert ranks share the family proficiency.
- [ ] Run `node --test tests/gear-catalog-sync.test.mjs tests/gear-compendium.test.mjs tests/crafting-service.test.mjs`. Expect failure on missing ranked variants/choices.
- [ ] Expand vetted rank-0 rows at catalog normalization, before pack synchronization. Publish explicit family metadata and native tool baseItem for every rank. Preserve authored gear rows and any explicit authored higher-rank row. Resolve family through explicit, catalog and native identity before legacy fallback. Read a member's applicable tools in one pass.
- [ ] Run the focused suite and verify the generated pack IDs are stable across repeated sync. Run `node --experimental-vm-modules tools/generate-compendium-revisions.mjs` and verify its `--check` mode so a world on 1.6.28 receives the new rows on normal sync.

## Task 2. Data-driven profiles and bonus calculation

**Files:** `data/craft-profiles.json`, `scripts/data/craft-profiles.js`, `scripts/data/crafting-rules.js`, `scripts/settings.js`, `scripts/application/crafting-commands.js`, `scripts/main.js`, `tests/craft-profiles.test.mjs`, `tests/group-command-dispatch.test.mjs`.

**Produces:** `mergeCraftProfiles(seeds, worldRules) -> Profile[]`; `normalizeCraftProfile(draft) -> Profile`; `matchCraftProfiles(profiles, entry) -> Profile[]`; `evaluateCraftRate(profile, facts, hours) -> { dailyGold, hourlyGold, breakdown }`; `mutateCraftRules(action, intent)` with save, archive and workshop access actions through the existing gateway.

- [ ] Write profile tests for a new and renamed type matching an exact item/category, two alternatives, custom bonus composition, invalid op/non-finite value, stale revision, GM-only edits, archived seed, and persisted user override surviving a seed revision. Assert at 8h mundane rate 5, home magic 25, tools 800, and at 1h tools advance 100. Assert a level-14 creator plus 5th-rank tool, 5th-rank workshop and active implant makes 20 ordinary progress a day and 100 firearm progress.
- [ ] Run `node --test tests/craft-profiles.test.mjs tests/crafting-rules.test.mjs tests/group-command-dispatch.test.mjs`. Expect missing profile implementation failures.
- [ ] Ship the spec's presets, allowed source selectors, requirements, supported resource/output modes and explicit preview-only markers. Implement finite data operators in the order base and flat bonuses, overtime table, then progress multipliers. Compute goal multipliers separately and include named contributing rows. Normalize all rates to gp per hour for queue arithmetic.
- [ ] Persist versioned GM overrides with WorldSettingMutationRepository and sender validation. Use a revision compare on mutation. Represent confirmed workshop access with group, actor, type and rank. Read statistics, tool rank, class/feature and implant evidence from the server-resolved actor and validated selections. Restrict modifiers to verified fact sources and supported operators.
- [ ] Run the focused suite and confirm the stock and old progression APIs still accept the prior input shapes.

## Task 3. Quotes, reservation and delivery for direct orders

**Files:** `scripts/data/crafting-service.js`, `scripts/data/crafting-rules.js`, `scripts/data/inventory-service.js`, `scripts/data/magic-items-compendium.js`, `scripts/application/crafting-commands.js`, `scripts/main.js`, `tests/crafting-service.test.mjs`, `tests/inventory-mutation-recovery.test.mjs`.

**Consumes:** profile matcher and evaluator, authoritative workshop access and ranked tool choices.
**Produces:** `getCraftOrderQuote(intent) -> Quote` and `mutateCraftOrder(action, intent)` for queue, pause, resume and cancel. Intent contains group, crafter, output source/ID, profile ID, quantity, selected tool/workshop/material IDs and allowed destination. Quote contains validated sources, spend, pinned work target, applied modifiers and user-facing blockers.

- [ ] Write focused cases for steel plate (65 lb, 73.7 lb base raw, 1 500 gp goal), iron plate (65 lb, 74.35 lb base raw), two output units, exact stock, insufficient stock, stale quote, source mismatch, foreign crafter and correct workshop/blueprint/rank requirements. Test a fixed-ingredient custom profile, independent currency cost, blocked special output route, and one home magic delivery with the native compendium source. Retry a fault after reserve and after output creation.
- [ ] Run `node --test tests/crafting-service.test.mjs tests/crafting-rules.test.mjs tests/inventory-mutation-recovery.test.mjs`. Expect new endpoint/behavior cases to fail.
- [ ] Add direct order mode to CraftingService. Re-resolve offers and target before debiting. Pin rule revision, resource lots, output source, quantity and destination. Reuse durable craft receipt and inventory output paths, with source resolution scoped to approved gear or magic catalog; keep named bespoke operations routed to their existing owners.
- [ ] Validate exact intent and owner permissions at the gateway. Centralize both existing and direct reservation accounting and replay identity. Apply fixed ingredients and monetary costs with compensatable receipts. On cancellation refund only unused reserve, preserve the established proportional policy and show auditable results.
- [ ] Run the focused suite including existing approved downtime projects, alchemy and fractional-stock tests.

## Task 4. Calendar budget and FIFO

**Files:** `scripts/data/craft-project-processor.js`, `scripts/data/crafting-service.js`, `scripts/data/calendar-transition-coordinator.js`, `scripts/main.js`, `tests/craft-project-processor.test.mjs`, `tests/calendar-transition-coordinator.test.mjs`, `tests/crafting-service.test.mjs`.

**Consumes:** exposed project reservation/credit and fresh rate.
**Produces:** `processCraftQueueDate({ groupId, isoDate, transitionId, processedSlots, guard }) -> DayReceipt`. The receipt tracks the date's per-actor minutes, progress and finished outputs.

- [ ] Write cases for two different rates sharing 480 minutes, one order crossing days, 30-minute minimum, pause/block, a new bonus on day two, shortages between days, processed downtime hours, exact carry into the second order and stable order after retry. Assert no queue progress on backward moves or on supply-consuming moves. Simulate retry before/after debit journal, result persistence and chat publication. Preserve existing test that the legacy processor is unused.
- [ ] Run the focused calendar, queue and processor tests and verify expected red assertions.
- [ ] Wire forward no-supply days through the durable calendar stage. Use actual dates and processed slot receipts. Allocate the remaining day time to each affected crafter in order, compute bounds against remaining work and minimum elapsed time, and reuse common progress/spend/delivery logic. Use stable group/date/project identifiers and one player summary per completed date. Skip empty queues, unrelated scopes and unchanged state early.
- [ ] Rerun focused suites and exercise Foundry QA using the real rules and service with in-memory Actor, inventory, calendar and chat adapters.

## Task 5. Inventory UI and rule editor

**Files:** `scripts/ui/inventory-app.js`, `scripts/ui/inventory-crafting-view.js`, `templates/inventory-app.hbs`, `styles/main.css`, `tests/inventory-app-context.test.mjs`, `tests/inventory-crafting-view.test.mjs`.

**Consumes:** quote, rule and order commands.
**Produces:** player recipe/queue form and GM editor within the existing Craft tab.

- [ ] Assert recipe filtering, valid tool choices by item ID, progress and spend facets, validation feedback, accessible labels and disabled submission when blocked. Test that editing a profile and a bonus produces typed intent, errors leave the draft visible, successful changes can be read back, and the GM editor is unavailable to players. Test that off-tab renders avoid loading the craft catalog for the editor.
- [ ] Run the two focused suites and verify expected red assertions.
- [ ] Add a recipe picker, quantity and condition inputs, a quote with a breakdown, and a separate rule editor view inside the tab. Include create, duplicate, save, archive, match conditions, bonus rows, workshop confirmation and a test quote. Reuse existing request/queue actions. Refresh only changed view, scope and Actor. Wire accessible stable controls and reuse inventory CSS.
- [ ] Run the focused tests and check ordinary, disabled, long label, refunded and role-specific markup. Verify real Foundry UI if explicit computer-use permission is supplied.

## Task 6. Release verification

**Files:** `module.json`, new manifest forwarder, `data/compendium-revisions.json`, `docs/function-passport.md`, `README.md`, `tests/module-manifest.test.mjs`, this plan.

- [ ] Add manifest coverage for synchronized version and forwarder and for generated catalog discovery. Verify new runtime references resolve.
- [ ] Update passports for modified methods, read and mutation ownership, arguments, persistence, UI routes and focused tests. Add the player/GM workflow and data-extension contract to README.
- [ ] Run `node --test tests/*.test.mjs`, tracked and added JS/MJS `node --check`, tracked and added JSON parse, and `git diff --check`. Review the changed source, preset data, and test evidence. Report QA adapter boundaries and live checks actually performed.
- [ ] Stage the exact task files. Inspect staged diff check, stats and content. Commit on `lich_branch`, push with `git push -u origin lich_branch`, and verify the remote tip and clean status.
