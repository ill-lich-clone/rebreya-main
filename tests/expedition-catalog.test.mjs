import test from "node:test";
import assert from "node:assert/strict";
import {recipes,maximum,quote,raw} from "../scripts/data/expedition-recipes.js";
test("from empty stock to car with all stations, no hidden dependencies",()=>{
 const need={car:1,bench:1,forge:1,furnace:1};
 const spare={}; let energy=0;
 assert.equal(recipes.length,33);
 for(const r of [...recipes].reverse()){
  const count=need[r.id]||0; delete need[r.id];
  if(!count)continue;
  const q=quote(r,Math.ceil(count/r.quantity));
  energy+=q.energy;
  if(q.quantity>count)spare[r.id]=q.quantity-count;
  for(const [id,,n] of q.needs){
   const key=id.replace(/^expedition-/,"");
   need[key]=(need[key]||0)+n;
  }
 }
 assert.deepEqual(need,{scrap:805.5,derevo:70,kamen:60,tkan:13,rubber:63,med:5,steklo:6,plastic:2.5,kozha:5});
 assert.equal(raw.length,9);
 assert.equal(energy,432);
 assert.deepEqual(spare,{bolts:3,seal:3,gear:1});
});
test("fractional limits and invalid batches",()=>{
 const wire=recipes.find(r=>r.id==="wire");
 assert.equal(maximum(wire,{med:4,"expedition-plastic":1.75}),3);
 for(const n of [0,-1,1.5,Infinity,Number.MAX_SAFE_INTEGER])assert.throws(()=>quote(wire,n));
});
