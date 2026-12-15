/**
 * Rebreya Site sync panel on the dnd5e character sheet (integration ТЗ §5.3).
 *
 * A compact control injected into the sheet header opens a dialog with the
 * integration status and actions: log in, link to a site character, import /
 * refresh the build, open on the site. Kept isolated from the big
 * dnd5e-sheet-extensions.js — bound from its onRenderActorSheet with one call.
 *
 * All Foundry-app access goes through game.rebreyaMain (site + characterSync +
 * siteSpellsCompendium); this file is pure glue + UI.
 */
import { MODULE_ID } from "../constants.js";
import { CONDITION_LABELS } from "../data/site-state-mapping.js";

const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;");

function dialogV2() {
  return globalThis.foundry?.applications?.api?.DialogV2 ?? null;
}

async function notify(kind, message) {
  ui.notifications?.[kind]?.(message);
}

/** A replacement always requires the player's explicit confirmation. */
async function confirmDialog(title, message) {
  const DV2 = dialogV2();
  if (!DV2) return false;
  const res = await DV2.wait({
    window: { title },
    content: `<p>${escapeHtml(message)}</p>`,
    buttons: [
      { action: "yes", label: "Да" },
      { action: "no", label: "Нет", default: true },
    ].map((b) => ({ ...b, callback: () => b.action })),
    rejectClose: false,
  });
  return res === "yes";
}

const coinLabels = { gp: "ЗМ", sp: "СМ", cp: "ММ", pp: "ПМ", ep: "ЭМ" };
const conflictLabels = {
  currentHp: "Текущие хиты", maxHp: "Максимум хитов", hpPair: "Хиты / максимум", tempHp: "Временные хиты",
  exhaustion: "Истощение", inspiration: "Вдохновение", usedHitDice: "Потрачено костей хитов",
  "deathSaves.successes": "Успехи спасбросков от смерти", "deathSaves.failures": "Провалы спасбросков от смерти",
};

/** Render only the fields that actually need a decision, in game terminology. */
function conflictTable(conflicts) {
  const label = path => {
    const [group, key] = path.split(".");
    if (group === "currency") return "Монеты: " + (coinLabels[key] ?? key);
    if (group === "usedSlots") return key === "pact" ? "Потрачено ячеек договора" : `Потрачено ячеек ${key}-го уровня`;
    if (group === "usedHitDice" && key) return "Потрачено костей " + key.replace(/^d/u, "к");
    return conflictLabels[path] ?? "Значение листа";
  };
  const value = (path, v) => {
    if (path === "hpPair") return `${v?.currentHp ?? "—"}/${v?.maxHp ?? "—"}`;
    if (typeof v === "boolean") return v ? "да" : "нет";
    if (path === "usedHitDice" && v && typeof v === "object") {
      return Object.entries(v).map(([die, count]) => `${die.replace(/^d/u, "к")}: ${count}`).join(", ") || "0";
    }
    return v ?? "—";
  };
  const rows = conflicts.map(({ path, local, remote }) =>
    `<tr><th scope="row">${escapeHtml(label(path))}</th><td>${escapeHtml(value(path, local))}</td><td>${escapeHtml(value(path, remote))}</td></tr>`);
  return `<table aria-label="Спорные значения"><thead><tr><th scope="col">Показатель</th><th scope="col">Foundry</th>` +
    `<th scope="col">На сайте</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

/** Only game values, never request metadata, go into the conflict dialog. */
function describeState(state) {
  const bits = [];
  if (state.currentHp != null || state.maxHp != null) bits.push(`хиты ${state.currentHp ?? "?"}/${state.maxHp ?? "?"}`);
  if (state.tempHp != null) bits.push(`временные хиты ${state.tempHp}`);
  if (state.exhaustion != null) bits.push(`истощение ${state.exhaustion}`);
  if (state.inspiration != null) bits.push(`вдохновение: ${state.inspiration ? "да" : "нет"}`);
  const ds = state.deathSaves;
  if (ds) bits.push(`спасброски от смерти ${ds.successes ?? ds.success ?? 0}/${ds.failures ?? ds.failure ?? 0}`);
  const pairs = (map, labels) => Object.entries(map).map(([k, v]) =>
    `${labels[k] ?? k.replace(/^d(?=\d+$)/u, "к").replace(/^spell(?=\d+$)/u, "")}: ${v}`).join(", ");
  if (state.currency) bits.push(pairs(state.currency, coinLabels));
  if (state.usedSlots) bits.push(`потрачено ячеек (${pairs(state.usedSlots, { pact: "договор" }) || "нет"})`);
  if (state.usedHitDice != null) bits.push(`потрачено костей хитов: ${typeof state.usedHitDice === "object" ? pairs(state.usedHitDice, {}) : state.usedHitDice}`);
  if (Array.isArray(state.conditions)) bits.push(`состояния: ${state.conditions.map(id => CONDITION_LABELS[id] ?? id).join(", ") || "нет"}`);
  return escapeHtml(bits.filter(Boolean).join("; ") || "нет данных");
}

/** Resolve only the revision displayed. A later change requires a new decision. */
export async function resolveStateConflict(actor, moduleApi, conflict) {
  const DV2 = dialogV2();
  const characterSync = moduleApi?.characterSync;
  if (!DV2) { await notify("error", "DialogV2 недоступен в этой версии Foundry."); return; }
  let current = conflict;
  while (current?.remote?.stateHash) {
    const remote = current.remote;
    const local = characterSync.localStatePatch(actor);
    const signature = characterSync.localSignature?.(actor);
    const preview = characterSync.previewConflicts?.(actor, remote);
    const fields = preview ?? current.conflicts ?? [];
    const summary = `<p><strong>В Foundry:</strong> ${describeState(local)}.</p>
      <p><strong>На сайте:</strong> ${describeState(remote)}.</p>`;
    const compatible = Array.isArray(preview) && fields.length === 0;
    const decision = await DV2.wait({
      window: { title: "Rebreya — конфликт состояния" },
      content: `
        <div class="rebreya-site-conflict">
          <p>${compatible ? "Лист изменился. Спорных значений больше нет. Объединить изменения?"
            : "Лист изменился в двух местах. Какие значения оставить?"}</p>
          ${fields.length ? conflictTable(fields) + `<details><summary>Все показатели</summary>${summary}</details>` : summary}
          ${compatible ? "" : `<p class="notes">${fields.length
            ? "Выбор затронет только показатели в таблице. Остальные изменения объединятся."
            : "Нет общей версии для сравнения. Проверьте весь лист перед заменой."}</p>`}
        </div>`,
      buttons: [
        ...(compatible ? [{ action: "merge", label: "Объединить изменения" }] : [
          { action: "keep", label: "Оставить Foundry" },
          { action: "accept", label: "Принять сайт" },
        ]),
        { action: "cancel", label: "Отменить", default: true },
      ].map((b) => ({ ...b, callback: () => b.action })),
      rejectClose: false,
    });
    if (!["keep", "accept", "merge"].includes(decision)) return;
    if (signature !== characterSync.localSignature?.(actor)) continue;
    try {
      const result = await characterSync.pushState(actor, {
        remote, force: decision === "keep", acceptSite: decision === "accept", selectedSignature: signature,
      });
      if (result?.conflict) { current = result; continue; }
      if (!result?.ok) throw new Error("Сохранение не подтверждено.");
      await notify("info", "Состояние персонажа синхронизировано.");
      for (const w of result.warnings ?? []) await notify("warn", w);
      return;
    } catch (error) {
      await notify("error", `Не удалось разрешить конфликт: ${error.message}`);
      return;
    }
  }
  await notify("warn", "Не удалось получить свежую версию листа. Повторите синхронизацию.");
}

/** Ask for site credentials and log in. Returns true on success. */
async function promptLogin(site) {
  const DV2 = dialogV2();
  const content = `
    <div class="rebreya-site-login">
      <p>Вход на <strong>rebreya.com</strong> для синхронизации персонажей.</p>
      <div class="form-group"><label>Логин</label><input type="text" name="username" autocomplete="off" /></div>
      <div class="form-group"><label>Пароль</label><input type="password" name="password" autocomplete="off" /></div>
    </div>`;
  if (!DV2) return false;
  const result = await DV2.wait({
    window: { title: "Rebreya — вход" },
    content,
    buttons: [
      {
        action: "login",
        label: "Войти",
        default: true,
        callback: (_event, button) => {
          const form = button.form;
          return { username: form.username.value.trim(), password: form.password.value };
        },
      },
      { action: "cancel", label: "Отмена" },
    ],
    rejectClose: false,
  });
  if (!result || result === "cancel" || !result.username) return false;
  try {
    await site.login(result.username, result.password);
    await notify("info", "Вход на rebreya.com выполнен.");
    return true;
  } catch (error) {
    await notify("error", `Не удалось войти: ${error.message}`);
    return false;
  }
}

function accountCharacterLabel(character) {
  const extra = character.data?.multiclass;
  const classes = [character, ...(Array.isArray(extra) ? extra : [])]
    .filter(row => (row === character || row?.gameClass) && Number.isInteger(Number(row.level)) && Number(row.level) > 0);
  const total = classes.reduce((n, row) => n + Number(row.level), 0) || 1;
  if (classes.length < 2) return [character.name, character.gameClass, `${total} ур.`].filter(Boolean).join(" · ");
  const line = classes.map(row => `${row.gameClass} ${row.level}`).join(" / ");
  return [character.name, line, `${total} ур.`].filter(Boolean).join(" · ");
}

/** Return only a preview. Import reads the full sheet after selection. */
async function pickCharacter(characterSync) {
  const DV2 = dialogV2();
  let characters = [];
  try {
    characters = await characterSync.listCharacters({ summary: true });
  } catch (error) {
    await notify("error", error.message);
    return null;
  }
  if (!characters.length) {
    await notify("warn", "На сайте нет персонажей для этого аккаунта.");
    return null;
  }
  const options = characters
    .map((c) => `<option value="${escapeHtml(String(c.id))}">${escapeHtml(accountCharacterLabel(c))}</option>`)
    .join("");
  const result = await DV2.wait({
    window: { title: "Rebreya — выбор персонажа" },
    content: `<p>Импорт заменит основные данные и игровое состояние этого листа.</p>
      <div class="form-group"><label>Персонаж сайта</label><select name="cid">${options}</select></div>`,
    buttons: [
      { action: "pick", label: "Импортировать", callback: (_e, b) => b.form.cid.value },
      { action: "cancel", label: "Отмена", default: true },
    ],
    rejectClose: false,
  });
  if (!result || result === "cancel") return null;
  return characters.find((c) => String(c.id) === String(result)) ?? null;
}

/** Ask for a share code made on the site. Returns the typed code or null. */
async function promptShareCode(actor, linked) {
  const DV2 = dialogV2();
  if (!DV2) return null;
  const action = !actor ? "Создать персонажа" : linked ? "Связать заново" : "Импортировать в этот лист";
  const effect = !actor ? "В мире будет создан новый персонаж."
    : linked ? "Код того же персонажа восстановит связь без замены листа. При расхождении значений понадобится ваш выбор."
    : "Первый импорт заменит основные данные и игровое состояние этого листа данными с сайта.";
  const content = `
    <div class="rebreya-site-code">
      <p>На <strong>rebreya.com</strong> откройте персонажа, нажмите <strong>«В Foundry»</strong>, затем <strong>«Получить код»</strong>.</p>
      <p>${effect}</p>
      <div class="form-group"><label>Код</label><input type="text" name="code" placeholder="K7QM-2XPA" autocomplete="off" autocapitalize="characters" spellcheck="false" /></div>
      <p class="notes">Пароль от сайта вводить не нужно. Код действует 15 минут и только один раз.</p>
    </div>`;
  const result = await DV2.wait({
    window: { title: "Rebreya — импорт по коду" },
    content,
    buttons: [
      { action: "ok", label: action, default: true, callback: (_e, b) => b.form.code.value.trim() },
      { action: "cancel", label: "Отмена" },
    ],
    rejectClose: false,
  });
  if (!result || result === "cancel") return null;
  return result;
}

function reportImport(name, res) {
  const classes = res?.classes?.length ? ` Классы: ${escapeHtml(res.classes.join(", "))}.` : "";
  notify("info", `Импортировано: ${escapeHtml(name)}.${classes} Предметов листа: ${res?.itemsCreated ?? 0}, заклинаний: ${res?.spellsAdded ?? 0}.`);
  for (const w of res?.warnings ?? []) notify("warn", w);
}

/**
 * Share-code import, shared by the Actors directory button (new Actor) and the
 * sheet panel (link this Actor). Opens the sheet on success.
 */
export async function runShareCodeImport(moduleApi, { actor = null } = {}) {
  const service = moduleApi?.siteShareImport;
  if (!service) { await notify("error", "Импорт по коду недоступен: модуль не инициализирован."); return null; }
  const code = await promptShareCode(actor, Boolean(actor && moduleApi.characterSync?.getLink?.(actor)?.id));
  if (!code) return null;
  try {
    const { actor: target, result, route } = await service.importByCode(code, {
      actor,
      confirmReplacement: (id, character) => confirmDialog("Rebreya — заменить персонажа?",
        `Лист связан с персонажем №${id}. Заменить его данными персонажа «${character.name}» с сайта? Несохранённые изменения могут пропасть.`),
    });
    if (result?.reconnected) {
      if (result.conflict) await resolveStateConflict(target, moduleApi, result);
      else if (result.ok) await notify("info", "Связь восстановлена. Состояние синхронизировано без замены персонажа.");
      return target;
    }
    reportImport(target?.name ?? "", result);
    if (route === "gm") notify("info", "Персонажа создал ГМ, он принадлежит вам.");
    if (!actor) target?.sheet?.render?.(true);
    return target;
  } catch (error) {
    await notify("error", `Импорт по коду не удался: ${error.message}`);
    return null;
  }
}

/** One-line auto-sync status for the panel. */
function autoSyncLabel(actor, moduleApi, link) {
  const auto = moduleApi?.siteAutoSync;
  if (link.autoSync === false) return "выключена для персонажа";
  if (auto && !auto.isWorldEnabled()) return "выключена в настройках мира";
  if (auto?.isElected?.(actor)) return "включена (синхронизирует этот браузер)";
  if (!link.linkHolderUserId && link.syncMode !== "link-token") return "только вручную — для автообмена свяжите по коду";
  return "не в этом браузере — проверьте подключение на устройстве, где вводили код";
}

/** Build the status + actions dialog for a linked/unlinked actor. */
export async function openSyncDialog(actor, moduleApi) {
  const DV2 = dialogV2();
  if (!DV2) {
    await notify("error", "DialogV2 недоступен в этой версии Foundry.");
    return;
  }
  const site = moduleApi?.site;
  const characterSync = moduleApi?.characterSync;
  const link = characterSync?.getLink(actor) ?? null;
  const authed = Boolean(site?.isAuthenticated?.());
  const baseUrl = site?.api?.baseUrl ?? "https://rebreya.com";
  const originalId = link?.id;
  const originalSource = link?.baseUrl;
  const differentSite = Boolean(link?.baseUrl && link.baseUrl !== baseUrl);
  const hasToken = !differentSite && Boolean(characterSync?.getLinkToken?.(actor));
  const canSync = !differentSite && (hasToken || authed);

  const choices = Array.isArray(link?.chosenOptions) ? link.chosenOptions : [];
  const statusRows = [
    `<div><strong>Связь:</strong> ${link ? `персонаж #${escapeHtml(String(link.id))}${link.slug ? ` (${escapeHtml(link.slug)})` : ""}` : "не связан"}</div>`,
    differentSite ? "<p>Этот лист связан с другим сайтом. Проверьте адрес в настройках мира или свяжите персонажа заново по коду.</p>" :
      `<div><strong>Доступ:</strong> ${hasToken ? "по коду (в этом браузере)" : authed ? "вход по паролю" : "нет — свяжите по коду"}</div>`,
    link?.lastStateHash && link.lastSyncAt ? `<div><strong>Последняя синхронизация:</strong> ${escapeHtml(new Date(link.lastSyncAt).toLocaleString("ru-RU"))}</div>` : "",
    link && !differentSite ? `<div><strong>Автосинхронизация:</strong> ${autoSyncLabel(actor, moduleApi, link)}</div>` : "",
    link && canSync ? '<p class="notes">Состояние передаётся в обе стороны. Классы, характеристики и заклинания обновляются с сайта отдельно.</p>' : "",
    choices.length ? `<details><summary>Выбрано на сайте (${choices.length})</summary><ul>${choices.map(text => `<li>${escapeHtml(text)}</li>`).join("")}</ul><p class="notes">Список обновляется вместе с персонажем. Отметки сами по себе не дают игровых эффектов.</p></details>` : "",
  ].filter(Boolean).join("");

  const buttons = [];
  if (link && canSync) {
    buttons.push({ action: "push", label: "Синхронизировать состояние", default: true });
    buttons.push({ action: "refresh", label: "Обновить персонажа с сайта" });
  }
  buttons.push({ action: "code", label: link ? "Связать заново по коду" : "Связать по коду", default: !(link && canSync) });
  if (authed && !link) buttons.push({ action: "link", label: "Выбрать из аккаунта" });
  if (!authed && !differentSite) buttons.push({ action: "login", label: "Войти паролем" });
  if (link && hasToken) buttons.push({ action: "autosync", label: link.autoSync === false ? "Включить автосинхронизацию" : "Выключить автосинхронизацию" });
  if (link && !differentSite) buttons.push({ action: "open", label: "Открыть на сайте" });
  buttons.push({ action: "close", label: "Закрыть" });

  const action = await DV2.wait({
    window: { title: "Rebreya — синхронизация персонажа" },
    content: `<div class="rebreya-site-sync-status">${statusRows}</div>`,
    buttons: buttons.map((b) => ({ ...b, callback: () => b.action })),
    rejectClose: false,
  });

  if (!action || action === "close") return;

  const current = characterSync?.getLink(actor);
  if (current?.id !== originalId || current?.baseUrl !== originalSource ||
      (site?.api?.baseUrl ?? "https://rebreya.com") !== baseUrl) {
    await notify("warn", "Связь персонажа изменилась. Откройте панель заново.");
    return;
  }

  if (action === "code") {
    await runShareCodeImport(moduleApi, { actor });
    return;
  }
  if (action === "autosync") {
    const on = link.autoSync === false;
    try {
      await actor.update({ [`flags.${MODULE_ID}.siteCharacter.autoSync`]: on }, { rebreyaSiteSync: true });
      if (characterSync.getLink(actor)?.autoSync !== on) throw new Error("Лист не сохранил настройку.");
    } catch (error) {
      await notify("error", `Не удалось изменить автосинхронизацию: ${error.message}`);
      return;
    }
    await notify("info", on ? "Автосинхронизация включена." : "Автосинхронизация выключена для этого персонажа.");
    if (on) moduleApi?.siteAutoSync?.pullActor?.(actor);
    return;
  }
  if (action === "login") {
    if (await promptLogin(site)) return openSyncDialog(actor, moduleApi);
    return;
  }
  if (action === "open") {
    const url = `${baseUrl}/characters/${link.id}`;
    globalThis.open?.(url, "_blank", "noopener");
    return;
  }
  if (action === "push") {
    try {
      const res = await characterSync.pushState(actor);
      if (res?.conflict) {
        await resolveStateConflict(actor, moduleApi, res);
      } else {
        if (!res?.ok) throw new Error("Сохранение не подтверждено.");
        await notify("info", "Состояние персонажа синхронизировано.");
        for (const warning of res?.warnings ?? []) await notify("warn", warning);
      }
      return;
    } catch (error) {
      await notify("error", `Не удалось синхронизировать состояние: ${error.message}`);
      return;
    }
  }
  if (action === "refresh") {
    try {
      const res = await characterSync.refreshBuild(actor, { overrideAc: false });
      reportImport(res.character?.name ?? actor.name, res);
    } catch (error) {
      await notify("error", `Обновление не удалось: ${error.message}`);
    }
    return;
  }
  if (action === "link") {
    const opening = characterSync.localSignature(actor);
    const character = await pickCharacter(characterSync);
    if (!character) return;
    const other = characterSync.findActorLinkedTo(character.id, actor.id);
    if (other) {
      const ok = await confirmDialog(
        "Rebreya — персонаж уже связан",
        `Персонаж «${character.name}» уже связан с листом «${other.name}». Всё равно связать текущий лист?`,
      );
      if (!ok) return;
    }
    try {
      if ((site?.api?.baseUrl ?? "https://rebreya.com") !== baseUrl) {
        throw new Error("Адрес сайта изменился. Откройте панель заново.");
      }
      const res = await characterSync.importFromAccount(actor, character.id, { opening });
      reportImport(res.character.name, res);
    } catch (error) {
      await notify("error", `Импорт не удался: ${error.message}`);
    }
  }
}

/**
 * «Импорт по коду» button in the Actors directory, for players too (the Actor
 * is created by the GM when the player may not create Actors). Idempotent.
 */
export function bindActorDirectoryShareButton(root, moduleApi) {
  try {
    const element = root instanceof HTMLElement ? root : root?.[0] ?? null;
    if (!element?.querySelector) return;
    const existing = element.querySelector("[data-rebreya-share-import='true']");
    if (!moduleApi?.site?.isEnabled?.()) { existing?.remove?.(); return; }
    if (existing) return;
    const anchor = element.querySelector(".header-actions") ?? element.querySelector(".directory-header") ?? element.querySelector("header");
    if (!anchor) return;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.rebreyaShareImport = "true";
    button.classList.add("rebreya-share-import-button");
    button.title = "Импортировать персонажа с rebreya.com по коду — без пароля";
    button.innerHTML = `<i class="fa-solid fa-globe"></i> <span>Импорт с rebreya.com</span>`;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      runShareCodeImport(moduleApi);
    });
    anchor.appendChild(button);
  } catch (error) {
    console.error(`${MODULE_ID} | Failed to bind share-code import button.`, error);
  }
}

/**
 * Inject the compact «Rebreya» control into the character sheet header.
 * Idempotent — safe to call on every render.
 */
export function bindSiteSyncPanel(root, app, moduleApi) {
  try {
    if (!root || app?.actor?.type !== "character") return;
    // Only show when the integration is enabled in world settings.
    if (!moduleApi?.site?.isEnabled?.()) {
      root.querySelector?.("[data-rebreya-site-sync='true']")?.remove?.();
      return;
    }
    const anchor = root.querySelector?.(".sheet-header > .left") ?? root.querySelector?.(".sheet-header");
    if (!anchor) return;
    if (anchor.querySelector?.("[data-rebreya-site-sync='true']")) return; // already injected

    const link = moduleApi?.characterSync?.getLink?.(app.actor) ?? null;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.rebreyaSiteSync = "true";
    button.classList.add("rebreya-site-sync-button");
    button.title = "Синхронизация с rebreya.com";
    button.innerHTML = `<i class="fa-solid fa-globe"></i> <span>Rebreya${link ? " ✓" : ""}</span>`;
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openSyncDialog(app.actor, moduleApi);
    });
    anchor.appendChild(button);
  } catch (error) {
    console.error(`${MODULE_ID} | Failed to bind Rebreya site sync panel.`, error);
  }
}
