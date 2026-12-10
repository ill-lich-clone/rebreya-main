const icons = "modules/rebreya-main/templates/icons/";

const materials = [
  {id:"expedition-scrap", name:"Металлолом", weight:1, icon:"Materials/Железо.webp"},
  {id:"expedition-rubber", name:"Резина", weight:0.5, icon:"Materials/Кожа.webp"},
  {id:"expedition-plate", name:"Пластина", weight:0.75, icon:"Materials/Сталь.webp"},
  {id:"expedition-bolts", name:"Болты", weight:0.125, icon:"Goods/Стальной болт.webp"},
  {id:"expedition-patch", name:"Ремонтная заплата", weight:0.25, icon:"Materials/Ткань.webp"},
  {id:"expedition-traction", name:"Настил под колёса", weight:2, icon:"Materials/Дерево.webp"},
  {id:"expedition-crate", name:"Грузовой ящик", weight:2, icon:"Goods/Ящик, деревянный.webp"}
];

export function addExpeditionMaterials(catalog) {
  const rows = Array.isArray(catalog) ? catalog : [];
  const ids = new Set(rows.map(row => row?.id));
  return [...rows,...materials.filter(row => !ids.has(row.id)).map(({icon,...row}) => ({
    ...row,type:"Экспедиция",priceGold:0,img:icons + icon
  }))];
}
