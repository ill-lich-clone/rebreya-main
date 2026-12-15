import test from "node:test";
import assert from "node:assert/strict";
import { windRoute, startSteelWind } from "../scripts/combat/renna-steel-wind.js";

const point = (x,y=0) => ({x,y});
const route = (targets, blocked = () => false) => windRoute(point(0), targets, blocked, 12);

test("finds a route around a blocker, reorders and hits adjacent targets once", () => {
  const targets = [point(6), point(2), point(2,1)];
  const steps = route(targets, (_, p) => p.x === 1 && p.y === 0);
  assert.ok(steps.length <= 13);
  assert.deepEqual(steps.flatMap(s=>s.hits).sort(), [0,1,2]);
  assert.notEqual(steps.flatMap(s=>s.hits)[0],0);
  assert.ok(steps.every(s=>s.x!==1 || s.y!==0));
  assert.equal(route([point(4)], (_,p)=>p.x===2), null);
  assert.equal(route([point(6),point(-6)]), null);
});

function fixture({cancel=false,freeze=false}={}) {
  const calls=[], moves=[], notices=[];
  const scene={tokens:new Map(),grid:{type:1,distance:5,size:100}};
  const token=(id,x)=>{
    const actor={system:{attributes:{hp:{value:100},movement:{speeds:{walk:40}}}},statuses:new Set()};
    const doc={id,uuid:'Scene.s.Token.'+id,actor,x:x*100,y:1000,width:1,height:1,elevation:0,parent:scene,
      async move(p,opts){moves.push([p,opts]);this.x=p.x;this.y=p.y;return true}};
    actor.token=doc;
    doc.object={id,document:doc,actor,visible:true,checkCollision:()=>false};
    scene.tokens.set(id,doc);return doc;
  };
  const source=token('s',10), targets=[token('a',15),token('b',12)];
  const item={system:{identifier:"steel-wind-strike-renna",uses:{value:1},activities:new Map()},actor:source.actor};
  const attacks=['action','special'].map((type,i)=>({id:String(i),item,type:"attack",activation:{type},consumption:{targets:i?[]:[{type:"itemUses",value:"1"}]}}));
  for (const a of attacks) item.system.activities.set(a.id,a);
  const user={isGM:true,targets:new Set(targets.map(t=>t.object)),updateTokenTargets:()=>{}};
  const env={game:{user,modules:new Map()},canvas:{scene,grid:scene.grid,dimensions:{sceneRect:{contains:()=>true}},tokens:{controlled:[source.object]}},
    ui:{notifications:{warn:t=>notices.push(t),error:t=>notices.push(t)}},
    MidiQOL:{async completeActivityUse(a,u){
      calls.push([a.id,u.midiOptions.targetUuids]);
      if(a===attacks[0])item.system.uses.value--;
      if(freeze)source.actor.statuses.add('restrained');
      return {aborted:cancel,hitTargets:new Set()};
    }}};
  const run=()=>startSteelWind({workflow:{activity:attacks[0],token:source.object},usage:{}},env);
  return {calls,moves,notices,run,item,env,targets,source};
}

test("single charge, serialized single-target Midi workflows, movement does not provoke", async()=>{
  const f=fixture();
  assert.equal(f.run(),false);
  assert.equal(f.run(),false);
  await new Promise(r=>setTimeout(r,35));
  assert.deepEqual(f.calls,[['0',['Scene.s.Token.b']],['1',['Scene.s.Token.a']]]);
  assert.equal(f.item.system.uses.value,0);
  assert.ok(f.moves.length);
  for(const [p,o] of f.moves){assert.equal(p.action,'displace');assert.equal(o['rebreya-main'].provokeOpportunityAttacks,false);}
});

test("invalid targets, range, empty charge and walls stop before any mutation", async()=>{
  for (const change of [f=>f.env.game.user.targets.clear(),f=>f.targets[0].x=1700,f=>f.item.system.uses.value=0,
    f=>f.source.object.checkCollision=()=>true,f=>f.env.game.user.targets.add(f.source.object),
    f=>f.env.game.user.isGM=false,f=>f.targets[0].object.visible=false]){
    const f=fixture();change(f);f.run();
    await new Promise(r=>setTimeout(r,12));
    assert.deepEqual([f.calls.length,f.moves.length],[0,0]);
    assert.ok(f.notices.length);
  }
});

test("straight dash is one displacement and only a confirmed hit sparks",async()=>{
  const f=fixture();
  f.env.game.user.targets.delete(f.targets[1].object);
  f.targets[1].x=200;
  const files=[];
  f.env.game.modules.set("sequencer",{active:true});
  f.env.game.modules.set("jb2a_patreon",{active:true});
  f.env.Sequence=class {
    effect(){return this} file(path){files.push(path);return this}
    atLocation(){return this} stretchTo(){return this} playbackRate(){return this} play(){}
  };
  f.env.MidiQOL.completeActivityUse=async()=>({hitTargets:new Set([f.targets[0].object])});
  f.run();
  await new Promise(r=>setTimeout(r,25));
  assert.equal(f.moves.length,1);
  assert.equal(f.moves[0][0].y,1000);
  assert.equal(files.length,3);
  assert.match(files[2],/Impact/);
});

test("one-button export uses the same activity six times and only consumes once", async()=>{
  const f=fixture();
  f.item.system.activities.delete("1");
  f.env.game.user.targets.clear();
  const token = f.targets[0];
  token.x = 1100;
  for(const [x,y] of [[11,10],[11,11],[10,11],[9,11],[9,10],[9,9]]){
    const id = x+"-"+y;
    const t = {...token,x:x*100,y:y*100,id,uuid:id};
    t.object={...token.object,document:t};
    t.parent.tokens.set(id,t);
    f.env.game.user.targets.add(t.object);
  }
  const fx=[];
  f.env.game.modules.set("sequencer",{active:true});
  f.env.game.modules.set("jb2a_patreon",{active:true});
  f.env.Sequence=class {
    effect(){return this} file(path){fx.push(path);return this}
    atLocation(){return this} stretchTo(){return this} playbackRate(){return this} play(){}
  };
  const order=[];
  f.env.MidiQOL.completeActivityUse=async(a,u)=>{
    const [target]=u.midiOptions.targetUuids;
    order.push("start",target);
    if(u.consume!==false) f.item.system.uses.value--;
    await Promise.resolve();
    order.push("end");
    return {aborted:false};
  };
  f.run();
  await new Promise(r=>setTimeout(r,20));
  assert.equal(f.item.system.uses.value,0);
  assert.deepEqual(order,[...f.env.game.user.targets].flatMap(t=>["start",t.document.uuid,"end"]));
  assert.equal(fx.length,6);
});

test("stop after Midi abort or control effect and never intercept a child",async()=>{
  for(const opts of [{cancel:true},{freeze:true}]){
    const f=fixture(opts);f.run();
    await new Promise(r=>setTimeout(r,25));
    assert.equal(f.calls.length,1);
  }
  assert.equal(startSteelWind({workflow:{activity:{}}}),true);
  assert.equal(startSteelWind({usage:{midiOptions:{workflowOptions:{rennaWindChild:true}}},workflow:{activity:{item:{system:{identifier:'steel-wind-strike-renna'}}}}}),true);
});
