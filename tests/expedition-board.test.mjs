import test from "node:test";
import assert from "node:assert/strict";
import {buildBoard,createBoardIntegration,PROVIDER,TYPE} from "../scripts/integrations/expedition-board.js";
import {empty} from "../scripts/engine/expedition-assembly.js";
const view={groupId:"team",groupName:"Пустоши",assembly:empty(),stock:{"expedition-scrap":3},editable:false};
test("42 fixed cards, linked stations, separate stock, highlight direct uses",()=>{
 const b=buildBoard(view,{selected:"expedition-plate"});
 assert.equal(b.objects.length,42);
 const get=id=>b.objects.find(x=>x.id==="expedition-"+id);
 assert.equal(get("plate").data.status,"ready");
 assert.equal(get("bolts").data.dim,false);
 assert.equal(get("car").data.dim,true);
 assert.equal(get("gear").data.status,"station");
 assert.ok(b.connections.some(c=>c.start.objectId==="expedition-forge"&&c.end.objectId==="expedition-gear"));
 assert.ok(b.objects.every(o=>o.locked&&o.type===TYPE));
});
test("provider repeated install, restricted read, no board writes",async()=>{
 const providers=new Map(),types=new Map();
 const api={registerProvider:(k,v)=>providers.set(k,v),getProviderIds:()=>[...providers.keys()],
 registerObjectType:(k,v)=>types.set(k,v),getObjectTypeIds:()=>[...types.keys()]};
 let allowed=false;
 const main={getGroupContext:()=>({groupActor:{id:"team"}}),expeditionCrafting:{
 visibleContext:id=>{if(!allowed||id!=="team")throw Error("private");},board:async()=>view}};
 const integration=createBoardIntegration(main);
 integration.install(api);
 const p=providers.get(PROVIDER);
 integration.install(api);
 assert.equal(providers.get(PROVIDER),p);
 assert.deepEqual(await p.listBoards(),[]);
 allowed=true;
 const b=(await p.listBoards())[0];
 assert.equal(b.id,"team");
 assert.equal(p.canEdit(),false);
 await assert.rejects(p.loadBoard("foreign"));
 await assert.rejects(p.saveBoard(b));
});
import {panelMarkup,navigate} from "../scripts/ui/expedition-board-panel.js";
test("read-only panel, ingredient navigation and batch preview",()=>{
 const nav={selected:"expedition-engine",itemId:"specific",count:1,dx:0,dy:0,history:[]};
 const html=panelMarkup(view,nav);
 assert.match(html,/Шестерня/);
 assert.doesNotMatch(html,/data-cmd="craft"|data-cmd="fill"|data-cmd="break"/);
 navigate(view,nav,"expedition-plate");
 assert.notEqual(nav.dx,0);
 nav.count=3;
 const master={...view,editable:true,members:[{id:"a",name:"<a>",spent:32,limit:16}]};
 assert.match(panelMarkup(master,nav),/38\/16/);
 assert.doesNotMatch(panelMarkup(master,nav),/<a>/);
 navigate(view,nav,"back");
 assert.equal(nav.itemId,"specific");
 assert.equal(nav.dx,0);
 assert.equal(nav.count,1);
});
test("authority checks remote requester rather than GM's own membership",async()=>{
 const p=new Map();
 globalThis.game={user:{id:"gm",isGM:true},users:new Map([["outside",{id:"outside",isGM:false}]])};
 const main={expeditionCrafting:{visibleContext:()=>({members:[]}),board:async()=>view}};
 createBoardIntegration(main).install({registerProvider:(k,v)=>p.set(k,v),getProviderIds:()=>[],getObjectTypeIds:()=>[],registerObjectType(){}});
 assert.equal(p.get(PROVIDER).canView({id:"team"},{userId:"outside"}),false);
});
test("partial preview and available vehicle parts use real item identities",()=>{
 const master={...view,editable:true,members:[{id:"a",spent:2,limit:16}],stock:{"expedition-bench":1,"expedition-plate":1,"expedition-wheel":5}};
 const nav={selected:"expedition-engine",count:1,history:[]};
 assert.match(panelMarkup(master,nav),/→ 3\/16/);
 nav.selected="expedition-car";
 assert.match(panelMarkup(master,nav),/0\/4 · 0/);
});
