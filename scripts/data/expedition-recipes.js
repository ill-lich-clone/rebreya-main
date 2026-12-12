const icon = path => "modules/rebreya-main/templates/icons/" + path + ".webp";
export const raw = [
 ["expedition-scrap","Металлолом","Железо",1],["derevo","Дерево","Дерево",1],
 ["kamen","Камень","Камень",1],["tkan","Ткань","Ткань",1],
 ["expedition-rubber","Резина","Кожа",0.5],["med","Медь","Медь",1],
 ["steklo","Стекло","Стекло",1],["expedition-plastic","Пластик","Серебро",1],
 ["kozha","Кожа","Кожа",1]
].map(([id,name,image,weight])=>({id,name,img:icon("Materials/"+image),weight}));

const parts = new Map(raw.map(row=>[row.id.replace(/^expedition-/,""),row]));
export const recipes = [];
function recipe(id,name,quantity,energy,ingredients,image,station=null,tier=station?3:2,weight=null){
  const needs = Object.entries(ingredients).map(([key,n])=>{
    const item=parts.get(key);
    return [item.id,item.name,n];
  });
  const output="expedition-"+id;
  const img=icon(image.includes("/")?image:"Goods/"+image);
  const total=Object.entries(ingredients).reduce((sum,[key,n])=>sum+parts.get(key).weight*n,0);
  const mass=weight??(total-(["forge","furnace"].includes(station)?1:0))/quantity;
  parts.set(id,{id:output,name,img,weight:mass});
  recipes.push({id,name,output,quantity,energy,needs,img,station,tier,weight:mass});
}

recipe("plate","Пластина",1,2,{scrap:1},"Materials/Сталь",null,2,.75);
recipe("bolts","Болты",4,1,{plate:1},"Стальной болт",null,2,.125);
recipe("patch","Ремонтная заплатка",1,1,{rubber:1,tkan:1},"Materials/Ткань",null,2,.25);
recipe("crate","Грузовой ящик",1,2,{derevo:2,bolts:2},"Ящик, деревянный",null,2,1);
recipe("seal","Прокладка",4,1,{rubber:1,tkan:1},"Кольцо-печатка");
recipe("belt","Кожаный ремень",1,1,{kozha:1},"Materials/Кожа");
recipe("hose","Шланг",2,1,{rubber:1,tkan:1},"Верёвка пеньковая");
recipe("wire","Провод",2,1,{med:1,plastic:.5},"Materials/Медь");
recipe("filter","Фильтр",1,1,{tkan:1,scrap:.25},"Комплект целителя");
recipe("mount","Крепление",2,1,{plate:1,bolts:2},"Крюк-кошка");
recipe("bench","Верстак",1,4,{derevo:15,bolts:4},"Инструменты Деревянщика 0-й ранг",null,3);
recipe("furnace","Плавильня",1,6,{kamen:40,plate:2,bolts:4},"Materials/Астральный котёл",null,3);
recipe("forge","Горн",1,6,{kamen:20,plate:2,bolts:4},"Молот, кузнечный",null,3);
recipe("blank","Металлическая заготовка",1,4,{scrap:25,derevo:1},"Materials/Железо","furnace");
recipe("ingot","Слиток",1,2,{scrap:2,derevo:1},"Materials/Сталь","furnace");
recipe("panel","Стеклянная панель",1,2,{steklo:3,derevo:1},"Materials/Стекло","furnace");
recipe("gear","Шестерня",2,2,{ingot:1,derevo:1},"Лестничный механизм","forge");
recipe("bearing","Подшипник",2,2,{ingot:1,derevo:1},"Кольцо-печатка","forge");
recipe("spring","Пружина",2,2,{ingot:1,derevo:1},"Цепь","forge");
recipe("pump","Насос",1,3,{plate:1,bolts:2,seal:1},"Масло (фляга)","bench");
recipe("winding","Обмотка",1,2,{med:2,plastic:.5},"Верёвка, шёлковая","bench");
recipe("mech","Механизм",1,3,{gear:1,bearing:1,bolts:2},"Лестничный механизм","bench");
recipe("tyre","Покрышка",1,3,{rubber:15,tkan:1},"Materials/Кожа","bench");
recipe("seat","Сиденье",1,2,{kozha:1,tkan:1,derevo:1},"Механизированный рюкзак","bench");
recipe("battery","Аккумулятор",1,4,{scrap:2,med:1,plastic:1},"Фонарь, закрытый","bench");
recipe("engine","Двигатель",1,12,{blank:6,plate:4,bolts:6,gear:2,bearing:2,seal:2,pump:1,belt:1,filter:1,mech:1},"Паровой кузнечный молот","bench",4);
recipe("trans","Трансмиссия",1,8,{blank:3,plate:2,bolts:4,gear:3,bearing:2,mech:1},"Лестничный механизм","bench",4);
recipe("chassis","Ходовая часть",1,8,{plate:2,bolts:6,spring:4,bearing:2,mount:2},"Цепь","bench",4);
recipe("wheel","Колесо",1,2,{plate:1,tyre:1,bolts:2},"Телега","bench",4);
recipe("tank","Топливная система",1,6,{plate:2,bolts:3,hose:2,pump:1,filter:1,seal:1},"Бочка","bench",4);
recipe("electric","Электрика",1,6,{wire:4,winding:1,battery:1,bolts:2},"Фонарь, направленный","bench",4);
recipe("body","Кузов с рамой",1,16,{plate:16,bolts:12,mount:6,seat:4,panel:2,blank:20},"Ящик, деревянный","bench",4);
recipe("car","Автомобиль",1,8,{engine:1,trans:1,chassis:1,wheel:4,tank:1,electric:1,body:1},"Телега","bench",5);
function gear(category,id,gearId,name,ingredients,energy,station=null){
  recipe(id,name,1,energy,ingredients,name,station);
  Object.assign(recipes.at(-1),{gearId,category});
}
gear("camp","sack","meshok","Мешок",{tkan:1},1);
gear("camp","blanket","odeyalo","Одеяло",{tkan:3},2);
gear("camp","sleepingBag","spal-nik","Спальник",{tkan:5,kozha:2},4);
gear("camp","backpack","ryukzak","Рюкзак",{tkan:2,kozha:2,belt:1,bolts:2},4);
gear("camp","tent","palatka-dvukhmestnaya","Палатка, двухместная",{tkan:8,derevo:8,belt:2,mount:4},8);
gear("supplies","waterskin","burdyuk","Бурдюк",{kozha:2,tkan:1},2);
gear("supplies","bucket","vedro","Ведро",{plate:2,bolts:2},2);
gear("supplies","canister","metallicheskaya-kanistra","Металлическая канистра",{plate:4,bolts:2,seal:1},3);
gear("supplies","fishing","komplekt-dlya-rybalki","Комплект для рыбалки",{derevo:2,tkan:1,wire:1,bolts:1},3);
gear("supplies","barrel","bochka","Бочка",{derevo:30,plate:6,bolts:8},6,"bench");
gear("tools","torch","fakel","Факел",{derevo:1,tkan:.5},1);
gear("tools","tinder","trutnitsa","Трутница",{kamen:1,plate:1,tkan:.25},1);
gear("tools","shovel","lopata","Лопата",{derevo:2,plate:2,bolts:2},2);
gear("tools","crowbar","lomik","Ломик",{ingot:2,derevo:1},2,"forge");
gear("tools","hook","kryuk-koshka","Крюк-кошка",{ingot:2,bolts:2,derevo:1},3,"forge");
gear("tools","lantern","fonar-zakrytyy","Фонарь, закрытый",{plate:1,steklo:1,wire:1,bolts:2},3,"bench");

function upgrade(id,name,ingredients,energy,image,effect){
  recipe(id,name,1,energy,ingredients,image,"bench");
  Object.assign(recipes.at(-1),{category:"upgrades",effect});
}
upgrade("lookout","Смотровая площадка",{plate:3,mount:4,bolts:6,steklo:2},6,"Фонарь, направленный","Обзор машины увеличивается на 1 гекс.");
upgrade("drive","Настроенный привод",{blank:1,mech:2,bearing:2,belt:1,bolts:4},10,"Лестничный механизм","Запас дневного хода увеличивается на 1.");
upgrade("offroad","Вездеходная подвеска",{spring:4,bearing:2,mount:4,bolts:6,rubber:4},8,"Цепь","В лесу и горах стоимость хода выше 1 снижается на 1.");
upgrade("economy","Экономичный насос",{pump:1,filter:2,hose:2,mech:1,seal:2},6,"Масло (фляга)","Повышенный множитель расхода топлива снижается на 1.");
export const upgrades=recipes.filter(r=>r.category==="upgrades").map(r=>r.id);
export const gearOutputs=new Map(recipes.filter(r=>r.gearId).map(r=>[r.gearId,r.output]));
export const byId=new Map(recipes.map(r=>[r.id,r]));
export const stations=["bench","forge","furnace"];
export function maximum(recipe,stock){
  return Math.min(...recipe.needs.map(([id,,n])=>Math.floor((stock[id]??0)/n)));
}
export function quote(recipe,count){
  if(!Number.isSafeInteger(count)||count<1||count>Math.floor(Number.MAX_SAFE_INTEGER/256))
    throw Error("Недопустимое число партий.");
  return {...recipe,energy:recipe.energy*count,quantity:recipe.quantity*count,
    needs:recipe.needs.map(([id,name,n])=>[id,name,n*count])};
}
