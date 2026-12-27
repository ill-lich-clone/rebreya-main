import { MODULE_ID } from "../constants.js";
import { canEditLearning, getLearningState, learningBudget, loadLearningTypes, saveLearning } from "../data/learning-tracker.js?v=1.6.56";
import { bindAnchoredTooltips } from "../ui/anchored-overlay.js?v=1.4.392";

const book = `modules/${MODULE_ID}/templates/icons/Goods/Книга.webp`;
const bindings = new WeakMap();

function append(parent, tag, className, text) {
  const node = parent.ownerDocument.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}

function remaining({ max, used }) {
  return used > max ? `Сверх лимита · ${used - max}` : `Свободно · ${max - used}`;
}

function summary(state) {
  const lines = ["Обучение · " + remaining(state)];
  for (const entry of state.entries) {
    const progress = entry.total === null ? entry.weeks : `${entry.weeks} из ${entry.total}`;
    lines.push(entry.learned ? "✓ " + entry.name : `${entry.name} · ${progress} нед.`);
  }
  return lines.join("\n");
}

function notify(error) {
  globalThis.ui?.notifications?.error(error.message);
}

function createBinding(slot, actor, types) {
  const button = append(slot, "button", "rm-learning-button always-interactive");
  button.type = "button";
  button.setAttribute("aria-haspopup", "dialog");
  const icon = append(button, "img");
  icon.src = book;
  icon.alt = "";
  icon.draggable = false;
  const counter = append(button, "span", "rm-learning-count");
  const tips = bindAnchoredTooltips(slot, [button]);
  button.addEventListener("click", async () => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      await editLearningTracker(actor, types);
    } catch (error) {
      notify(error);
    } finally {
      button.disabled = false;
    }
  });
  return { button, counter, tips };
}

// The actor sheet and ApplicationV2 hooks can report the same classes strip in one render.
export async function bindLearningTracker(root, actor) {
  const slot = root?.querySelector?.(".tab[data-tab='features'] .classes");
  if (!slot) return;
  let binding = bindings.get(slot);
  const allowed = canEditLearning(actor);
  if (binding && (binding.actor !== actor || !allowed || (binding.button && !slot.contains(binding.button)))) {
    binding.tips?.destroy();
    binding.button?.remove();
    bindings.delete(slot);
    binding = null;
  }
  if (!allowed || binding?.pending) return;
  binding ??= { actor };
  binding.pending = true;
  bindings.set(slot, binding);
  try {
    const types = await loadLearningTypes();
    if (bindings.get(slot) !== binding || !canEditLearning(actor) || !slot.isConnected) return;
    const state = getLearningState(actor, types);
    if (!binding.button) Object.assign(binding, createBinding(slot, actor, types));
    const text = summary(state);
    const count = `${state.used}/${state.max}`;
    if (binding.button.dataset.rmTooltip === text && binding.counter.textContent === count) return;
    binding.counter.textContent = count;
    binding.button.dataset.rmTooltip = text;
    binding.button.dataset.over = String(state.used > state.max);
    binding.button.setAttribute("aria-label", `Обучение. Занято ${state.used} из ${state.max} очков. Настроить`);
  } catch (error) {
    console.error(MODULE_ID + " | Не удалось показать обучение.", error);
  } finally {
    binding.pending = false;
  }
}

function numberField(parent, name, caption, value) {
  const label = append(parent, "label", "rm-learning-number", caption);
  const input = append(label, "input");
  input.type = "number";
  input.name = name;
  input.step = name === "adjustment" ? "1" : "any";
  if (name !== "adjustment") input.min = "0";
  input.required = name !== "total";
  input.value = String(value ?? "");
  return input;
}

function mountEditor(panel, save, types, state, resize) {
  const head = append(panel, "div", "rm-learning-head");
  const icon = append(head, "img");
  icon.src = book;
  icon.alt = "";
  const overview = append(head, "div", "rm-learning-overview");
  const balance = append(overview, "strong");
  const meter = append(overview, "progress");
  meter.setAttribute("aria-label", "Занятые очки обучения");
  const formula = [`ИНТ (${state.int}) × 2 + БМ (${state.prof})`];
  if (state.int * 2 + state.prof < 2) formula.push("Минимум 2");
  if (state.education) formula.push("Образование +" + state.education);
  if (state.trained) formula.push("Обучаемый ×1,5");
  append(overview, "small", "", formula.join(" · "));
  const adjustment = numberField(head, "adjustment", "Поправка", state.adjustment);
  const list = append(panel, "div", "rm-learning-list");
  const rows = new Map();
  const empty = append(list, "p", "rm-learning-empty", "Пока нет занятий");
  const add = append(panel, "button", "rm-learning-add", "+ Добавить занятие");
  add.type = "button";

  function read() {
    return { adjustment: Number(adjustment.value), entries: Array.from(rows.values(), row => row()) };
  }

  function refresh() {
    const draft = read();
    const budget = learningBudget(state.limit, draft.adjustment, types, draft.entries);
    const { used, max } = budget;
    head.dataset.over = String(used > max);
    balance.textContent = `Занято ${used}/${max} · ${remaining(budget)}`;
    meter.max = Math.max(1, max);
    meter.value = Math.min(meter.max, used);
    empty.hidden = rows.size > 0;
    save.disabled = used > max && used > state.used;
  }

  function addRow(entry) {
    const row = append(list, "div", "rm-learning-row");
    const line = append(row, "div", "rm-learning-line");
    const name = append(line, "input", "rm-learning-name");
    name.type = "text";
    name.name = "name";
    name.required = true;
    name.pattern = ".*\\S.*";
    name.placeholder = "Название владения";
    name.setAttribute("aria-label", name.placeholder);
    name.value = entry?.name ?? "";
    const mark = append(line, "label", "rm-learning-mark");
    const learned = append(mark, "input");
    learned.type = "checkbox";
    learned.name = "learned";
    learned.checked = entry?.learned ?? false;
    append(mark, "span", "", "Изучено");
    const remove = append(line, "button", "rm-learning-remove");
    remove.type = "button";
    remove.setAttribute("aria-label", "Убрать занятие");
    append(remove, "i", "fa-solid fa-trash-can");
    const details = append(row, "div", "rm-learning-details");
    const kind = append(details, "div", "rm-learning-kind");
    const select = append(kind, "select");
    select.name = "type";
    select.setAttribute("aria-label", "Вид обучения");
    for (const type of types) append(select, "option", "", type.label).value = type.id;
    select.value = entry?.type ?? types[0].id;
    const price = append(kind, "small");
    const showPrice = () => {
      const type = types.find(t => t.id === select.value);
      price.textContent = `${type.learningPoints} очк. · ${type.weeklyCost} зм/нед.`;
    };
    select.addEventListener("change", showPrice);
    showPrice();
    const weeks = numberField(details, "weeks", "Пройдено, нед.", entry?.weeks ?? 0);
    const total = numberField(details, "total", "Всего, нед.", entry?.total);
    total.placeholder = "—";
    rows.set(row, () => ({
      type: select.value, name: name.value, learned: learned.checked,
      weeks: Number(weeks.value), total: total.value === "" ? null : Number(total.value)
    }));
    remove.addEventListener("click", () => {
      rows.delete(row);
      row.remove();
      refresh();
      resize();
    });
    return name;
  }

  for (const entry of state.entries) addRow(entry);
  panel.addEventListener("input", ({target}) => {
    if (["adjustment", "type", "learned"].includes(target.name)) refresh();
  });
  add.addEventListener("click", () => {
    const name = addRow();
    refresh();
    resize();
    name.focus();
  });
  refresh();
  return read;
}

export async function editLearningTracker(actor, types, DialogV2 = globalThis.foundry?.applications?.api?.DialogV2) {
  if (!canEditLearning(actor)) throw new Error("Недостаточно прав для изменения обучения.");
  const initial = getLearningState(actor, types);
  let read;
  const draft = await DialogV2.wait({
    window: { title: "Обучение", icon: "fa-solid fa-book-open" },
    classes: ["rm-learning-dialog"],
    position: { width: Math.min(510, (globalThis.innerWidth ?? 534) - 24) },
    content: '<section class="rm-learning-editor"></section>',
    render: (_event, app) => {
      const resize = () => app.setPosition?.({ height: "auto" });
      const save = app.element.querySelector("button[data-action='save']");
      // DialogV2 dispatches button actions before the browser's native submit validation.
      save.addEventListener("click", event => {
        if (save.form.reportValidity()) return;
        event.preventDefault();
        event.stopPropagation();
      });
      app.element.querySelector("button[data-action='cancel']").formNoValidate = true;
      const panel = app.element.querySelector(".rm-learning-editor");
      read = mountEditor(panel, save, types, initial, resize);
      resize();
    },
    buttons: [
      { action: "save", label: "Сохранить", icon: "fa-solid fa-check", default: true, callback: () => read() },
      { action: "cancel", label: "Отмена" }
    ]
  });
  if (!draft || draft === "cancel") return false;
  return saveLearning(actor, types, draft, initial);
}
