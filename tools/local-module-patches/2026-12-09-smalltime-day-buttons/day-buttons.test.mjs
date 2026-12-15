import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const root = process.env.SMALLTIME_TEST_ROOT ?? fileURLToPath(new URL("../../../../smalltime/", import.meta.url));
const source = readFileSync(`${root}/scripts/smalltime-app.mjs`, "utf8");
const helpersSource = readFileSync(`${root}/scripts/helpers.mjs`, "utf8");
const start = source.indexOf("class SmallTimeApp extends ");
const end = source.lastIndexOf("globalThis.SmallTimeApp = SmallTimeApp;");
assert.ok(start > 0 && end > start);
const layoutStart = source.indexOf("const applyMainAppLayoutState = ");
const layoutEnd = source.indexOf("Hooks.on('renderSmallTimeApp'", layoutStart);
const timeHookStart = source.indexOf("Hooks.on('updateWorldTime', async () => {");
const timeHookEnd = source.indexOf("// Calendaria isn't", timeHookStart);

// Actual SmallTime class/layout; only Foundry, DOM and world-time I/O are doubled.
function fixture({ now = 28800, gm = true, clockAuth = true, controlAuth = gm, advance } = {}) {
  const writes = [], visuals = [], sockets = [], errors = [];
  const hooks = new Map();
  const nodes = new Map();
  function element() {
    const classes = new Set();
    return {
      style: { setProperty(key, value) { this[key] = value; } },
      classList: { add: key => classes.add(key), remove: key => classes.delete(key), contains: key => classes.has(key), toggle(key, force) { if (force) classes.add(key); else classes.delete(key); } },
      listeners: {}, disabled: false,
      addEventListener(event, fn) { this.listeners[event] = fn; },
      removeEventListener() {},
      querySelector: key => nodes.get(key) ?? null,
      querySelectorAll: selector => selector === '#dayControls button' ? [nodes.get('#decrease-day'), nodes.get('#increase-day')] : []
    };
  }
  for (const id of ['dragHandle', 'dayControls', 'decrease-day', 'increase-day', 'dateDisplay', 'timeDisplay', 'displayContainer', 'timeSlider', 'hourString', 'minuteString', 'decrease-small', 'decrease-large', 'increase-small', 'increase-large']) nodes.set(`#${id}`, element());
  const appElement = element();
  const settings = { 'small-step': 5, 'large-step': 30, 'time-format': 24, 'date-showing': false };
  const module = { controlAuth, clockAuth };
  class ApplicationV2 {}
  const sandbox = {
    foundry: { applications: { api: { ApplicationV2, HandlebarsApplicationMixin: Base => Base } }, utils: { debounce: fn => fn } },
    game: {
      user: { isGM: gm, id: 'user' },
      time: { worldTime: now, async advance(delta) {
        writes.push(delta);
        if (advance) await advance(delta);
        this.worldTime += delta;
        await hooks.get('updateWorldTime')?.();
        return this.worldTime;
      } },
      modules: { get: () => module },
      settings: { get: (_scope, key) => settings[key] },
      socket: { emit: (...args) => sockets.push(args) },
      i18n: { localize: key => key }
    },
    Hooks: { on: (name, handler) => hooks.set(name, handler) },
    document: { documentElement: element(), getElementById: id => nodes.get(`#${id}`) ?? null },
    ui: { notifications: { error: message => errors.push(message) } }, console
  };
  runInNewContext(`${source.slice(layoutStart, layoutEnd)}\n${source.slice(start, end)}\nglobalThis.SmallTimeApp = SmallTimeApp; globalThis.applyLayout = applyMainAppLayoutState;`, sandbox);
  runInNewContext(`${helpersSource.replace(/^export /gm, '')}\nglobalThis.Helpers = Helpers;`, sandbox);
  sandbox.Helpers.updateSunriseSunsetTimes = async () => {};
  sandbox.Helpers.handleRealtimeState = () => {};
  runInNewContext(source.slice(timeHookStart, timeHookEnd), sandbox);
  const Class = sandbox.SmallTimeApp;
  // Rendering to canvas is an external boundary, not the behavior under test.
  Class.timeTransition = async value => visuals.push(value);
  Class.updateDate = () => {};
  const app = Object.create(Class.prototype);
  app.element = appElement;
  app.currentTime = sandbox.Helpers.getWorldTimeAsDayTime();
  module.myApp = app;
  return { app, Class, sandbox, nodes, appElement, writes, visuals, sockets, errors };
}

test('SmallTime template is an existing filesystem path with a supported Foundry extension', () => {
  const f = fixture();
  const template = f.Class.PARTS.app.template;
  assert.ok(['.handlebars', '.hbs', '.html'].includes(path.extname(template)), template);
  const dataRoot = path.resolve(root, '../..');
  assert.ok(readFileSync(path.join(dataRoot, template), 'utf8').trim());
});

const foundryAppRoot = process.env.FOUNDRY_APP_ROOT ?? 'D:/FoundryVTT/Foundry Virtual Tabletop/resources/app';
const filesSourcePath = path.join(foundryAppRoot, 'dist/files/files.mjs');
test('installed Foundry server Files.loadTemplate accepts the actual SmallTime PARTS template', { skip: !existsSync(filesSourcePath) }, () => {
  const server = readFileSync(filesSourcePath, 'utf8');
  const loadStart = server.indexOf('static loadTemplate(');
  const loadEnd = server.indexOf('static parseWildcardPath(', loadStart);
  const containedStart = server.indexOf('static isPathContained(');
  const containedEnd = server.indexOf('static safeRealPath(', containedStart);
  assert.ok(loadStart >= 0 && loadEnd > loadStart && containedStart >= 0 && containedEnd > containedStart);
  const sandbox = {
    fs: { readFileSync }, path,
    paths: { data: path.resolve(root, '../..'), root: foundryAppRoot },
    HTML_FILE_EXTENSIONS: { handlebars: true, hbs: true, html: true }
  };
  // Run the installed server methods unchanged, with real filesystem reads.
  runInNewContext(`class Files { ${server.slice(loadStart, loadEnd)} ${server.slice(containedStart, containedEnd)} } globalThis.Files = Files;`, sandbox);
  const loaded = sandbox.Files.loadTemplate(fixture().Class.PARTS.app.template);
  assert.equal(loaded.success, true, loaded.error);
  assert.ok(loaded.html.trim());
});

// These literals catch ±24h-only jumps, nearest-10AM logic, reversed arrows,
// truncating seconds, and negative-world-time modulo errors.
for (const [now, direction, expected] of [
  [0, 1, 122400], [28800, 1, 122400], [36000, 1, 122400], [86399, 1, 122400],
  [0, -1, -50400], [28800, -1, -50400], [36000, -1, -50400], [86399, -1, -50400],
  [-1, 1, 36000], [-1, -1, -136800], [28800.25, 1, 122400], [28800.25, -1, -50400],
  [201599, 1, 295200], [201599, -1, 122400]
]) test(`day ${direction} from ${now} reaches ${expected} in one native update`, async () => {
  const f = fixture({ now });
  await f.app.shiftDayToMorning(direction);
  assert.equal(f.sandbox.game.time.worldTime, expected);
  assert.deepEqual(f.writes, [expected - now]);
  assert.deepEqual(f.visuals, [600]);
  assert.deepEqual(f.sockets, []);
});

test('ordinary and trusted players cannot invoke day changes', async () => {
  for (const controlAuth of [false, true]) {
    const f = fixture({ gm: false, controlAuth });
    await f.app.shiftDayToMorning(1);
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.visuals, []);
    assert.equal((await f.app._prepareContext()).canShiftDay, false);
  }
});

test('invalid directions and unavailable world time never mutate', async () => {
  for (const direction of [0, 2, -2, '1', null, NaN]) {
    const f = fixture();
    await f.app.shiftDayToMorning(direction);
    assert.deepEqual(f.writes, []);
  }
  for (const now of [NaN, Infinity, undefined]) {
    const f = fixture();
    f.sandbox.game.time.worldTime = now;
    await f.app.shiftDayToMorning(1);
    assert.deepEqual(f.writes, []);
  }
});

test('failed world update does not render a successful shift and permits retry', async () => {
  let fail = true;
  const f = fixture({ advance: async () => { if (fail) throw Error('denied'); } });
  await assert.rejects(() => f.app.shiftDayToMorning(1), /denied/);
  assert.deepEqual(f.visuals, []);
  assert.equal(f.sandbox.game.time.worldTime, 28800);
  fail = false;
  await f.app.shiftDayToMorning(1);
  assert.equal(f.sandbox.game.time.worldTime, 122400);
});

test('pending day click cannot submit a second overlapping advance', async () => {
  let resolve;
  const f = fixture({ advance: () => new Promise(done => { resolve = done; }) });
  const pending = f.app.shiftDayToMorning(1);
  await f.app.shiftDayToMorning(-1);
  assert.equal(f.writes.length, 1);
  resolve();
  await pending;
  assert.equal(f.sandbox.game.time.worldTime, 122400);
});

test('real listeners connect both day buttons and preserve ordinary minute arrows', async () => {
  const f = fixture();
  f.app.activateListeners();
  await f.nodes.get('#increase-day').listeners.click({ preventDefault() {} });
  assert.equal(f.sandbox.game.time.worldTime, 122400);
  await f.nodes.get('#decrease-day').listeners.click({ preventDefault() {} });
  assert.equal(f.sandbox.game.time.worldTime, 36000);
  f.writes.length = 0;
  for (const id of ['increase-small', 'decrease-small', 'increase-large', 'decrease-large']) await f.nodes.get(`#${id}`).listeners.click({});
  assert.deepEqual(f.writes, [300, -300, 1800, -1800]);
});

test('native time hook updates clock and slider with exactly one visual transition', async () => {
  const f = fixture();
  await f.app.shiftDayToMorning(1);
  assert.deepEqual(f.visuals, [600], 'day action must not duplicate the hook-owned visual/darkness update');
  assert.equal(f.nodes.get('#timeSlider').value, '600');
  assert.equal(f.nodes.get('#hourString').textContent, 10);
  assert.equal(f.nodes.get('#minuteString').textContent, '00');
});

test('date tray reserves the GM row while player and restricted heights stay unchanged', async () => {
  const gm = fixture();
  assert.equal((await gm.app._prepareContext()).canShiftDay, true);
  gm.Class.applyDateTrayState(gm.appElement, false);
  assert.equal(gm.appElement.style.height, '82px');
  gm.Class.applyDateTrayState(gm.appElement, true);
  assert.equal(gm.appElement.style.height, '103px');
  assert.equal(gm.appElement.classList.contains('has-day-controls'), true);
  for (const controlAuth of [false, true]) {
    const f = fixture({ gm: false, controlAuth });
    f.Class.applyDateTrayState(f.appElement, false);
    assert.equal(f.appElement.style.height, '58px');
    f.Class.applyDateTrayState(f.appElement, true);
    assert.equal(f.appElement.style.height, '79px');
    assert.equal(f.appElement.classList.contains('has-day-controls'), false);
  }
  const restricted = fixture({ gm: false, clockAuth: false });
  restricted.sandbox.applyLayout(restricted.appElement);
  assert.equal(restricted.appElement.style.height, '35px');
});
