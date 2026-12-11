import { DEFAULT_TERMINAL_MUTATION_LIMIT, DurableMutationJournal } from "../../application/durable-mutation-journal.js?v=1.6.40";
import { SETTINGS_KEYS } from "../../constants.js";

function clone(value) {
  if (value == null) return value;
  if (typeof globalThis.structuredClone === "function") return globalThis.structuredClone(value);
  return JSON.parse(JSON.stringify(value));
}

function isRefusal(record) {
  return record?.terminal === true && record.phase === "rejected-before-apply";
}

function normalizeState(value) {
  const records = Array.isArray(value?.records) ? value.records : [];
  // Refusals have their own retention window, so they never displace ordinary receipts.
  let remaining = DEFAULT_TERMINAL_MUTATION_LIMIT;
  const kept = [];
  for (let i = records.length - 1; i >= 0; i--) {
    const record = records[i];
    if (!record || typeof record !== "object") continue;
    if (isRefusal(record) && remaining-- <= 0) continue;
    kept.push(clone(record));
  }
  return { version: 1, records: kept.reverse() };
}

export class PurchaseBasketJournalRepository {
  #journal;

  constructor({ worldSettingMutationRepository } = {}) {
    if (typeof worldSettingMutationRepository?.readObject !== "function"
      || typeof worldSettingMutationRepository?.replaceObject !== "function") {
      throw new TypeError("worldSettingMutationRepository must support readObject and replaceObject");
    }
    this.#journal = new DurableMutationJournal({
      readState: () => worldSettingMutationRepository.readObject(
        SETTINGS_KEYS.PURCHASE_BASKET_JOURNAL,
        { normalize: normalizeState }
      ),
      writeState: (state) => worldSettingMutationRepository.replaceObject(
        SETTINGS_KEYS.PURCHASE_BASKET_JOURNAL,
        state,
        { normalize: normalizeState }
      ),
      retainTerminal: isRefusal,
      normalizeState
    });
  }

  find(id) {
    return this.#journal.find(id);
  }

  recordTerminal(record, result) {
    return this.#journal.recordTerminal(record, result);
  }

  start(record) {
    return this.#journal.start(record);
  }

  checkpoint(id, expectedPhase, nextPhase, patch = {}) {
    return this.#journal.checkpoint(id, expectedPhase, nextPhase, patch);
  }

  finish(id, result) {
    return this.#journal.finish(id, result);
  }
}
