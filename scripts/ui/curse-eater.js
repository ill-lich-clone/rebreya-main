const api = globalThis.foundry?.applications?.api;
const Base = api?.HandlebarsApplicationMixin ? api.HandlebarsApplicationMixin(api.ApplicationV2) : class {};
const windows = new WeakMap();
const numerals = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
const rarities = ["Обычное", "Необычное", "Редкое", "Очень редкое", "Легендарное", "Артефакт"];
const abilities = { str: "Сила", dex: "Ловкость", con: "Телосложение", int: "Интеллект", wis: "Мудрость", cha: "Харизма" };
const bonuses = [
  "+1 к атакам и урону оружием", "Максимум хитов + бонус мастерства",
  "+1 ко всем спасброскам", "+1 к Сл спасбросков", "+1 к КД",
  "+1 к двум характеристикам", "Сопротивление некротическому и психическому урону",
  "+1 ко всем характеристикам"
];

function sourceLabel(row) {
  return row && { ...row, rarityLabel: rarities[row.rarity] };
}

export class CurseEaterApp extends Base {
  static DEFAULT_OPTIONS = {
    classes: ["rebreya-main", "rm-curse-eater"],
    position: { width: 640, height: 704 },
    window: { title: "Пожиратель проклятий", icon: "fa-solid fa-eye", resizable: true },
    actions: {
      async choose() {
        try { await this.service.changeAbilities(this.actor); }
        catch (error) { globalThis.ui?.notifications?.warn(error.message); }
      }
    }
  };

  static PARTS = { body: { template: "modules/rebreya-main/templates/curse-eater.hbs",
    scrollable: [".ce-list"] } };

  constructor(actor, service, view) {
    super();
    this.actor = actor;
    this.service = service;
    this.view = view;
  }

  async _prepareContext() {
    const { actorName, img, tier, requirements, usedItems, remaining, abilities: pair } = this.view;
    const rows = requirements.map((minimum, index) => ({
      numeral: numerals[index], bonus: bonuses[index], minimum: rarities[minimum],
      source: sourceLabel(usedItems[index]), active: index < tier, next: index === tier,
      choose: index === 5 && tier >= 6, manual: index === 7
    }));
    return {
      actorName, img, tier, rows, next: rows[tier], empty: !tier && !remaining.length,
      nextMinimum: rarities[this.view.nextMinimum], artifact: this.view.nextMinimum === 5,
      remaining: remaining.map(sourceLabel), pair: pair.map(id => abilities[id]).join(" и ")
    };
  }

  watch() {
    let signature = JSON.stringify(this.view);
    this.unsubscribe = this.service.watchWindow(this.actor, view => {
      if (!view) return void this.close();
      const next = JSON.stringify(view);
      if (next === signature) return;
      signature = next;
      this.view = view;
      void this.render();
    });
  }

  _onClose(options) {
    this.unsubscribe?.();
    windows.delete(this.actor);
    super._onClose(options);
  }
}

export async function openCurseEater(item = null, { service, actor } = {}) {
  try {
    const tokens = globalThis.canvas?.tokens?.controlled ?? [];
    if (!item && !actor && tokens.length > 1) throw Error("Выберите одного персонажа.");
    const owner = item ? item.actor : actor ?? tokens[0]?.actor ?? globalThis.game?.user?.character;
    if (!owner?.isOwner || owner.type !== "character") throw Error("Выберите своего персонажа.");
    const view = await service.readWindow(owner);
    if (!view) throw Error("У персонажа нет черты «Пожиратель проклятий».");
    const opened = windows.get(owner);
    if (opened) {
      const app = await opened;
      await app.maximize();
      app.bringToFront();
      return app;
    }
    const app = new CurseEaterApp(owner, service, view);
    const ready = app.render({ force: true }).then(() => app);
    windows.set(owner, ready);
    try { await ready; } catch (error) { windows.delete(owner); throw error; }
    app.watch();
    return app;
  } catch (error) {
    globalThis.ui?.notifications?.warn(error.message);
  }
}
