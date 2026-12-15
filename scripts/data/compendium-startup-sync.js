export const COMPENDIUM_CHECKPOINT_SETTING = "compendiumSyncCheckpoint";

export async function compendiumFingerprint(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function fingerprintIndexes(packs, getIndex) {
  const indexes = await Promise.all(packs.map(getIndex));
  if (indexes.some((index) => index == null)) return null;
  return compendiumFingerprint(indexes.map((index) => Array.from(index, (row) => [
    row._id ?? row.id, row._stats?.modifiedTime ?? null,
    row.name ?? null, row.type ?? null, row.img ?? null, row.folder ?? null
  ]).sort(([a], [b]) => a.localeCompare(b))));
}

export async function syncChangedCompendia({
  groups, previous = {}, force = false, getIndex, sourceRevision, isActive, sync, save, onError = () => {}
}) {
  if (!isActive()) return { synced: [], skipped: [] };
  const checkpoints = { ...previous };
  const checked = await Promise.all(groups.map(async (group) => {
    const { id, packs } = group;
    let source = null;
    let index = null;
    try {
      source = await sourceRevision(id, packs, group);
      if (!force && source && previous[id]?.source === source) {
        index = await fingerprintIndexes(packs, getIndex);
      }
    }
    catch (error) {
      onError(id, error, "check");
    }
    return { source, index };
  }));

  const synced = new Set();
  const failed = new Set();
  const skipped = [];
  const published = [];
  for (const [order, { id, packs, dependsOn = [] }] of groups.entries()) {
    if (!isActive()) break;
    const { source, index } = checked[order];
    if (dependsOn.some((key) => failed.has(key))) {
      failed.add(id);
      delete checkpoints[id];
      continue;
    }
    if (!force && source && index && previous[id]?.index === index && !dependsOn.some((key) => synced.has(key))) {
      skipped.push(id);
      continue;
    }
    delete checkpoints[id];
    try {
      const result = await sync(id);
      if (!isActive()) break;
      if (result === null || result?.skipped === true) {
        failed.add(id);
        continue;
      }
      synced.add(id);
      if (source) published.push({ id, packs, source });
    }
    catch (error) {
      failed.add(id);
      onError(id, error, "sync");
    }
  }
  if (!isActive()) return { synced: [...synced], skipped };
  const updated = await Promise.all(published.map(async ({ id, packs, source }) => {
    try {
      const index = await fingerprintIndexes(packs, getIndex);
      return index ? [id, { source, index }] : null;
    }
    catch (error) {
      onError(id, error, "checkpoint");
      return null;
    }
  }));
  for (const entry of updated) {
    if (entry) checkpoints[entry[0]] = entry[1];
  }
  if (isActive() && JSON.stringify(previous) !== JSON.stringify(checkpoints)) {
    await save(checkpoints);
  }
  return { synced: [...synced], skipped };
}
