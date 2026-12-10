import { MODULE_ID } from "../constants.js";
import { isActiveGmClient } from "../infrastructure/foundry/active-gm.js";
import { WorldMutationCoordinator } from "./world-mutation-coordinator.js";

const PENDING = "expeditionCraftPending";
const ENERGY = "expeditionCraftEnergy";
const FORTIFICATIONS = "expeditionFortifications";
const flagPath = key => `flags.${MODULE_ID}.${key}`;

const recipes = [
  {id:"plate", name:"Пластина", needs:[["expedition-scrap","Металлолом",2]], output:"expedition-plate", quantity:1, energy:2},
  {id:"bolts", name:"Болты", needs:[["expedition-plate","Пластина",1]], output:"expedition-bolts", quantity:4, energy:1},
  {id:"patch", name:"Ремонтная заплата", needs:[["expedition-rubber","Резина",1],["tkan","Ткань",1]], output:"expedition-patch", quantity:1, energy:1},
  {id:"crate", name:"Грузовой ящик", needs:[["derevo","Дерево",2],["expedition-bolts","Болты",2]], output:"expedition-crate", quantity:1, energy:2}
];

function requireGM() {
  if (!isActiveGmClient(globalThis.game)) throw Error("Книгой рецептов управляет активный ГМ.");
}

function readEnergy(actor) {
  const energy = actor.getFlag(MODULE_ID,ENERGY) ?? {};
  return {spent:energy.spent ?? 0,limit:energy.limit ?? 16,receipts:energy.receipts ?? {}};
}

async function write(document, patch) {
  if (!(await document.update(patch))) throw Error("Не удалось сохранить крафт экспедиции.");
}

export class ExpeditionCraftingService {
  #queue = new WorldMutationCoordinator();

  constructor(api) {
    this.api = api;
  }

  #context(groupId) {
    requireGM();
    const context = this.api.getGroupContext({groupActorId:groupId});
    if (!groupId || context?.groupActor?.id !== groupId) throw Error("Выберите группу экспедиции.");
    return {...context,members:context.members.filter(actor => actor.type === "character")};
  }

  snapshot(groupId) {
    const {groupActor,members} = this.#context(groupId);
    return {
      groupName:groupActor.name,
      members:members.map(actor => {
        const {spent,limit} = readEnergy(actor);
        return {id:actor.id,name:actor.name,spent,limit};
      }),
      recipes:structuredClone(recipes),
      pending:groupActor.getFlag(MODULE_ID,PENDING) ?? null
    };
  }

  updateEnergy({groupId,actorId,limit,reset = false}) {
    return this.#queue.run("expedition-craft", async () => {
      const {groupActor,members} = this.#context(groupId);
      const actor = members.find(member => member.id === actorId);
      if (!actor) throw Error("Выберите участника группы.");
      if (groupActor.getFlag(MODULE_ID,PENDING)) throw Error("Сначала завершите начатый рецепт.");
      if (reset) return write(actor,{[flagPath(`${ENERGY}.spent`)]:0});
      if (!Number.isSafeInteger(limit) || limit < 1) throw Error("Введите целую положительную норму энергии.");
      return write(actor,{[flagPath(`${ENERGY}.limit`)]:limit});
    });
  }

  craft({groupId,actorId,recipeId,resume = false}) {
    return this.#queue.run("expedition-craft", async () => {
      const {groupActor,members} = this.#context(groupId);
      let order = groupActor.getFlag(MODULE_ID,PENDING);
      if (Boolean(order) !== resume) throw Error(order ? "Сначала завершите начатый рецепт." : "Нет незавершённого рецепта.");
      const stock = this.api.inventoryService;
      const actor = resume ? game.actors.get(order.actorId) : members.find(member => member.id === actorId);
      if (!actor) throw Error("Выберите участника группы. Если ремесленник удалён, сначала восстановите его.");
      if (!order) {
        const recipe = recipes.find(entry => entry.id === recipeId);
        if (!recipe) throw Error("Рецепт недоступен.");
        const output = {sourceType:"material",sourceId:recipe.output,quantity:recipe.quantity};
        order = {id:`expedition-craft:${foundry.utils.randomID()}`,actorId,name:recipe.name,energy:recipe.energy,output,
          ingredients:recipe.needs.map(([materialId,,quantity]) => ({materialId,quantity}))};
        if (!(await stock.getCraftResourceAvailability({groupId,ingredients:order.ingredients})).sufficient)
          throw Error("На складе группы не хватает материалов.");
        await stock.buildLootgenItemData(output);
        requireGM();
        await write(groupActor,{[flagPath(PENDING)]:order});
      }

      return this.api.runInventoryMutation(async () => {
        requireGM();
        const origin = order.camp && game.scenes.get(order.camp.sceneId);
        if (order.camp && !origin) throw Error("Восстановите сцену, где группа начала укреплять стоянку.");
        try {
          await stock.reserveCraftResourcesOnce({projectId:order.id,ingredients:order.ingredients},`${order.id}:materials`,{groupId});
        } catch (error) {
          if (error.code !== "craft-stock-shortage") throw error;
          requireGM();
          await write(groupActor,{[flagPath(`-=${PENDING}`)]:null});
          throw Error("На складе группы не хватает материалов.");
        }
        requireGM();
        if (order.output) await stock.addLootgenRowToInventoryOnce(order.output,`${order.id}:output`,{groupActorId:groupId});
        else if (order.camp && origin.getFlag(MODULE_ID,FORTIFICATIONS)?.[groupId]?.[order.camp.cell] !== order.id) {
          await write(origin,{[flagPath(`${FORTIFICATIONS}.${groupId}.${order.camp.cell}`)]:order.id});
        }
        requireGM();
        const {spent,receipts} = readEnergy(actor);
        if (receipts[groupId] !== order.id) {
          await write(actor,{
            [flagPath(`${ENERGY}.spent`)]:spent + order.energy,
            [flagPath(`${ENERGY}.receipts.${groupId}`)]:order.id
          });
        }
        requireGM();
        await write(groupActor,{[flagPath(`-=${PENDING}`)]:null});
        return {name:order.name,energy:order.energy};
      },{actorIdsFromResult:() => [groupId,actor.id]});
    });
  }
}
