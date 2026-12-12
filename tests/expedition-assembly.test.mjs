import test from "node:test";
import assert from "node:assert/strict";
import {assemble,empty,complete} from "../scripts/engine/expedition-assembly.js";
import {byId} from "../scripts/data/expedition-recipes.js";
let i=0;
const step=(state,id,opts={},stock={})=>assemble(state,byId.get(id),opts,stock,()=>String(++i));
test("partial assembly charges only delta and disassembles once",()=>{
 let p=step(empty(),"engine",{action:"fill"},{"expedition-blank":6,"expedition-plate":4,"expedition-bolts":6,"expedition-gear":2,"expedition-bearing":1});
 const item=p.state.items[0];
 assert.equal(p.energy,9);
 const q=step(p.state,"engine",{action:"fill",itemId:item.id},Object.fromEntries(byId.get("engine").needs.map(([id,,n])=>[id,n])));
 assert.equal(q.energy,3);
 assert.ok(complete(q.state.items[0]));
 assert.equal(q.outputs["expedition-engine"],1);
 const d=step(q.state,"engine",{action:"break",itemId:item.id});
 assert.equal(d.outputs["expedition-blank"],6);
 assert.throws(()=>step(d.state,"engine",{action:"break",itemId:item.id}));
});
test("four of five wheels, no double ownership, detachable stations",()=>{
 let s=empty();
 for(const id of ["engine","trans","chassis","wheel","tank","electric","body"])
   s=step(s,id,{count:id==="wheel"?5:id==="body"?2:1}).state;
 const wheels=s.items.filter(x=>x.recipe==="wheel").map(x=>x.id);
 const car=step(s,"car",{chosen:wheels.slice(1)}).state;
 assert.ok(!car.items.find(x=>x.id===wheels[0]).parent);
 const itemId=car.items.at(-1).id;
 const active=step(car,"car",{itemId,action:"activate"}).state;
 const equipped=step(active,"car",{itemId,action:"equip",station:"bench"}).state;
 const removed=step(equipped,"car",{itemId,action:"remove",childId:wheels[1]});
 assert.equal(removed.outputs["expedition-wheel"],1);
 assert.throws(()=>step(removed.state,"car",{itemId,action:"remove",childId:wheels[1]}));
 const d=step(removed.state,"car",{itemId,action:"break"});
 assert.equal(d.outputs["expedition-bench"],1);
 assert.equal(d.outputs["expedition-wheel"],3);
 assert.ok(d.state.items.every(x=>!x.parent));
});
test("missing wheel IDs do not block other available units",()=>{
 const state=step(empty(),"engine").state;
 const result=step(state,"car",{action:"fill"},{"expedition-wheel":4,"expedition-engine":1});
 assert.deepEqual(result.inputs,{"expedition-engine":1});
});
test("removable upgrades only affect the active complete car", async()=>{
 const {vehicleEffects}=await import("../scripts/engine/expedition-assembly.js");
 let s=empty();
 for(const id of ["engine","trans","chassis","wheel","tank","electric","body"])
   s=step(s,id,{count:id==="wheel"?8:2}).state;
 s=step(s,"car",{count:2}).state;
 const itemId=s.items.at(-1).id;
 const request={itemId,action:"equip",station:"lookout"};
 const equipped=step(s,"car",request);
 assert.equal(equipped.inputs["expedition-lookout"],1);
 assert.throws(()=>step(equipped.state,"car",request));
 assert.equal(vehicleEffects(equipped.state).sight,0);
 const active=step(equipped.state,"car",{itemId,action:"activate"}).state;
 assert.equal(vehicleEffects(active).sight,1);
 assert.equal(vehicleEffects(step(active,"car",{itemId:s.items.at(-2).id,action:"activate"}).state).sight,0);
 assert.equal(step(active,"car",{...request,action:"unequip"}).outputs["expedition-lookout"],1);
 assert.equal(step(active,"car",{itemId,action:"break"}).outputs["expedition-lookout"],1);
});
