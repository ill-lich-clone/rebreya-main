import { getActiveGm } from "./active-gm.js";

function gameUsers(users) {
  if (Array.isArray(users?.contents)) return users.contents;
  if (Array.isArray(users)) return users;
  if (typeof users?.values === "function") return Array.from(users.values());
  if (users && typeof users[Symbol.iterator] === "function") return Array.from(users);
  return [];
}

export function canManageActor(actor, game = globalThis.game) {
  const currentUser = game?.user;
  if (!currentUser?.active) return false;

  const activeGm = getActiveGm(game);
  if (activeGm) return String(activeGm.id) === String(currentUser.id);

  const activeOwners = gameUsers(game?.users)
    .filter((user) => (
      user?.active
      && !user.isGM
      && actor?.testUserPermission?.(user, "OWNER") === true
    ))
    .sort((left, right) => {
      const leftId = String(left.id);
      const rightId = String(right.id);
      if (leftId < rightId) return -1;
      if (leftId > rightId) return 1;
      return 0;
    });
  if (activeOwners.length > 0) {
    return String(activeOwners[0].id) === String(currentUser.id);
  }
  return actor?.isOwner === true;
}
