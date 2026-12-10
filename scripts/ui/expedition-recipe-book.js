const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class ExpeditionRecipeBook extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id:"rebreya-expedition-recipes",
    classes:["rebreya-main"],
    window:{title:"Книга рецептов экспедиции",icon:"fa-solid fa-book-open",resizable:true},
    position:{width:660,height:"auto"},
    actions:{
      craft(_event,target) { return this.run(() => this.service.craft({...this.selection(),recipeId:target.dataset.recipe})); },
      resume() { return this.run(() => this.service.craft({groupId:this.groupId,resume:true})); },
      reset() { return this.run(() => this.service.updateEnergy({...this.selection(),reset:true})); },
      setLimit() {
        const limit = this.element.querySelector("[name=energyLimit]").valueAsNumber;
        return this.run(() => this.service.updateEnergy({...this.selection(),limit}));
      }
    }
  };

  static PARTS = {book:{template:"modules/rebreya-main/templates/expedition-recipe-book.hbs"}};

  constructor(service,{groupId,sceneId}) {
    super();
    Object.assign(this,{service,groupId,sceneId});
  }

  selection() {
    return {groupId:this.groupId,sceneId:this.sceneId,actorId:this.actorId};
  }

  async _prepareContext() {
    const view = this.service.snapshot(this.groupId,this.sceneId);
    const actor = view.members.find(member => member.id === this.actorId) ?? view.members[0];
    this.actorId = actor?.id;
    return {...view,actor,status:this.status,
      members:view.members.map(member => ({...member,selected:member.id === this.actorId})),
      recipes:view.recipes.map(recipe => ({...recipe,ingredients:recipe.needs.map(([,name,qty]) => `${name} × ${qty}`).join(" + "),
        blocked:!actor || Boolean(view.pending) || (!recipe.output && (!view.camp || view.camp.occupied))}))};
  }

  _onRender(context,options) {
    super._onRender(context,options);
    this.element.querySelector("[name=crafter]")?.addEventListener("change",event => {
      this.actorId = event.currentTarget.value;
      void this.render();
    });
  }

  async run(action) {
    if (this.busy) return;
    this.busy = true;
    const controls = this.window.content.querySelectorAll("button:not(:disabled),select:not(:disabled),input:not(:disabled)");
    for (const control of controls) control.disabled = true;
    try {
      const result = await action();
      this.status = result?.name ? `${result.name}. Энергия +${result.energy}.` : "Энергия обновлена.";
    } catch (error) {
      this.status = error.message;
    } finally {
      for (const control of controls) control.disabled = false;
      this.busy = false;
      if (this.rendered) await this.render();
    }
  }
}
