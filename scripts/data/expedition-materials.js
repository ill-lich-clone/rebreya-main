import {raw,recipes} from "./expedition-recipes.js?v=1.6.47";

export function addExpeditionMaterials(catalog) {
  const rows = Array.isArray(catalog) ? catalog : [];
  const ids = new Set(rows.map(item=>item.id));
  const additions=[
    ...raw.filter(item=>item.id.startsWith("expedition-")),
    ...recipes.filter(r=>!r.gearId).map(({output:id,name,img,weight})=>({id,name,img,weight})),
    {id:"expedition-traction",name:"Настил под колёса",weight:1,img:"modules/rebreya-main/templates/icons/Materials/Дерево.webp"}
  ];
  return [...rows,...additions.filter(item=>!ids.has(item.id)).map(item=>({...item,type:"Экспедиция",priceGold:0}))];
}
