import { MODULE_ID } from "../constants.js";
import { isActiveGmClient } from "../infrastructure/foundry/active-gm.js";
import { WorldMutationCoordinator } from "./world-mutation-coordinator.js";

const PENDING = "expeditionCraftPending";
const ENERGY = "expeditionCraftEnergy";
const FORTIFICATIONS = "expeditionFortifications";
const flagPath = key => `flags.${MODULE_ID}.${key}`;

import {recipes,raw,byId,quote,gearOutputs} from "../data/expedition-recipes.js?v=1.6.47";
import {empty,assemble,stationReady,vehicleEffects} from "../engine/expedition-assembly.js?v=1.6.47";
const PROJECTS="expeditionAssembly";
import {readInventoryItemQuantity} from "../data/inventory-material-quantity.js?v=1.4.377";
const resources=new Set([...raw.map(x=>x.id),...recipes.filter(x=>!x.gearId).map(x=>x.output)]);
const ingredientsOf=map=>Object.entries(map).map(([materialId,quantity])=>({materialId,quantity}));
const message="Состав группы или сборка изменились. Обновите доску.";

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

  vehicleEffects(groupId){
    requireGM();
    const group=game.actors.get(groupId);
    if(group?.type!=="group"||group.getFlag(MODULE_ID,PENDING))return vehicleEffects(null);
    return vehicleEffects(group.getFlag(MODULE_ID,PROJECTS));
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

  visibleContext(groupId){
    const ctx=this.api.getGroupContext(game.user.isGM?{groupActorId:groupId}:{});
    if(!groupId||ctx?.groupActor?.id!==groupId||(!game.user.isGM&&
      !ctx.members.some(a=>a.type==="character"&&(game.user.character?.id===a.id||a.testUserPermission?.(game.user,"OWNER")))))
      throw Error("Нет доступа к этой группе.");
    return ctx;
  }

  async #readStock(groupId,ids){
    const availability=await this.api.inventoryService.getCraftResourceAvailability({
      groupId,ingredients:[...new Set(ids)].map(materialId=>({materialId,quantity:1}))
    });
    return Object.fromEntries((availability.rows??[]).map(row=>[row.sourceId,row.available]));
  }

  async board(groupId){
    const {groupActor,members}=this.visibleContext(groupId);
    const stock={};
    for(const item of groupActor.items?.values?.()??[]){
      const flags=item.flags?.[MODULE_ID];
      const gearKey=flags&&gearOutputs.get(flags.gearId??flags.sourceId);
      if(gearKey&&(flags.sourceType==="gear"||(!flags.sourceType&&flags.gearId))){
        stock[gearKey]=(stock[gearKey]??0)+readInventoryItemQuantity(item.toObject?.()??item);
        continue;
      }
      if(!flags||!/^material(s)?$|^материал(ы)?$/iu.test(String(flags.sourceType??"material").trim()))continue;
      const keys=new Set([flags.sourceId,flags.materialId,flags.predominantMaterialId].filter(k=>resources.has(k)));
      if(!keys.size)continue;
      const n=readInventoryItemQuantity(item.toObject?.()??item);
      for(const key of keys)stock[key]=Number(((stock[key]??0)+n).toFixed(12));
    }
    const editable=isActiveGmClient(game);
    const view=editable?this.snapshot(groupId):{groupName:groupActor.name,members:[],pending:null};
    return {...view,groupId,stock,editable,memberIds:members.map(m=>m.id),
      assembly:structuredClone({...empty(),...groupActor.getFlag(MODULE_ID,PROJECTS)})};
  }

  async #prepare(groupActor,actorId,request){
    const {recipeId,groupId,action="craft",count=1,revision}=request;
    const recipe=byId.get(recipeId);
    if(!recipe)throw Error("Рецепт недоступен.");
    const current={...empty(),...groupActor.getFlag(MODULE_ID,PROJECTS)};
    if(revision!==undefined&&revision!==current.revision)throw Error(message);
    const producing=action==="fill"||action==="craft";
    let available={};
    if(producing&&(recipe.station||recipe.tier>=4)){
      available=await this.#readStock(groupId,[...recipe.needs.map(([id])=>id),"expedition-"+recipe.station]);
      if(!stationReady(current,available,recipe.station))throw Error("Нужна станция «"+byId.get(recipe.station).name+"».");
      if(action==="craft")for(const [key,,n] of quote(recipe,count).needs)
        if(!(available[key]>=n))throw Error("На складе группы не хватает материалов.");
    }
    const plan=assemble(current,recipe,request,available,()=>foundry.utils.randomID());
    const ingredients=ingredientsOf(plan.inputs);
    const outputs=Object.entries(plan.outputs).map(([sourceId,quantity])=>recipe.gearId?{sourceType:"gear",sourceId:recipe.gearId,quantity}:{sourceType:"material",sourceId,quantity});
    const inventory=this.api.inventoryService;
    if(ingredients.length&&!(await inventory.getCraftResourceAvailability({groupId,ingredients})).sufficient)
      throw Error("На складе группы не хватает материалов.");
    for(const row of outputs)await inventory.buildLootgenItemData(row);
    const ctx=this.#context(groupId);
    if(!ctx.members.some(a=>a.id===actorId)||(groupActor.getFlag(MODULE_ID,PROJECTS)?.revision??0)!==current.revision)
      throw Error(message);
    const assembly=recipe.tier>=4?plan.state:{revision:plan.state.revision};
    return {id:"expedition-craft:"+foundry.utils.randomID(),actorId,name:recipe.name,energy:plan.energy,outputs,ingredients,assembly,itemId:plan.itemId??null,station:producing?recipe.station:null};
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

  craft(request) {
    const {groupId,actorId,resume=false}=request;
    return this.#queue.run("expedition-craft", async () => {
      const {groupActor,members} = this.#context(groupId);
      let order = groupActor.getFlag(MODULE_ID,PENDING);
      if (Boolean(order) !== resume) throw Error(order ? "Сначала завершите начатый рецепт." : "Нет незавершённого рецепта.");
      const stock = this.api.inventoryService;
      const actor = resume ? game.actors.get(order.actorId) : members.find(member => member.id === actorId);
      if (!actor) throw Error("Выберите участника группы. Если ремесленник удалён, сначала восстановите его.");
      if (!order) {
        order=await this.#prepare(groupActor,actorId,request);
        requireGM();
        await write(groupActor,{[flagPath(PENDING)]:order});
      }

      return this.api.runInventoryMutation(async () => {
        requireGM();
        const origin = order.camp && game.scenes.get(order.camp.sceneId);
        if (order.camp && !origin) throw Error("Восстановите сцену, где группа начала укреплять стоянку.");
        try {
          if(order.ingredients.length)await stock.reserveCraftResourcesOnce({projectId:order.id,ingredients:order.ingredients},`${order.id}:materials`,{groupId,beforeReservation:()=>{
            requireGM();
            if(!order.station)return;
            const state={...empty(),...groupActor.getFlag(MODULE_ID,PROJECTS)};
            const id="expedition-"+order.station;
            const hasStation=Array.from(groupActor.items?.values?.()??[]).some(item=>{
              const flags=item.flags?.[MODULE_ID];
              return (flags?.sourceId===id||flags?.materialId===id)&&readInventoryItemQuantity(item.toObject?.()??item)>=1;
            });
            if(!hasStation&&!stationReady(state,{},order.station))
              throw Object.assign(Error("Отсутствует станция «"+byId.get(order.station).name+"»."),{code:"craft-stock-shortage"});
          }});
        } catch (error) {
          if (error.code !== "craft-stock-shortage") throw error;
          requireGM();
          await write(groupActor,{[flagPath(`-=${PENDING}`)]:null});
          throw Error("На складе группы не хватает материалов.");
        }
        requireGM();
        if(order.assembly){
          const stored=groupActor.getFlag(MODULE_ID,PROJECTS)?.revision??0;
          if(stored!==order.assembly.revision-1&&stored!==order.assembly.revision)throw Error(message);
          if(stored!==order.assembly.revision){
            const patch=Object.fromEntries(Object.entries(order.assembly).map(([key,value])=>[flagPath(PROJECTS+"."+key),value]));
            await write(groupActor,patch);
          }
          for(const [index,row] of order.outputs.entries()){
            requireGM();
            await stock.addLootgenRowToInventoryOnce(row,order.id+(index?":output:"+index:":output"),{groupActorId:groupId});
          }
        }
        else if (order.output) await stock.addLootgenRowToInventoryOnce(order.output,`${order.id}:output`,{groupActorId:groupId});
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
        return {name:order.name,energy:order.energy,itemId:order.itemId};
      },{actorIdsFromResult:() => [groupId,actor.id]});
    });
  }
}
