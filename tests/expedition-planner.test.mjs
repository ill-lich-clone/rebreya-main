import test from "node:test";
import assert from "node:assert/strict";
import {plan} from "../scripts/engine/expedition-planner.js";
import {empty} from "../scripts/engine/expedition-assembly.js";
const view={assembly:empty(),stock:{}};
test("empty warehouse includes all shared stations once and rounds batches globally",()=>{
 const p=plan(view,"car");
 assert.equal(p.energy,432);
 assert.deepEqual(p.required,{"expedition-scrap":805.5,derevo:70,kamen:60,tkan:13,"expedition-rubber":63,med:5,steklo:6,"expedition-plastic":2.5,kozha:5});
 assert.equal(plan({...view,stock:p.required},"car").missing.derevo,0);
});
test("installed parts and available supplies reduce work without consuming them",()=>{
 const v={assembly:empty(),stock:{"expedition-bench":1,"expedition-bolts":1}};
 const item={recipe:"wheel",parts:{"expedition-plate":1,"expedition-tyre":1}};
 const p=plan(v,"wheel",item);
 assert.equal(p.energy,4);
 assert.equal(p.required["expedition-scrap"],1);
 assert.equal(v.stock["expedition-bolts"],1);
 const done=plan(v,"wheel",{...item,parts:{...item.parts,"expedition-bolts":2}});
 assert.equal(done.tree.children.length,3);
 assert.ok(done.tree.children.every(c=>!c.needed&&c.used===c.total));
 assert.equal(plan(v,"wheel",{...item,parts:{...item.parts,"expedition-bolts":2}}).energy,0);
});
