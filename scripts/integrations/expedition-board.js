import {recipes,raw,maximum,stations} from "../data/expedition-recipes.js?v=1.6.47";
import {stationReady,usableStock} from "../engine/expedition-assembly.js?v=1.6.47";

export const PROVIDER="rebreya-main.expedition";
export const TYPE="rebreya-main.recipe";
const sections={
  camp:["Лагерь",3,8.25],supplies:["Вода и еда",4,6.25],
  tools:["Инструменты",5,0],upgrades:["Улучшения",5,7.25]
};
const names={ready:"Можно изготовить",short:"Мало материалов",station:"Нет станции",raw:"Сырьё"};
const colors={ready:0x8cd4a3,short:0xe7bb70,station:0xf18472,raw:0x9babb9};
const label={text:"",position:.5,style:{fontFamily:"Signika",fontSize:12,color:"#aab3bd",bold:false,italic:false,align:"center"}};
export const cards=[...raw,...recipes.map(r=>({...r,id:r.output,recipeId:r.id}))];
const links=recipes.flatMap(r=>[
  ...r.needs.map(([id])=>[id,r.output]),
  ...(r.station?[["expedition-"+r.station,r.output,true]]:[])
]);
export function buildBoard(view,{selected,dx=0,dy=0,query="",filter="all"}={}){
  const match=query.trim().toLowerCase().replaceAll("ё","е");
  const compact=!!match||filter!=="all";
  const connections=links.map(([a,b,station],i)=>{
    return {id:"edge"+i,routing:"straight",start:{mode:"object",objectId:a,anchor:"output"},
      end:{mode:"object",objectId:b,anchor:"input"},points:[],label,locked:true,
      style:{color:station?"#77bab9":"#8597ae",width:3,pattern:"solid",startMarker:"none",endMarker:"arrow",opacity:.94}};
  });
  const rows=new Map();
  const objects=[];
  for(const c of cards){
    const machine=stations.includes(c.recipeId);
    const section=sections[c.category];
    const col=section?c.category:!c.recipeId?0:machine?5:c.tier-1;
    const group=section?.[0]??["Сырьё","Детали","Производство","Узлы","Транспорт","Станции"][col];
    const status=!c.recipeId?"raw":!stationReady(view.assembly,view.stock,c.station)?"station":maximum(c,c.recipeId==="car"?usableStock(view.assembly,view.stock):view.stock)>0?"ready":"short";
    if(!c.name.toLowerCase().replaceAll("ё","е").includes(match))continue;
    if(Object.hasOwn(sections,filter)&&filter!==c.category)continue;
    if(filter==="ready"&&status!=="ready"||filter==="stations"&&!machine||
       filter==="parts"&&![1,2].includes(col)||filter==="transport"&&![3,4].includes(col))continue;
    const index=rows.get(col)??0;
    rows.set(col,index+1);
    const x=compact?objects.length%3:section?section[1]:machine?4:col;
    const y=compact?Math.floor(objects.length/3):section?index+section[2]:machine?index+2.25:index;
    objects.push({id:c.id,type:TYPE,x:80+x*310+dx,y:104+y*124+dy,width:274,height:100,rotation:0,zIndex:1,locked:true,
      data:{name:c.name,img:c.img,status,quantity:c.quantity??1,stock:view.stock[c.id]??0,groupId:view.groupId,
        dim:false,selected:selected===c.id,group:!compact&&!index?group:"",heading:machine?"СТАНЦИЯ":c.tier?"ТИР "+c.tier:"СЫРЬЁ"}});
  }
  const ids=new Set(objects.map(o=>o.id));
  return {schemaVersion:1,id:view.groupId,name:"Мастерская · "+view.groupName,revision:view.assembly.revision,
    objects,connections:connections.filter(c=>ids.has(c.start.objectId)&&ids.has(c.end.objectId)),comments:[],settings:{gridSize:32,gridVisible:false},permissions:{default:"view",users:{}}};
}

function draw(g,o){
  const d=o.data,color=colors[d.status];
  g.clear().lineStyle(d.selected?3:1,d.selected?0xffdc9e:color,.95).beginFill(0x17212b,.99)
    .drawRoundedRect(0,0,o.width,o.height,10).endFill();
  const [icon,title,status,stock,heading,group]=g.children;
  group.text=d.group??"";
  icon.texture=PIXI.Texture.from(d.img);
  icon.width=icon.height=48;
  title.text=d.name;
  title.scale.set(1);
  if(title.width>248)title.scale.set(248/title.width);
  status.text=names[d.status]+(d.quantity>1?" ×"+d.quantity:"");
  status.style.fill=color;
  stock.text="На складе  "+d.stock;
  heading.text=d.heading;
  g.alpha=d.dim?.35:1;
}
function cardType(open){
  return {
    hoverConnections:true,hoverColors:{incoming:"#8cd4a3",outgoing:"#ffd693",preserve:"#77bab9"},
    createDefault:({id="card",x=0,y=0}={})=>({id,type:TYPE,x,y,width:274,height:100,rotation:0,zIndex:1,locked:true,data:{...raw[0],status:"raw",heading:"МАТЕРИАЛ",stock:0}}),
    validate(o){if(o.type!==TYPE||!Object.hasOwn(colors,o.data?.status))throw Error("Некорректная карточка");return true;},
    getSelectionBounds:({x,y,width,height})=>({x,y,width,height}),
    getConnectionAnchors:o=>[{id:"input",x:0,y:50},{id:"output",x:o.width,y:50}],
    hitTest:(o,p,t=0)=>p.x>=-t&&p.y>=-t&&p.x<=o.width+t&&p.y<=o.height+t,
    open:o=>open(o.data.groupId,o.id),
    createDisplayObject(o){
      const g=new PIXI.Graphics();
      const icon=new PIXI.Sprite(PIXI.Texture.from(o.data.img));
      icon.position.set(12,10);
      g.addChild(icon);
      for(const [x,y,size,color] of [[12,65,18,0xfff0d4],[72,37,14,0xffffff],[72,12,13,0x91c8ff],[193,13,11,0xb7ad95],[2,-29,21,0xf5d4a1]]){
        const text=new PIXI.Text("",{fontFamily:"Signika",fontWeight:"bold",fontSize:size,fill:color});
        text.position.set(x,y);
        g.addChild(text);
      }
      draw(g,o);
      return g;
    },
    updateDisplayObject:draw,
    destroyDisplayObject:g=>g.destroy({children:true,texture:false,baseTexture:false})
  };
}

export function createBoardIntegration(main){
  const service=main.expeditionCrafting;
  let api,requested,current,panel,timer,toolbar,generation=0;
  const filter={query:"",filter:"all"};
  function allowed(id,context={}){
    try{
      const group=service.visibleContext(id);
      if(!context.userId||context.userId===game.user.id)return true;
      const user=game.users.get(context.userId);
      return !!user&&(user.isGM||group.members.some(a=>a.type==="character"&&
        (user.character?.id===a.id||a.testUserPermission?.(user,"OWNER"))));
    }catch{return false;}
  }
  const readonly=async()=>{throw Error("Схема рецептов доступна только для чтения.");};
  async function loadBoard(id){
    service.visibleContext(id);
    const view=await service.board(id);
    const board=buildBoard(view,{...panel?.navigation,...filter});
    if(globalThis.document&&!api?.hoverLinks)board.connections=[];
    return board;
  }
  const provider={
    async listBoards(){
      let id=requested;
      try{id??=main.getGroupContext().groupActor.id;}catch{return [];}
      if(!allowed(id))return [];
      return [await loadBoard(id)];
    },
    loadBoard,canView:(b,context)=>allowed(b.id,context),canEdit:()=>false,canManagePermissions:()=>false,
    saveBoard:readonly,createBoard:readonly,deleteBoard:readonly
  };
  function close(){
    clearTimeout(timer);
    generation++;
    panel?.destroy();
    toolbar?.remove();
    toolbar=null;
    Object.assign(filter,{query:"",filter:"all"});
    current=panel=requested=null;
  }
  async function refresh(){
    clearTimeout(timer);
    if(!current)return;
    const id=current.groupId,token=++generation;
    if(!allowed(id)){close();await api.closeBoard();return;}
    await api.invalidateBoard({providerId:PROVIDER,boardId:id});
    if(token===generation&&panel){
      const root=document.getElementById("fuck-board");
      if(root)panel.attach(root);
      await panel.refresh();
    }
  }
  function schedule(){
    if(panel)panel.navigation.dx=panel.navigation.dy=0;
    clearTimeout(timer);
    timer=setTimeout(()=>refresh().catch(e=>ui.notifications.error(e.message)),180);
  }
  async function show(id,key){
    const view=await service.board(id);
    if(!current||current.groupId!==id){
      const root=document.getElementById("fuck-board");
      if(!root)return false;
      if(current)close();
      current={groupId:id,root,memberIds:new Set(view.memberIds)};
    }
    if(!panel){
      const {createPanel}=await import("../ui/expedition-board-panel.js?v=1.6.47");
      panel=createPanel({service,view,refresh,root:current.root});
    }
    await panel.select(key);
    return true;
  }
  function install(candidate=globalThis.game?.modules?.get("foundry-infinite-canvas")?.api){
    if(!candidate?.registerProvider)return false;
    api=candidate;
    if(!api.getProviderIds().includes(PROVIDER))api.registerProvider(PROVIDER,provider);
    if(!api.getObjectTypeIds().includes(TYPE))api.registerObjectType(TYPE,cardType(show));
    return true;
  }
  function listen(hooks){
    if(!document.querySelector('link[href*="rebreya-main/styles/expedition-board.css"]')){
      const style=document.createElement("link");
      style.rel="stylesheet";
      style.href="modules/rebreya-main/styles/expedition-board.css?v=1.6.45";
      document.head.append(style);
    }
    hooks.on("fuckReady",install);
    install();
    hooks.on("renderBoardApplication",(app,element)=>{
      const session=app.session;
      if(!session)return;
      if(session.providerId!==PROVIDER){if(current)close();return;}
      if(current&&current.groupId!==session.boardId)close();
      const groupId=session.boardId;
      current={groupId,root:element,memberIds:new Set(service.visibleContext(groupId).members.map(a=>a.id))};
      if(!toolbar){
        toolbar=document.createElement("nav");
        toolbar.className="ec-catalog";
        toolbar.innerHTML='<input type="search" placeholder="Найти рецепт…" aria-label="Поиск">'+
          [["all","Всё"],["ready","Доступно"],["stations","Станции"],["parts","Детали"],["transport","Транспорт"],...Object.entries(sections).map(([k,[title]])=>[k,title])]
            .map(([id,title])=>'<button data-filter="'+id+'" aria-pressed="'+(id===filter.filter)+'">'+title+'</button>').join("")+
          '<small>Двойной щелчок · открыть</small>';
        toolbar.onkeydown=e=>e.stopPropagation();
        toolbar.oninput=e=>{filter.query=e.target.value;schedule();};
        toolbar.onclick=e=>{
          if(!e.target.dataset.filter)return;
          filter.filter=e.target.dataset.filter;
          for(const b of toolbar.querySelectorAll("button"))b.setAttribute("aria-pressed",String(b===e.target));
          schedule();
        };
      }
      element.append(toolbar);
      panel?.attach(element);
    });
    hooks.on("closeBoardApplication",close);
    for(const event of ["createItem","updateItem","deleteItem"])hooks.on(event,(doc,changes)=>{
      if(!current||doc.parent?.id!==current.groupId)return;
      if(event==="updateItem"&&!changes.system&&!changes.flags&&!Object.hasOwn(changes,"system.quantity"))return;
      schedule();
    });
    hooks.on("updateActor",(doc,change)=>{
      if(!current)return;
      const flags=change.flags?.["rebreya-main"];
      if(doc.id===current.groupId&&(change.system?.members||change.ownership||Object.keys(flags??{}).some(k=>k.includes("expedition"))))schedule();
      else if(current.memberIds.has(doc.id)&&(flags?.expeditionCraftEnergy||change.ownership||change.name))schedule();
    });
    hooks.on("updateUser",(_user,change)=>{if(current&&(change.character!==undefined||change.role!==undefined))schedule();});
    hooks.on("userConnected",()=>{if(current)schedule();});
  }
  return {install,listen,async open(groupId){
    service.visibleContext(groupId);
    if(!api&&!install())return false;
    requested=groupId;
    const result=await api.openBoard({providerId:PROVIDER,boardId:groupId,mode:"view"});
    if(!result)throw Error("Не удалось открыть доску. Проверьте статус FUCK и версию Main у активного ГМа.");
    return true;
  }};
}
