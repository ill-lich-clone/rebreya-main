import {recipes,byId} from "../data/expedition-recipes.js?v=1.6.47";
import {usableStock,stationReady,progressCost,installed,slots} from "./expedition-assembly.js?v=1.6.47";
const producers=new Map(recipes.map(r=>[r.output,r]));

// One private stock ledger for all sibling branches, including batch surplus.
export function plan(view,id,item=null,count=1){
  const target=byId.get(id);
  if(!target||item&&item.recipe!==id||!Number.isSafeInteger(count)||count<1)throw Error("Проверьте цель сборки");
  const stock=usableStock(view.assembly,view.stock);
  const required={},missing={},stations=new Set();
  let energy=0;
  function visit(key,name,total,root=false){
    const used=root?0:Math.min(stock[key]??0,total);
    const needed=total-used;
    const node={key,name,total,used,needed,children:[]};
    if(!root)stock[key]=(stock[key]??0)-used;
    const recipe=producers.get(key);
    if(!recipe){
      required[key]=(required[key]??0)+total;
      missing[key]=(missing[key]??0)+needed;
      return node;
    }
    if(!needed)return node;
    const batches=root?count:Math.ceil(needed/recipe.quantity);
    if(root&&item&&installed(item)===slots(recipe)){
      const children=recipe.needs.map(([key,name,total])=>({key,name,total,used:total,needed:0,children:[]}));
      return {...node,used:1,needed:0,children};
    }
    energy+=root&&item?progressCost(recipe,installed(item),slots(recipe)):recipe.energy*batches;
    if(recipe.station&&!stations.has(recipe.station)){
      stations.add(recipe.station);
      if(!stationReady(view.assembly,view.stock,recipe.station)){
        const s=byId.get(recipe.station);
        node.children.push({...visit(s.output,s.name,1),station:true});
      }
    }
    for(const [part,label,n] of recipe.needs){
      const built=root&&item?item.parts[part]??0:0;
      const child=visit(part,label,n*batches-built);
      child.total+=built;
      child.used+=built;
      node.children.push(child);
    }
    if(!root)stock[key]+=batches*recipe.quantity-needed;
    return node;
  }
  const tree=visit(target.output,target.name,target.quantity*count,true);
  return {tree,energy,required,missing};
}
