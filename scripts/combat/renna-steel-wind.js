const IDENTIFIER = "steel-wind-strike-renna";
const running = new Set();
const cells = p => p.x + "," + p.y;
const distance = (a,b) => Math.max(Math.abs(a.x-b.x), Math.abs(a.y-b.y));
const offsets = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]].map(([x,y]) => ({x,y}));

// Shortest path on a square grid. The same cell with different remaining targets
// represents different states, but wall and reach checks only depend on geometry.
export function windRoute(origin, targets, blocked, limit, reaches = (p,t) => distance(p,t) <= 1) {
  const all = (1 << targets.length) - 1;
  const seen = new Set(), edges = new Map(), masks = new Map(), queue = [];
  function visit(p, previous, depth) {
    const key = cells(p);
    if (!masks.has(key)) masks.set(key, targets.reduce((mask,t,i) => reaches(p,t) ? mask | (1 << i) : mask, 0));
    const mask = (previous?.mask ?? 0) | masks.get(key);
    const state = key + ":" + mask;
    if (seen.has(state)) return;
    seen.add(state);
    queue.push({p, mask, previous, depth});
  }
  visit(origin, null, 0);
  for (const node of queue) {
    if (node.mask === all) {
      const result = [];
      for (let n = node; n; n = n.previous) {
        const gained = n.mask ^ (n.previous?.mask ?? 0);
        result.push({...n.p, hits:targets.flatMap((_,i) => gained & (1 << i) ? [i] : [])});
      }
      return result.reverse();
    }
    if (node.depth >= limit) continue;
    const key = cells(node.p);
    if (!edges.has(key)) edges.set(key, offsets.map(d => ({x:node.p.x+d.x, y:node.p.y+d.y}))
      .filter(p => !blocked(node.p,p)));
    for (const p of edges.get(key)) visit(p,node,node.depth+1);
  }
  return null;
}

function effect(env, from, to, kind) {
  if (!env.game.modules.get("sequencer")?.active || !env.game.modules.get("jb2a_patreon")?.active) return;
  const file = {
    hit:"Impact/Impact_01_Regular_Yellow_400x400.webm",
    slash:"Weapon_Attacks/Melee/GreatSword01_01_Regular_White_800x600.webm",
    dash:"Wind/WindLines01_01_Regular_White_500x500.webm"
  }[kind];
  try {
    const sequence = new env.Sequence();
    const fx = sequence.effect().file("modules/jb2a_patreon/Library/Generic/" + file)
      .atLocation(from).playbackRate(kind === "slash" ? 1.6 : 2.5);
    if (to) fx.stretchTo(to);
    Promise.resolve(sequence.play()).catch(error => console.warn("Steel Wind FX",error));
  } catch (error) { console.warn("Steel Wind FX",error); }
}

function requireWind(condition, message) {
  if (!condition) throw new Error(message);
}

function canAct(source,env) {
  const {actor,parent} = source;
  const movement = actor.system.attributes.movement;
  const stopped = ["dead","unconscious","incapacitated","paralyzed","stunned","restrained","grappled","petrified"];
  return env.canvas.scene === parent && parent.tokens.get(source.id) === source && source.object
    && actor.system.attributes.hp.value > 0 && Number(movement.speeds?.walk ?? movement.walk) > 0
    && !stopped.some(s => actor.statuses?.has(s));
}

async function executeWind(source, item, targets, env) {
  const {game, canvas, MidiQOL} = env;
  const scene = source.parent, grid = scene.grid, size = grid.size;
  requireWind(game.user.isGM && canAct(source,env), "Нужен действующий токен Ренны под управлением мастера.");
  requireWind(typeof MidiQOL?.completeActivityUse === "function", "Требуется Midi-QOL.");
  requireWind(grid.type === 1 && grid.distance === 5 && size > 0 && source.width === 1 && source.height === 1,
    "Для серии нужна квадратная сетка по 5 футов и токен 1×1.");
  const activities = Array.from(item.system.activities.values());
  const first = activities.find(a => a.type === "attack" && a.activation.type === "action");
  const next = activities.find(a => a.type === "attack" && a.activation.type === "special");
  requireWind(first && first.consumption.targets.some(t => t.type === "itemUses")
    && !next?.consumption.targets.length, "Проверьте активности Удара стального ветра.");
  requireWind(item.system.uses.value > 0, "Удар стального ветра ещё не перезарядился.");
  requireWind(targets.length && targets.length <= 6 && new Set(targets).size === targets.length, "Отметьте от одной до шести разных целей.");
  const pos = t => ({x:t.x/size,y:t.y/size});
  const center = p => ({x:(p.x+0.5)*size,y:(p.y+0.5)*size});
  const nearest = (p,t) => ({
    x:Math.max(t.x/size,Math.min(p.x,t.x/size+Math.max(0,t.width-1))),
    y:Math.max(t.y/size,Math.min(p.y,t.y/size+Math.max(0,t.height-1)))
  });
  const wall = (p,q,type="move") => source.object.checkCollision(center(q),{origin:center(p),type,mode:"any"});
  const live = t => scene.tokens.get(t.id) === t && t.object?.visible && t.actor?.system.attributes.hp.value > 0
    && t.elevation === source.elevation && t.level === source.level;
  const reach = (p,t) => live(t) && distance(p,nearest(p,t)) <= 1 && !wall(p,nearest(p,t));
  const origin = pos(source);
  for (const t of targets) {
    requireWind(t !== source && live(t) && distance(origin,nearest(origin,t)) <= 6
      && !wall(origin,nearest(origin,t),"sight") && (MidiQOL.canSee?.(source.object,t.object,{forceVision:true}) ?? true),
      "Нужны видимые цели на той же высоте в пределах 30 футов.");
  }
  const rect = canvas.dimensions.sceneRect;
  const occupants = () => Array.from(scene.tokens.values()).filter(t => t !== source && t.elevation === source.elevation && t.level === source.level);
  const blocked = (p,q,others) => !rect.contains((q.x+0.5)*size,(q.y+0.5)*size)
    || others.some(t => q.x*size < t.x+t.width*size && (q.x+1)*size > t.x
      && q.y*size < t.y+t.height*size && (q.y+1)*size > t.y)
    || wall(p,q);
  const others = occupants();
  const route = windRoute(origin,targets,(p,q)=>blocked(p,q,others),12,reach);
  requireWind(route,"Не удалось достичь всех целей за 60 футов. Заряд сохранён.");
  let count = 0;
  for (let i=0; i<route.length; i++) {
    let p = route[i];
    requireWind(canAct(source,env) && !distance(pos(source),route[i-1] ?? origin), "Перемещение прервано.");
    if (i) {
      const start = route[i-1], current = occupants();
      const dx = p.x-start.x, dy = p.y-start.y;
      requireWind(!blocked(start,p,current), "Путь перекрыт.");
      while (!p.hits.length && route[i+1]?.x === p.x+dx && route[i+1].y === p.y+dy) {
        requireWind(!blocked(p,route[i+1],current), "Путь перекрыт.");
        p = route[++i];
      }
      effect(env,center(start),center(p),"dash");
      const moved = await source.move({x:p.x*size,y:p.y*size,action:"displace"},
        {pan:false,"rebreya-main":{fighterManeuver:true,provokeOpportunityAttacks:false}});
      requireWind(moved !== false && !distance(pos(source),p), "Рывок остановлен.");
    }
    for (const index of p.hits) {
      const target = targets[index];
      requireWind(canAct(source,env) && !distance(pos(source),p) && reach(p,target), "Цель или Ренна вышла из позиции.");
      const activity = count && next ? next : first;
      const aim = center(nearest(p,target));
      effect(env,center(p),aim,"slash");
      const result = await MidiQOL.completeActivityUse(activity,{
        ...(count ? {consume:false} : {}),
        midiOptions:{targetUuids:[target.uuid],ignoreUserTargets:true,configureDialog:false,
          workflowOptions:{rennaWindChild:true,autoRollAttack:true,autoFastAttack:true,
            autoRollDamage:"onHit",autoFastDamage:true,autoConsumeResource:"both",targetConfirmation:"none"}}
      },{configure:false},{systemCard:false});
      requireWind(result && !result.aborted, "Midi-QOL прервал серию.");
      if (result.hitTargets?.has(target.object)) effect(env,aim,null,"hit");
      count++;
    }
  }
}

export function startSteelWind({workflow,usage}, env=globalThis) {
  const activity = workflow?.activity, item = activity?.item;
  if (item?.system?.identifier !== IDENTIFIER || usage?.midiOptions?.workflowOptions?.rennaWindChild
    || workflow.workflowOptions?.rennaWindChild || activity.type !== "attack" || activity.activation.type !== "action") return true;
  const source = workflow.token?.document ?? item.actor?.token;
  const warn = message => env.ui.notifications.warn(message);
  if (!source || source.actor !== item.actor) { warn("Откройте лист Ренны с токена на сцене."); return false; }
  if (running.has(source.uuid)) return false;
  const targets = Array.from(env.game.user.targets,t => t.document);
  running.add(source.uuid);
  // Cancel the launching workflow before starting the first real attack.
  setTimeout(async () => {
    try { await executeWind(source,source.actor.items?.get(item.id) ?? item,targets,env); }
    catch (error) { warn(error.message); }
    finally { running.delete(source.uuid); }
  },0);
  return false;
}
