export function changesUserAccess(changes) {
  return Boolean(changes && (Object.hasOwn(changes, "role") || Object.hasOwn(changes, "character")));
}
