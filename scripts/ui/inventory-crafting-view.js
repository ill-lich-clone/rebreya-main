const TEMPLATE = "modules/rebreya-main/templates/inventory-crafting.hbs";
const field = (data, name) => String(data.get(name) ?? "").trim();
const list = (value) => String(value ?? "").split(",").map((part) => part.trim()).filter(Boolean);
const numeric = (data, name, fallback) => field(data, name) === "" ? fallback : Number(field(data, name));
const ranks = [0,1,2,3,4,5,6,7,8,9];
const rarities = [
  ["common","Обычный"],["uncommon","Необычный"],["rare","Редкий"],
  ["veryRare","Очень редкий"],["legendary","Легендарный"]
];
const format = (value) => new Intl.NumberFormat("ru-RU", {maximumFractionDigits:3}).format(value ?? 0);
const keyOf = (recipe) => [recipe.sourceType, recipe.profileId, recipe.id].join("|");
const options = (rows, current) => rows.map(([value,label]) => ({value,label,selected:String(value) === String(current)}));
const inputs = (data, name) => data.getAll("bonus-" + name).map((value) => String(value ?? "").trim());
const selected = (data, key) => field(data, key) === "yes";

export async function readCraftDropItem(event, {
  readData = globalThis.foundry?.applications?.ux?.TextEditor?.implementation?.getDragEventData
    ?? globalThis.TextEditor?.getDragEventData,
  fromUuid = globalThis.fromUuid
} = {}) {
  let dragData;
  try {
    dragData = readData ? readData(event) : JSON.parse(event.dataTransfer?.getData("text/plain") ?? "");
  } catch { throw new Error("Перетащите карточку предмета."); }
  if (dragData?.type !== "Item" || typeof dragData.uuid !== "string" || !dragData.uuid) {
    throw new Error("Перетащите карточку предмета.");
  }
  const item = await fromUuid?.(dragData.uuid);
  if ((item?.documentName ?? item?.constructor?.metadata?.name) !== "Item") {
    throw new Error("Карточка предмета недоступна.");
  }
  return item;
}

export function readCraftOrderForm(data, {groupId, actorId, recipe}) {
  return {
    groupId, actorId, profileId:recipe.profileId, sourceType:recipe.sourceType, sourceId:recipe.id,
    quantity:numeric(data,"quantity",1), toolItemId:field(data,"toolItemId"),
    workshopId:field(data,"workshopId"), materialId:field(data,"materialId"),
    destinationId:groupId, hoursPerDay:numeric(data,"hoursPerDay",8)
  };
}

function bonusFromForm(data, id, index) {
  const at = (key) => inputs(data, key)[index] ?? "";
  return {
    id, label:at("label"), operation:at("operation"), source:at("source"), key:at("key"),
    value:Number(at("value")), min:at("min") ? Number(at("min")) : null, roundDown:at("round") === "yes",
    feature:at("feature"), implant:at("implant"), itemProficiency:at("proficiency") === "yes",
    table:list(at("table")).map(Number)
  };
}

export function readCraftRuleForm(data, base = {}) {
  const rarityRows = data.has("rarity-common-gold") ? Object.fromEntries(rarities
    .filter(([key])=>field(data,"rarity-"+key+"-gold") !== "")
    .map(([key])=>[key,{gold:numeric(data,"rarity-"+key+"-gold",0),
      rank:numeric(data,"rarity-"+key+"-rank",0), level:numeric(data,"rarity-"+key+"-level",0)}])) : base.goal?.rarities;
  return {
    ...base, id:field(data,"id"), label:field(data,"label"), priority:numeric(data,"priority",0),
    mode:field(data,"mode") || "queue", commonBonuses:false,
    match:{sourceType:field(data,"sourceType"), ids:list(field(data,"ids")),
      categories:list(field(data,"categories")), excludeCategories:list(field(data,"excludeCategories"))},
    rate:{unit:field(data,"unit"), gold:numeric(data,"rate",5), multiplier:numeric(data,"multiplier",1), overtime:selected(data,"overtime")},
    goal:{...base.goal, kind:field(data,"goalKind"), gold:numeric(data,"goalGold",0),
      multiplier:numeric(data,"goalMultiplier",1), rarities:rarityRows},
    cost:{...base.cost, kind:field(data,"costKind"), fraction:numeric(data,"costFraction",0.5), gold:numeric(data,"cashGold",0),
      substituteIds:list(field(data,"substituteIds")),
      ingredients:list(field(data,"ingredients")).map((part) => {
        const [materialId, quantity] = part.split(":");
        return {materialId:materialId.trim(), quantity:Number(quantity)};
      })},
    requirements:{tool:field(data,"toolMode"), toolId:field(data,"requiredTool"), rankOffset:numeric(data,"rankOffset",0),
      workshop:selected(data,"needWorkshop"), workshopType:field(data,"workshopType"),
      blueprint:selected(data,"needBlueprint"), spell:selected(data,"needSpell")},
    minimumMinutes:numeric(data,"minimum",0),
    bonuses:inputs(data,"id").map((id,index) => bonusFromForm(data,id,index))
  };
}

const newRule = () => ({
  id:"",label:"",revision:0,priority:10,mode:"queue",
  match:{sourceType:"gear",categories:[],ids:[],excludeCategories:[]},
  rate:{unit:"day",gold:5,multiplier:1,overtime:true}, goal:{kind:"price",multiplier:1},
  cost:{kind:"materials",fraction:0.5,ingredients:[]}, requirements:{tool:"recipe",rankOffset:0,workshop:true},
  minimumMinutes:30,bonuses:[]
});

export class InventoryCraftingView {
  constructor(api) {
    this.api = api;
    this.filter = {actorId:"",profileId:"",search:""};
    this.selection = {quantity:1,hoursPerDay:8};
    this.mode = "order";
    this.step = "item";
    this.recipeKey = "";
    this.browsing = false;
    this.editor = null;
    this.message = "";
    this.error = "";
  }

  async bind(root, listenerOptions) {
    if (!root || typeof this.api.getCraftOrderOptions !== "function") return;
    this.root = root;
    this.signal = listenerOptions.signal;
    root.addEventListener("submit", (event) => {
      event.preventDefault();
      const kind = event.target.dataset.craftForm;
      if (kind) void this.run(() => this.submit(kind, new FormData(event.target)));
    }, listenerOptions);
    root.addEventListener("change", (event) => {
      const form = event.target.closest("[data-craft-form]");
      if (!form || this.busy) return;
      if (event.target.matches("[data-craft-actor]")) {
        void this.run(async () => {
          this.filter.actorId = event.target.value;
          await this.reload();
          if (this.recipe) await this.refreshQuote();
        });
      }
      if (form.dataset.craftForm === "search" && event.target.name === "profileId") {
        void this.run(() => this.submit("search",new FormData(form)));
      }
      if (form.dataset.craftForm === "search" && event.target.name === "browseRecipe") {
        const recipe = this.catalog.recipes.find((row) => keyOf(row) === event.target.value);
        if (recipe) void this.run(() => this.chooseRecipe(recipe));
      }
      if (form.dataset.craftForm === "conditions") {
        const data = new FormData(form);
        if (event.target.name === "recipeKey") void this.run(() => this.calculate(data));
        else this.updateConditions(data);
      }
      if (form.dataset.craftForm === "editor" && event.target.name === "showRule") {
        this.editor = structuredClone(this.catalog.profiles.find((row) => row.id === event.target.value) ?? newRule());
        void this.paint();
      }
    }, listenerOptions);
    root.addEventListener("click", (event) => {
      const button = event.target.closest("[data-craft-action]");
      if (button) void this.run(() => this.action(button, root));
    }, listenerOptions);
    root.addEventListener("toggle", (event) => {
      if (!event.target.matches?.("[data-craft-browse]")) return;
      this.browseOpen = event.target.open;
      if (this.browseOpen && !this.browsing) void this.run(async () => {
        this.browsing = true;
        await this.reload();
      });
    }, {...listenerOptions,capture:true});
    root.addEventListener("dragover", (event) => {
      const zone = event.target.closest("[data-craft-drop]");
      if (!zone || !Array.from(event.dataTransfer?.types ?? []).some((type) => ["text/plain","application/json"].includes(type))) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      zone.classList.add("is-dragover");
    }, listenerOptions);
    root.addEventListener("dragleave", (event) => {
      const zone = event.target.closest("[data-craft-drop]");
      if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove("is-dragover");
    }, listenerOptions);
    root.addEventListener("drop", (event) => {
      const zone = event.target.closest("[data-craft-drop]");
      if (!zone) return;
      event.preventDefault();
      event.stopPropagation();
      zone.classList.remove("is-dragover");
      void this.run(async () => {
        const item = await readCraftDropItem(event);
        const dropped = await this.api.getCraftDropRecipes(item);
        await this.chooseRecipe(dropped.recipes[0],dropped);
      });
    }, listenerOptions);
    await this.run(async () => {
      await this.reload();
      if (this.recipe && this.intent) await this.refreshQuote();
    });
  }

  async reload() {
    const previous = this.catalog;
    this.catalog = await this.api.getCraftOrderOptions({...this.filter,includeRecipes:this.browsing});
    if (previous?.groupId && previous.groupId !== this.catalog.groupId) this.clearRecipe();
    if (previous?.actorId && previous.actorId !== this.catalog.actorId) {
      this.selection = {...this.selection,toolItemId:"",workshopId:""};
      this.quote = null;
      this.operationId = null;
      this.testQuote = null;
      if (this.step === "quote") this.showStep("conditions");
    }
    this.filter.actorId = this.catalog.actorId;
    if (!this.catalog.isGM) this.mode = "order";
    const activeId = this.recipe?.profileId;
    if (activeId && !this.catalog.profiles.some((profile) => profile.id === activeId)) this.clearRecipe();
    if (this.recipe) this.intent = this.orderIntent(this.recipe);
  }

  orderIntent(recipe) {
    const data = new FormData();
    for (const [key,value] of Object.entries(this.selection)) if (value != null) data.set(key,String(value));
    return readCraftOrderForm(data,{...this.catalog,recipe});
  }

  showStep(step) {
    this.step = step;
    this.focusNextStep = true;
  }

  clearRecipe() {
    this.step = "item";
    this.dropped = null;
    this.recipe = null;
    this.recipeKey = "";
    this.intent = null;
    this.quote = null;
    this.selection = {quantity:1,hoursPerDay:8};
    this.operationId = null;
  }

  async chooseRecipe(recipe, dropped = null) {
    this.clearRecipe();
    this.dropped = dropped;
    this.recipe = recipe;
    this.recipeKey = keyOf(recipe);
    this.browseOpen = false;
    this.intent = this.orderIntent(recipe);
    this.showStep("conditions");
    await this.refreshQuote();
  }

  async run(action) {
    if (this.busy) return;
    this.busy = true;
    this.error = "";
    this.message = "";
    const root = this.root;
    root?.setAttribute("aria-busy","true");
    try { await action(); }
    catch (error) { this.error = error.message; }
    finally {
      this.busy = false;
      root?.removeAttribute("aria-busy");
    }
    await this.paint();
  }

  async refreshQuote() {
    if (!this.intent) return;
    try {
      const quote = await this.api.getCraftOrderQuote(this.intent);
      if (quote.signature !== this.quote?.signature) this.operationId = null;
      this.quote = quote;
    } catch (error) {
      if (this.step === "quote") this.showStep("conditions");
      throw error;
    }
  }

  updateConditions(data) {
    if (this.step !== "conditions" || !this.recipe) return;
    const key = field(data,"recipeKey");
    const recipe = this.dropped?.recipes.find((entry) => keyOf(entry) === key) ?? this.recipe;
    const intent = readCraftOrderForm(data,{...this.catalog,recipe});
    if (recipe !== this.recipe) {
      intent.toolItemId = "";
      intent.materialId = "";
      this.quote = null;
      this.operationId = null;
    }
    this.recipe = recipe;
    this.recipeKey = keyOf(recipe);
    this.intent = this.selection = intent;
  }

  async calculate(data) {
    this.updateConditions(data);
    await this.refreshQuote();
  }

  async submit(kind, data) {
    if (kind === "search") {
      this.filter = {...this.filter,profileId:field(data,"profileId"),search:field(data,"search")};
      this.browsing = true;
      this.browseOpen = true;
      await this.reload();
      return;
    }
    if (kind === "conditions" && this.step === "conditions" && this.recipe) {
      await this.calculate(data);
      this.showStep("quote");
      return;
    }
    if (kind === "order") {
      if (this.step !== "quote" || !this.quote || this.quote.errors.length || !this.intent || this.recipe?.mode !== "queue") return;
      this.operationId ??= globalThis.crypto.randomUUID();
      await this.api.mutateCraftOrder("queue",{...this.intent,signature:this.quote.signature},{operationId:this.operationId});
      this.operationId = null;
      this.message = "Заказ поставлен в очередь.";
      await this.reload();
      await this.refreshQuote();
      return;
    }
    if (kind === "editor") {
      this.editor = readCraftRuleForm(data,this.editor);
      const saved = await this.api.mutateCraftRules("save",{profile:this.editor,expectedRevision:this.editor.revision});
      this.editor = saved;
      this.testQuote = null;
      await this.reload();
      await this.refreshQuote();
      this.message = "Правило сохранено.";
      return;
    }
    if (kind === "access") {
      const workshopId = field(data,"workshopId");
      const revoke = selected(data,"revoke");
      await this.api.mutateCraftRules("access",{
        groupId:this.catalog.groupId,actorId:this.catalog.actorId,workshopId,
        label:field(data,"label"),type:field(data,"type"),rank:numeric(data,"rank",0),
        blueprints:list(field(data,"blueprints")),revoke
      });
      await this.reload();
      this.message = revoke ? "Доступ отозван." : "Доступ подтверждён.";
    }
  }

  async action(button, root) {
    const action = button.dataset.craftAction;
    const editorForm = root.querySelector("[data-craft-form='editor']");
    if (["add-bonus","remove-bonus","duplicate","try-rule","archive"].includes(action) && editorForm) {
      this.editor = readCraftRuleForm(new FormData(editorForm),this.editor);
    }
    if (action === "order" || action === "rules") {
      this.mode = action;
      if (action === "rules") this.editor ??= structuredClone(this.catalog.profiles[0] ?? newRule());
      return;
    }
    if (action === "clear-recipe") {
      this.clearRecipe();
      this.showStep("item");
    }
    if (action === "edit-conditions" && this.step === "quote") this.showStep("conditions");
    if (action === "new-rule") this.editor = newRule();
    if (action === "duplicate") this.editor = {...this.editor,id:"",revision:0,label:this.editor.label + " · копия"};
    if (action === "add-bonus") this.editor.bonuses.push({id:"bonus-" + globalThis.crypto.randomUUID().slice(0,8),label:"Новый бонус",operation:"add",source:"constant",value:1,table:[]});
    if (action === "remove-bonus") this.editor.bonuses.splice(Number(button.dataset.index),1);
    if (action === "archive") {
      await this.api.mutateCraftRules("archive",{profileId:this.editor.id,expectedRevision:this.editor.revision});
      await this.reload();
      this.editor = structuredClone(this.catalog.profiles[0] ?? newRule());
      this.message = "Правило отправлено в архив.";
    }
    if (action === "try-rule") {
      if (!this.intent) throw new Error("Выберите рецепт и персонажа в разделе «Новый заказ».");
      this.testQuote = await this.api.getCraftOrderQuote({...this.intent,profileId:this.editor.id},this.editor);
    }
    if (["pause","resume","cancel"].includes(action)) {
      const order = this.catalog.orders.find((entry) => entry.id === button.dataset.projectId);
      if (!order) return;
      const operationId = button.dataset.operationId || (button.dataset.operationId = globalThis.crypto.randomUUID());
      await this.api.mutateCraftOrder(action,{groupId:this.catalog.groupId,actorId:this.catalog.actorId,projectId:order.id},{operationId});
      await this.reload();
      await this.refreshQuote();
    }
    if (action === "alchemy" && this.step === "quote" && this.recipe?.mode === "alchemy") {
      await this.api.openAlchemyCraftingApp({actorId:this.catalog.actorId});
    }
  }

  quoteView(quote) {
    if (!quote) return null;
    const materials = new Map(quote.materialChoices.map(({id,name}) => [id,name]));
    const hasCosts = quote.availability.rows.length > 0 || !!quote.cost.currencyCopper
      || !!quote.experienceCost || !!quote.entry.costs?.length;
    return {
      label:quote.entry.name, profile:quote.profile.label, errors:quote.errors,
      sufficient:!quote.errors.length, canQueue:quote.profile.mode === "queue" && !quote.errors.length,
      alchemy:quote.profile.mode === "alchemy",
      delivered:quote.outputs[0].quantity,
      rate:format(quote.rate.dailyGold), perHour:format(quote.rate.hourlyGold),
      target:format(quote.targetGold), hours:format(quote.workMinutes / 60),
      toolRank:quote.tool?.rank ?? "—", requiredRank:Math.max(0,quote.toolRank),
      rows:quote.rate.breakdown.map(({label,value,operation}) => ({
        label,value:format(value),prefix:({add:"+",multiply:"×",goal:"Цель ×"})[operation] ?? ""
      })),
      resources:quote.availability.rows.map((row) => ({
        label:row.name ?? materials.get(row.sourceId) ?? row.sourceId, required:format(row.required),
        available:format(row.available), sufficient:row.sufficient
      })),
      gold:quote.cost.currencyCopper ? format(quote.cost.currencyCopper / 100) : "",
      estimateCosts:(quote.entry.costs ?? []).map((row) => ({label:row.label,gold:format(row.gold * quote.outputs[0].orderedQuantity)})),
      note:quote.entry.note,
      experience:quote.experienceCost ? format(quote.experienceCost) : "",
      metalLb:quote.cost.predominantMaterialLb ? format(quote.cost.predominantMaterialLb) : "",
      rawLb:quote.cost.baseRawWeightLb ? format(quote.cost.baseRawWeightLb) : "",
      sourceMaterialLb:quote.cost.sourceMaterialWeightLb ? format(quote.cost.sourceMaterialWeightLb) : "",
      hasCosts, hasSummary:hasCosts || quote.errors.length > 0
    };
  }

  async paint() {
    const root = this.root;
    const signal = this.signal;
    if (!root || signal?.aborted) return;
    const render = globalThis.foundry?.applications?.handlebars?.renderTemplate ?? globalThis.renderTemplate;
    if (!render) return;
    const c = this.catalog;
    if (!c) {
      root.textContent = this.error || "Загрузка крафта…";
      return;
    }
    const s = this.selection;
    const editor = this.editor ?? newRule();
    const html = await render(TEMPLATE,{
      isGM:c.isGM, canOrder:c.crafters.length > 0, rulesMode:this.mode === "rules", error:this.error, message:this.message,
      actors:options(c.crafters.map(({id,name}) => [id,name]),c.actorId),search:this.filter.search,
      profiles:options([["","Все типы"],...c.profiles.map(({id,label}) => [id,label])],this.filter.profileId),
      recipes:options(c.recipes.map((entry) => [keyOf(entry),entry.label + " · " + entry.profileLabel]),this.recipeKey),
      hiddenResults:c.resultCount > c.recipes.length, quantity:s.quantity, hours:s.hoursPerDay,
      browseOpen:this.browseOpen, recipeKey:this.recipeKey,
      step:this.step, chooseItem:this.step === "item", configureOrder:this.step === "conditions", reviewOrder:this.step === "quote",
      showActor:c.crafters.length > 1, actorName:c.crafters.find((row)=>row.id===c.actorId)?.name,
      cardName:this.dropped?.label ?? this.recipe?.label, cardImage:this.dropped?.img,
      activeProfile:this.recipe?.profileLabel, isQueue:this.recipe?.mode === "queue",
      selectionOptions:options((this.dropped?.recipes ?? []).map((row)=>[keyOf(row),row.profileLabel]),this.recipeKey),
      alternativeRecipes:this.dropped?.recipes.length > 1,
      needsWorkshop:c.workshops.length > 0, needsTool:(this.quote?.toolChoices.length ?? 0) > 0,
      materialsSelectable:(this.quote?.materialChoices.length ?? 0) > 1,
      workshops:options(c.workshops.map((row)=>[row.id,row.label + " · ранг " + row.rank]),s.workshopId),
      confirmedWorkshops:c.workshops.map((row)=>({...row,blueprintList:(row.blueprints ?? []).join(", ")})),
      tools:options((this.quote?.toolChoices ?? []).map((row)=>[row.itemId,row.name + " · ранг " + row.rank]),s.toolItemId),
      materials:options((this.quote?.materialChoices ?? []).map((row)=>[row.id,row.name]),s.materialId),
      quote:this.step === "quote" ? this.quoteView(this.quote) : null,
      testQuote:this.quoteView(this.testQuote),orders:c.orders,
      editor, saved:editor.revision > 0,
      ruleOptions:options(c.profiles.map(({id,label})=>[id,label]),editor.id),
      sourceOptions:options([["gear","Снаряжение"],["magicItem","Магические предметы"],["repair","Починка"],["reference","Таблица расчёта"]],editor.match.sourceType),
      modeOptions:options([["queue","Очередь"],["preview","Только расчёт"],["alchemy","Алхимия"]],editor.mode),
      units:options([["day","Рабочий день"],["hour","Час"]],editor.rate.unit),
      costs:options([["materials","По весу и цене"],["sourceMaterial","Материал усовершенствования"],["fixed","По списку материалов"],["gold","Монеты"],["none","Без базового расхода"]],editor.cost.kind),
      goals:options([["price","Цена предмета"],["fixed","Заданное число"],["rarity","Таблица редкости"]],editor.goal.kind),
      toolModes:options([["recipe","По рецепту"],["none","Без инструмента"],["fixed","Заданное семейство"]],editor.requirements.tool),
      categories:editor.match.categories.join(", "), ids:editor.match.ids.join(", "), excludes:editor.match.excludeCategories.join(", "),
      ingredients:(editor.cost.ingredients ?? []).map(({materialId,quantity})=>materialId + ":" + quantity).join(", "),
      substituteIds:(editor.cost.substituteIds ?? []).join(", "),
      ranks, rarityRows:rarities.map(([key,label])=>({key,label,...editor.goal.rarities?.[key]})),
      bonuses:editor.bonuses.map((row,index)=>({...row,index,tableText:(row.table ?? []).join(", "),
        operations:options([["add","Прибавить к ставке"],["multiply","Умножить ставку"],["goal","Умножить цель"]],row.operation),
        sources:options([["constant","Число"],["toolRank","Ранг инструмента"],["workshopRank","Ранг мастерской"],["classLevel","Уровень класса"]],row.source),
        round:options([["no","Без округления"],["yes","Вниз"]],row.roundDown ? "yes":"no"),
        proficiency:options([["no","Без ограничения"],["yes","Требуется"]],row.itemProficiency ? "yes":"no")
      }))
    });
    if (this.root !== root || signal?.aborted) return;
    const method = 'select[name="recipeKey"]';
    const methodHadFocus = root.querySelector(method) === root.ownerDocument?.activeElement;
    root.innerHTML = html;
    if (this.focusNextStep) {
      this.focusNextStep = false;
      root.querySelector("[data-craft-current]")?.focus();
    } else if (methodHadFocus) {
      root.querySelector(method)?.focus();
    }
  }
}
