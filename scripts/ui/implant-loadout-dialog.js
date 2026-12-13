function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function renderImplant(entry, tools) {
  const { pointsMin, pointsMax, spentPoints, maximumInstallableCount, unavailableReason } = entry;
  const blocked = Boolean(unavailableReason);
  const variablePoints = pointsMin !== pointsMax;
  const status = unavailableReason || (entry.compatibility.requiresUnion ? entry.compatibility.label : "");
  const price = variablePoints ? `${pointsMin}–${pointsMax}` : pointsMin;
  const settings = [
    variablePoints && `
      <label><span>Очки за экземпляр</span>
        <input type="number" name="spentPoints" min="${pointsMin}" max="${pointsMax}" step="any"
               value="${spentPoints}" required>
      </label>`,
    maximumInstallableCount > 1 && `
      <label><span>Количество</span>
        <input type="number" name="installedCount" min="1" max="${maximumInstallableCount}"
               value="${entry.installedCount || 1}" required>
      </label>`,
    entry.compatibility.requiresUnion && `
      <label class="rm-implant-dialog__union">
        <input type="checkbox" name="united" ${entry.united ? "checked" : ""}>
        <span>Объединение</span>
      </label>`,
    entry.automationId === "vstroennyy-stanok" && `
      <label class="rm-implant-dialog__tool"><span>Встроенные инструменты</span>
        <select name="artisanToolId">
          <option value="">Не выбраны</option>
          ${tools.map(({ id, name }) => `
            <option value="${escapeHtml(id)}" ${id === entry.artisanToolId ? "selected" : ""}>${escapeHtml(name)}</option>
          `).join("")}
        </select>
      </label>`
  ].filter(Boolean).join("");

  return `
    <li class="rm-implant-dialog__item" data-implant-row data-item-id="${escapeHtml(entry.itemId)}"
        data-blocked="${blocked}" data-points="${spentPoints}">
      <label class="rm-implant-dialog__choice">
        <img src="${escapeHtml(entry.img || "icons/svg/item-bag.svg")}" alt="">
        <span class="rm-implant-dialog__name">
          <strong>${escapeHtml(entry.displayName ?? entry.name)}</strong>
          <small>${escapeHtml(entry.type)}${entry.installed ? " · Установлен" : ""}</small>
        </span>
        <span class="rm-implant-dialog__price">${entry.installable ? `${price} оч.` : "—"}</span>
        <input type="checkbox" name="installed" aria-label="Установить ${escapeHtml(entry.displayName ?? entry.name)}"
               ${entry.installed ? "checked" : ""} ${blocked && !entry.installed ? "disabled" : ""}>
      </label>
      ${status ? `<p class="rm-implant-dialog__status">${escapeHtml(status)}</p>` : ""}
      ${settings && !blocked ? `
        <div class="rm-implant-dialog__settings" data-implant-settings ${entry.installed ? "" : "hidden"}>
          ${settings}
        </div>` : ""}
      ${entry.effect || entry.requirements ? `
        <details class="rm-implant-dialog__details">
          <summary>Описание</summary>
          ${entry.requirements ? `<p><strong>Требования</strong> ${escapeHtml(entry.requirements)}</p>` : ""}
          ${entry.effect ? `<p>${escapeHtml(entry.effect)}</p>` : ""}
        </details>` : ""}
    </li>`;
}

function readSelection(row) {
  return {
    itemId: row.dataset.itemId,
    installed: row.querySelector('[name="installed"]').checked,
    spentPoints: Number(row.querySelector('[name="spentPoints"]')?.value ?? row.dataset.points),
    installedCount: Number(row.querySelector('[name="installedCount"]')?.value ?? 1),
    united: row.querySelector('[name="united"]')?.checked === true,
    artisanToolId: row.querySelector('[name="artisanToolId"]')?.value ?? ""
  };
}

export function describeImplantChange(entry, next, tools) {
  const name = entry.displayName ?? entry.name;
  if (!next.installed) return entry.installed ? "Снять · " + name : "";
  const changes = [];
  const tool = id => tools.find(t => t.id === id)?.name ?? "нет";
  if (!entry.installed) {
    changes.push("× " + next.installedCount, next.spentPoints + " оч. за шт.");
    if (next.united) changes.push("объединение");
    if (next.artisanToolId) changes.push(tool(next.artisanToolId));
    return "Установить · " + name + " · " + changes.join(", ");
  }
  if (entry.installedCount !== next.installedCount) changes.push("количество " + entry.installedCount + " → " + next.installedCount);
  if (entry.spentPoints !== next.spentPoints) changes.push("очков за шт. " + entry.spentPoints + " → " + next.spentPoints);
  if (entry.united !== next.united) changes.push("объединение " + (next.united ? "вкл." : "выкл."));
  if (entry.artisanToolId !== next.artisanToolId) changes.push(tool(entry.artisanToolId) + " → " + tool(next.artisanToolId));
  return changes.length ? name + " · " + changes.join(", ") : "";
}

function bindLoadout(element, { capacity, entries, artisanTools }) {
  const form = element.querySelector(".dialog-form");
  const total = form.querySelector("[data-implant-total]");
  const remaining = form.querySelector("[data-implant-remaining]");
  const meter = form.querySelector("progress");
  const apply = form.querySelector('[data-action="install"]');
  const preview = form.querySelector("[data-implant-changes]");
  const rows = [...form.querySelectorAll("[data-implant-row]")];
  const original = new Map(entries.map(entry => [entry.itemId, entry]));
  const refresh = () => {
    let used = 0;
    let invalid = false;
    const changes = [];
    for (const row of rows) {
      const next = readSelection(row);
      const { installed, spentPoints, installedCount } = next;
      const change = describeImplantChange(original.get(next.itemId), next, artisanTools);
      if (change) changes.push(change);
      const settings = row.querySelector("[data-implant-settings]");
      if (settings) {
        settings.hidden = !installed;
        for (const field of settings.querySelectorAll("input, select")) {
          field.disabled = !installed;
          invalid ||= !field.validity.valid;
        }
      }
      if (!installed) continue;
      used += spentPoints * installedCount;
      invalid ||= row.dataset.blocked === "true";
    }
    preview.textContent = changes.join("\n") || "Без изменений";
    total.textContent = `${used} / ${capacity}`;
    remaining.textContent = used > capacity
      ? `Превышение на ${used - capacity}`
      : `Свободно ${capacity - used}`;
    remaining.classList.toggle("is-over-budget", used > capacity);
    meter.value = used;
    apply.disabled = invalid || used > capacity;
  };
  form.addEventListener("input", refresh);
  refresh();
}

export function promptImplantLoadout(DialogV2, snapshot, progress) {
  const { capacity, used, remaining, entries, artisanTools } = snapshot;
  const content = `
    <section class="rm-implant-dialog__budget" aria-label="Очки модификации">
      <div class="rm-implant-dialog__budget-copy">
        <span>Очки модификации</span>
        <strong data-implant-total>${used} / ${capacity}</strong>
      </div>
      <progress max="${Math.max(1, capacity)}" value="${used}" aria-label="Выбранные очки модификации"></progress>
      <small data-implant-remaining role="status">Свободно ${remaining}</small>
      <div data-implant-changes aria-live="polite"></div>
    </section>
    <ul class="rm-implant-dialog__list" aria-label="Импланты">
      ${entries.map((entry) => renderImplant(entry, artisanTools)).join("")}
    </ul>`;

  const container = globalThis.document?.createElement("div");
  if (container) container.innerHTML = content;
  return DialogV2.wait({
    classes: ["rm-implant-dialog"],
    position: { width: Math.max(1, Math.min(620, (globalThis.innerWidth ?? 644) - 24)) },
    window: { title: (progress?.total > 1 && progress.title?.("Модифицирование")) || "Модифицирование" },
    modal: true,
    content: container ?? content,
    render: (_event, dialog) => bindLoadout(dialog.element, snapshot),
    buttons: [{
      action: "install",
      label: "Применить",
      icon: "fa-solid fa-check",
      default: true,
      callback: (_event, _button, dialog) => Array.from(
        dialog.element.querySelectorAll("[data-implant-row]"),
        readSelection
      )
    }]
  });
}
