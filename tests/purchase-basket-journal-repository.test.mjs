import assert from "node:assert/strict";
import test from "node:test";
import { PurchaseBasketService } from "../scripts/features/trading/purchase-basket-service.js";

import { PurchaseBasketJournalRepository } from "../scripts/infrastructure/foundry/purchase-basket-journal-repository.js";

test("purchase basket journal persists phase records through the canonical world repository", async () => {
  const calls = [];
  let state = { version: 1, records: [] };
  const worldSettingMutationRepository = {
    readObject(key) {
      calls.push(["read", key]);
      return structuredClone(state);
    },
    async replaceObject(key, next) {
      calls.push(["replace", key]);
      state = structuredClone(next);
    }
  };
  const repository = new PurchaseBasketJournalRepository({ worldSettingMutationRepository });

  await repository.start({ id: "purchase-1", phase: "prepared", fingerprint: "fp" });
  await repository.checkpoint("purchase-1", "prepared", "items-applied", { itemUuids: ["Actor.a.Item.i"] });
  await repository.finish("purchase-1", { status: "committed" });

  const record = await repository.find("purchase-1");
  assert.equal(record.phase, "items-applied");
  assert.equal(record.terminal, true);
  assert.deepEqual(record.result, { status: "committed" });
  assert.ok(calls.every(([, key]) => key === "purchaseBasketJournal"));
});

function basketJournal(records = []) {
  let state = { version: 1, records };
  return new PurchaseBasketJournalRepository({ worldSettingMutationRepository: {
    readObject: () => structuredClone(state),
    replaceObject: (_, next) => { state = structuredClone(next); }
  } });
}

test("only definitive preparation failures leave a durable, repeatable refusal before any effects", async () => {
  const payload = { transactionId: "buy1", actorId: "hero", rows: [
    { rowId: "r", sourceUuid: "Item.rope", quantity: 2, unitPrice: { value: 1.5, denomination: "gp" } }
  ] };
  for (const code of ["source-unavailable", "source-invalid", "currency-invalid", "price-overflow", "insufficient-funds", "timeout"]) {
    const journal = basketJournal();
    let prepareCalls = 0;
    const effects = () => assert.fail("Rejected purchase applied effects");
    const service = () => new PurchaseBasketService({ journal, operations: {
      async prepare() {
        if (++prepareCalls === 1) throw Object.assign(new Error("internal diagnostic"), { code });
        return {};
      },
      readReceipts: effects, applyItems: effects, applyCurrency: effects, compensateItems: effects
    } });
    const buy = (basket = payload) => service().commit(basket, { requestedByUserId: "player" });
    await assert.rejects(buy(), { code });
    const record = await journal.find("buy1");
    if (code === "timeout") { assert.equal(record, null); continue; }
    assert.equal(record?.phase, "rejected-before-apply");
    assert.equal(record.terminal, true);
    assert.equal(record.result.status, record.phase);
    assert.equal(record.result.error.code, code);
    assert.doesNotMatch(record.result.error.message, /internal diagnostic/u);
    assert.equal(record.request.requestedByUserId, "player");
    assert.equal(record.fingerprint, record.request.fingerprint);
    await assert.rejects(buy(), { code, message: record.result.error.message });
    await assert.rejects(buy({ ...payload, actorId: "another" }), { code: "transaction-conflict" });
    assert.equal(prepareCalls, 1);
  }
});

test("refused baskets do not evict the last 64 ordinary receipts", async () => {
  const journal = basketJournal(Array.from({ length: 64 }, (_, i) => ({
    id: "paid" + i, fingerprint: "fp" + i, phase: "committed", terminal: true
  })));
  for (let i = 0; i < 65; i++) {
    await journal.recordTerminal({ id: "failed" + i, fingerprint: "fp" + i, phase: "rejected-before-apply" },
      { status: "rejected-before-apply" });
  }
  assert.equal((await journal.find("paid0")).phase, "committed");
  assert.equal(await journal.find("failed0"), null);
  assert.equal((await journal.find("failed64")).terminal, true);
});
