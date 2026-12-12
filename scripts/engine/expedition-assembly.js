import {byId,stations,quote,upgrades} from "../data/expedition-recipes.js?v=1.6.47";

export const empty=()=>({revision:0,active:null,items:[]});
export const slots=r=>r.needs.reduce((sum,[,,n])=>sum+n,0);
export const installed=item=>Object.values(item.parts).reduce((s,n)=>s+n,0);
export const complete=item=>installed(item)===slots(byId.get(item.recipe));
export function vehicleEffects(state){
  const car=state?.active&&state.items?.find(item=>item.id===state.active&&item.recipe==="car"&&complete(item));
  const mounted=id=>Number(Boolean(car&&car.stations?.includes(id)));
  return {sight:mounted("lookout"),speed:mounted("drive"),offroad:mounted("offroad"),economy:mounted("economy")};
}
export function stationReady(state,stock,id){
  return !id || stock["expedition-"+id]>=1 ||
    state.items.some(item=>item.id===state.active && item.stations.includes(id));
}
const check=(ok,message="Сборка изменилась. Обновите карточку.")=>{if(!ok)throw Error(message);};
function add(target,key,n){
  if(n>0)target[key]=(target[key]??0)+n;
}
export function usableStock(state,stock){
  const result={...stock};
  const counts=new Map();
  for(const x of state.items){
    if(x.parent||x.recipe==="car"||!complete(x))continue;
    const id=byId.get(x.recipe).output;
    counts.set(id,(counts.get(id)??0)+1);
  }
  for(const [key] of byId.get("car").needs)result[key]=Math.min(result[key]??0,counts.get(key)??0);
  return result;
}
export function progressCost(recipe,from,to){
  const total=slots(recipe);
  return Math.ceil(recipe.energy*to/total)-Math.ceil(recipe.energy*from/total);
}

export function assemble(previous,r,options,stock,randomId){
  const {action="craft",count=1,itemId,station,childId,chosen=[]}=options;
  const inputs={},outputs={};
  const state={...previous,revision:previous.revision+1};
  const result={state,inputs,outputs,energy:0};
  if(action==="craft"&&r.tier<4){
    const batch=quote(r,count);
    for(const [key,,n] of batch.needs)add(inputs,key,n);
    add(outputs,r.output,batch.quantity);
    result.energy=batch.energy;
    return result;
  }
  check(r.tier>=4);
  state.items=structuredClone(previous.items);
  const items=state.items;
  const item=itemId?items.find(x=>x.id===itemId&&x.recipe===r.id&&!x.parent):null;
  if(itemId)check(item);
  if(["activate","equip","unequip"].includes(action)){
    check(item&&r.id==="car"&&(action==="unequip"||complete(item)));
    if(action==="activate")state.active=item.id;
    else{
      check(stations.includes(station)||upgrades.includes(station));
      const equip=action==="equip";
      check(item.stations.includes(station)!==equip);
      item.stations=equip?[...item.stations,station]:item.stations.filter(x=>x!==station);
      add(equip?inputs:outputs,"expedition-"+station,1);
    }
    return result;
  }
  if(action==="break"||action==="remove"){
    check(item);
    if(complete(item))add(inputs,r.output,1);
    const children=items.filter(x=>x.parent===item.id);
    if(action==="remove"){
      const child=children.find(x=>x.id===childId);
      check(child);
      const key=byId.get(child.recipe).output;
      item.parts[key]--;
      child.parent=null;
      add(outputs,key,1);
    }else{
      for(const [key,n] of Object.entries(item.parts))add(outputs,key,n);
      for(const child of children)child.parent=null;
      state.items=items.filter(x=>x!==item);
    }
    if(state.active===item.id)state.active=null;
    if(action==="break")for(const id of item.stations)add(outputs,"expedition-"+id,1);
    return result;
  }
  check(action==="fill"||action==="craft");
  check(action==="fill"?count===1:!item);
  quote(r,count);
  check(Array.isArray(chosen)&&new Set(chosen).size===chosen.length);
  const selected=new Set(chosen);
  const available=new Map();
  if(r.id==="car"){
    for(const x of items){
      if(x.parent||x.recipe==="car"||!complete(x))continue;
      const key=byId.get(x.recipe).output;
      if(!available.has(key))available.set(key,[]);
      available.get(key).push(x);
    }
    // Pop oldest selected first, then oldest free.
    for(const list of available.values()){
      list.sort((a,b)=>Number(selected.has(b.id))-Number(selected.has(a.id)));
      list.reverse();
    }
  }
  for(let i=0;i<count;i++){
    const current=item??{id:randomId(),recipe:r.id,parts:{},stations:[],parent:null};
    const before=installed(current);
    for(const [key,,required] of r.needs){
      const missing=required-(current.parts[key]??0);
      let take=missing;
      if(action==="fill")take=Math.min(missing,Math.floor(stock[key]??0),r.id==="car"?(available.get(key)?.length??0):Infinity);
      if(take<=0)continue;
      if(r.id==="car"){
        for(let j=0;j<take;j++){
          const child=available.get(key)?.pop();
          check(child,"На складе нет свободного экземпляра узла.");
          child.parent=current.id;
          selected.delete(child.id);
        }
      }
      add(current.parts,key,take);
      add(inputs,key,take);
    }
    const after=installed(current);
    check(after>before,"Нет подходящих деталей на складе.");
    result.energy+=progressCost(r,before,after);
    if(complete(current))add(outputs,r.output,1);
    if(!item)items.push(current);
    if(count===1)result.itemId=current.id;
  }
  check(!selected.size,"Проверьте выбранные узлы.");
  return result;
}
