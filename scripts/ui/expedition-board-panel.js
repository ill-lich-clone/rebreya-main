import {cards,buildBoard} from "../integrations/expedition-board.js?v=1.6.44";
import {byId,recipes,stations,maximum,quote} from "../data/expedition-recipes.js";
import {complete,installed,slots,stationReady,progressCost,usableStock} from "../engine/expedition-assembly.js";

const esc=value=>String(value??"").replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[ch]);
const button=(cmd,title,value="",disabled=false)=>'<button type="button" data-cmd="'+cmd+'" data-value="'+esc(value)+'" '+(disabled?"disabled":"")+'>'+esc(title)+'</button>';
const option=(id,title,selected)=>'<option value="'+esc(id)+'" '+(selected?"selected":"")+'>'+esc(title)+'</option>';
const short=id=>"№ "+id.slice(-6);
const cardFor=nav=>cards.find(x=>x.id===nav.selected);
const recipeFor=nav=>byId.get(cardFor(nav)?.recipeId);
const matching=(view,nav)=>view.assembly.items.filter(x=>!x.parent&&x.recipe===recipeFor(nav)?.id);
const currentItem=(view,nav)=>matching(view,nav).find(x=>x.id===nav.itemId);

export function navigate(view,nav,key,follow=true){
  if(key==="back"){
    const last=nav.history.pop();
    if(last)Object.assign(nav,last);
    return;
  }
  if(nav.selected&&follow){
    const {history,actorId,...current}=nav;
    history.push(current);
    const objects=buildBoard(view).objects;
    const from=objects.find(o=>o.id===nav.selected),to=objects.find(o=>o.id===key);
    nav.dx+=from.x-to.x;
    nav.dy+=from.y-to.y;
  }else nav.history=[];
  Object.assign(nav,{selected:key,itemId:"",count:1,chosen:[]});
}

function assemblyMarkup(view,nav,r,item){
  const options=matching(view,nav).map(x=>option(x.id,short(x.id)+" · "+installed(x)+"/"+slots(r),x===item)).join("");
  let content='<select aria-label="Сборка" data-field="itemId">'+option("","Новая сборка",!item)+options+'</select>';
  if(item)content+='<progress max="'+slots(r)+'" value="'+installed(item)+'"></progress>';
  if(r.id!=="car")return content;
  const editable=view.editable;
  for(const x of view.assembly.items){
    if(item&&x.parent===item.id){
      const title=byId.get(x.recipe).name+" "+short(x.id);
      content+=editable?button("remove","Снять · "+title,x.id):"<div>"+esc(title)+"</div>";
    }
  }
  if(editable&&(!item||!complete(item))){
    const choices=view.assembly.items.filter(x=>!x.parent&&x.recipe!=="car"&&complete(x)&&
      r.needs.some(([key,,n])=>key===byId.get(x.recipe).output&&n>(item?.parts[key]??0)));
    if(choices.length)content+='<details><summary>Выбор узлов · сначала старые</summary>'+
      choices.map(x=>'<label><input type="checkbox" data-choice="'+esc(x.id)+'" '+(nav.chosen?.includes(x.id)?"checked":"")+'>'+esc(byId.get(x.recipe).name+" "+short(x.id))+'</label>').join("")+'</details>';
  }
  if(item){
    if(view.assembly.active===item.id)content+="<strong>Активная машина</strong>";
    else if(editable&&complete(item))content+=button("activate","Использовать станции машины");
    for(const station of stations){
      const equipped=item.stations.includes(station);
      const title=byId.get(station).name;
      if(editable&&(equipped||complete(item)))content+=button(equipped?"unequip":"equip",(equipped?"Снять · ":"Установить · ")+title,station,!equipped&&!(view.stock["expedition-"+station]>=1));
      else if(equipped)content+="<div>"+esc(title)+"</div>";
    }
  }
  return content;
}

export function panelMarkup(view,nav){
  const c=cardFor(nav),r=recipeFor(nav),item=currentItem(view,nav);
  const count=item?1:nav.count;
  const stock=r?.id==="car"?usableStock(view.assembly,view.stock):view.stock;
  const canUse=stationReady(view.assembly,stock,r?.station);
  const max=r&&canUse?maximum(r,stock):0;
  let html='<div class="ec-top">'+button("back","← Назад","",!nav.history.length)+
    '<small>'+esc(view.groupName)+'</small>'+button("close","✕")+'</div>'+
    '<header><img src="'+esc(c.img)+'"><div><small>'+(r?"ТИР "+r.tier+" · ×"+r.quantity:"МАТЕРИАЛ")+
    '</small><h2>'+esc(c.name)+'</h2><b>На складе · '+(stock[c.id]??0)+'</b></div></header>';
  if(view.pending)html+='<div class="ec-alert">Не завершено · '+esc(view.pending.name)+button("resume","Завершить операцию")+'</div>';
  if(r){
    if(r.tier>=4)html+=assemblyMarkup(view,nav,r,item);
    if(r.station)html+=button("link",(canUse?"✓ ":"Нужна станция · ")+byId.get(r.station).name,"expedition-"+r.station);
    html+='<h3>Компоненты</h3><small>Установлено / требуется · на складе</small>';
    let fill=0;
    for(const [key,name,n] of r.needs){
      const have=item?.parts[key]??0,need=n*count,available=stock[key]??0;
      fill+=Math.min(Math.floor(available),need-have);
      html+='<button type="button" class="ec-part '+(available+have>=need?"enough":"missing")+'" data-cmd="link" data-value="'+key+'"><span>'+esc(name)+'</span><b>'+have+'/'+need+' · '+available+'</b></button>';
    }
    if(view.editable){
      const actor=view.members.find(m=>m.id===nav.actorId)??view.members[0];
      const blocked=!actor||Boolean(view.pending);
      if(!item)html+='<div class="ec-row">'+button("minus","−","",count<=1)+'<b>'+count+' парт.</b>'+button("plus","+","",count>=max)+button("max","Макс.",max,!max)+'</div>';
      const before=item?installed(item):0;
      const partial=item||(r.tier>=4&&count===1&&max===0);
      const cost=partial?progressCost(r,before,before+fill):quote(r,count).energy;
      html+='<select aria-label="Исполнитель" data-field="actorId">'+view.members.map(m=>option(m.id,m.name,m===actor)).join("")+'</select>';
      if(actor)html+='<div class="ec-row"><b>Энергия '+actor.spent+'/'+actor.limit+' → '+(actor.spent+cost)+'/'+actor.limit+'</b>'+button("reset","Сброс")+'</div>'+
        '<details><summary>Дневная норма</summary><input aria-label="Норма" type="number" min="1" value="'+actor.limit+'">'+button("limit","Применить")+'</details>';
      if(!item)html+=button("craft","Скрафтить ×"+count*r.quantity+" · "+quote(r,count).energy+" эн.","",blocked||count>max);
      if(r.tier>=4&&(!item||!complete(item))&&count===1){
        const before=item?installed(item):0;
        html+=button("fill","Установить доступное · "+progressCost(r,before,before+fill)+" эн.","",blocked||!canUse||!fill);
      }
      if(item)html+=button("break","Разобрать "+short(item.id),"",blocked);
    }
  }
  const uses=recipes.filter(t=>t.needs.some(([key])=>key===c.id)||(c.recipeId&&t.station===c.recipeId));
  if(uses.length)html+='<h3>Используется в</h3><div class="ec-tags">'+uses.map(t=>button("link",t.name,t.output)).join("")+'</div>';
  return html;
}

export function createPanel({service,view,refresh,root}){
  const el=document.createElement("aside");
  el.className="rebreya-ex-board";
  const nav={history:[],dx:0,dy:0,actorId:view.members[0]?.id};
  let busy=false,disposed=false;
  function render(){
    if(disposed||!nav.selected)return;
    const y=el.scrollTop;
    el.innerHTML=panelMarkup(view,nav);
    el.scrollTop=y;
  }
  function attach(parent){
    if(!disposed&&el.parentElement!==parent)parent.append(el);
  }
  attach(root);
  for(const name of ["keydown","pointerdown","wheel","dblclick"])el.addEventListener(name,e=>e.stopPropagation());
  el.onchange=e=>{
    const {field,choice}=e.target.dataset;
    if(choice){
      nav.chosen=Array.from(el.querySelectorAll("[data-choice]:checked"),n=>n.dataset.choice);
      return;
    }
    if(field==="itemId"){nav.count=1;nav.chosen=[];}
    if(field){nav[field]=e.target.value;render();}
  };
  el.onclick=async event=>{
    const target=event.target.closest("button[data-cmd]");
    if(busy||!target||target.disabled)return;
    const {cmd,value}=target.dataset;
    const groupId=view.groupId;
    try{
      if(cmd==="close"){nav.selected=null;el.hidden=true;nav.dx=nav.dy=0;await refresh();return;}
      if(cmd==="link"||cmd==="back"){
        navigate(view,nav,cmd==="back"?"back":value);
        el.scrollTop=0;render();await refresh();return;
      }
      if(!view.editable)return;
      if(["plus","minus","max"].includes(cmd)){
        nav.count=cmd==="max"?Number(value):Math.max(1,nav.count+(cmd==="plus"?1:-1));
        render();return;
      }
      busy=true;el.inert=true;
      const actorId=nav.actorId??view.members[0]?.id;
      if(cmd==="limit"||cmd==="reset"){
        await service.updateEnergy({actorId,groupId,reset:cmd==="reset",limit:Number(el.querySelector("input[type=number]").value)});
      }else{
        const result=await service.craft({groupId,actorId,recipeId:recipeFor(nav)?.id,
          revision:view.assembly.revision,count:nav.count,action:cmd,resume:cmd==="resume",
          itemId:nav.itemId,chosen:nav.chosen,station:value,childId:value});
        if(cmd==="break")nav.itemId="";
        if(result.itemId)nav.itemId=result.itemId;
        nav.count=1;nav.chosen=[];
      }
      await refresh();
    }catch(e){ui.notifications.error(e.message);await refresh().catch(()=>{});}
    finally{busy=false;el.inert=false;}
  };
  return {groupId:view.groupId,navigation:nav,attach,
    async select(key){
      el.hidden=false;
      navigate(view,nav,key,false);
      el.scrollTop=0;
      render();await refresh();
    },
    async refresh(){
      view=await service.board(view.groupId);
      if(!view.members.some(m=>m.id===nav.actorId))nav.actorId=view.members[0]?.id;
      if(nav.itemId&&!currentItem(view,nav))nav.itemId="";
      render();
    },
    destroy(){disposed=true;el.remove();}
  };
}
