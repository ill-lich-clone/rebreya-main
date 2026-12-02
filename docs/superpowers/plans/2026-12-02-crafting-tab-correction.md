# Crafting Tab Correction Implementation Plan

> **For agentic workers:** Execute inline with superpowers:executing-plans and test-driven-development.

**Goal:** Make the crafting tab document-first and fix the material quote for the reported upgrade.

**Architecture:** InventoryCraftingView owns the drop zone and selection. CraftingService resolves catalog matches and constructs the quote with existing rules. The dataset normalizer preserves original material IDs as aliases.

**Tech Stack:** Foundry ApplicationV2, Handlebars, ESM and Node tests.

**Spec:** [Crafting tab correction](../specs/2026-12-02-crafting-tab-correction-design.md)

- [ ] Reproduce the real upgrade quote after dataset normalization. Pin the exact ingredient ID, one unit, five pounds and the 16-hour estimate. Test material availability with the same resolved ID.
- [ ] Preserve source material aliases, resolve the authored source for upgrade profiles, and add an editable source-material cost rule. Validate standard versus specifically named magic materials against authored catalog metadata.
- [ ] Pin drop by Item UUID, rejection of unsupported documents, stable source matching and the compact initial template. Bind the drop without bypassing quote validation. Verify choice of alternative profiles and keyboard fallback.
- [ ] Reuse the inventory palette, buttons and density. Keep nonempty downtime actions in a disclosure and GM settings behind one icon. Verify narrow and wide rendering where available.
- [ ] Update function passport and release version with its forwarder. Run focused tests, offline rendering and full repository checks, then commit and push lich_branch.
