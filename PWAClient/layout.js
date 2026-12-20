// SPDX-License-Identifier: GPL-3.0-or-later
import {fitGameCanvas,controlBounds,placeBox} from "./screen.js";
const $ = selector => document.querySelector(selector);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const LAYOUT_OBJECTS = [
  {id:"dpad",name:"十字キー",keys:[0,1,2,3],width:144,height:144},
  {id:"a",name:"A",keys:[4],width:62,height:62},
  {id:"b",name:"B",keys:[5],width:62,height:62},
  {id:"select",name:"SELECT",keys:[6],width:78,height:34},
  {id:"start",name:"START",keys:[7],width:78,height:34},
  {id:"fast",name:"F / 1P",keys:[8],width:60,height:36},
  {id:"turbo",name:"T / 2P",keys:[9],width:60,height:36},
];
const DIRECTIONS = {0:[2,1],1:[0,1],2:[1,0],3:[1,2]};
export function defaultLayout(orientation) {
  const positions = orientation === "landscape" ? [[1,24],[90,20],[79,43],[77,82],[89,82],[42,84],[51,84]] :
    [[0,26],[81,30],[61,54],[25,86],[53,86],[30,0],[53,0]];
  return {version:2,objects:Object.fromEntries(LAYOUT_OBJECTS.map((object,index) => [object.id,{x:positions[index][0],y:positions[index][1],scale:1}]))};
}
export function normalizeLayout(saved, orientation) {
  const result = defaultLayout(orientation);
  const reference = orientation === "landscape" ? {width:750,height:280} : {width:360,height:250};
  for (const object of LAYOUT_OBJECTS) {
    let source = saved?.version === 2 ? saved.objects?.[object.id] : null;
    if (Array.isArray(saved)) {
      // Fold older independently positioned direction buttons into one object.
      const boxes = object.keys.map(key => saved[key]).filter(box => box && [box.x,box.y,box.w,box.h].every(Number.isFinite));
      if (boxes.length === object.keys.length) {
        const x = Math.min(...boxes.map(box=>box.x)), y = Math.min(...boxes.map(box=>box.y));
        const w = Math.max(...boxes.map(box=>box.x+box.w))-x, h = Math.max(...boxes.map(box=>box.y+box.h))-y;
        source = {x,y,scale:Math.min(w*reference.width/100/object.width,h*reference.height/100/object.height)};
      }
    }
    if (!source) continue;
    const fallback = result.objects[object.id];
    for (const key of ["x","y","scale"]) {
      if (Number.isFinite(source[key])) fallback[key] = clamp(source[key],key === "scale" ? .5 : 0,key === "scale" ? 2 : 100);
    }
  }
  return result;
}
export function objectGeometry(object, value, width, height, orientation) {
  const unit = orientation === "landscape" ? Math.min(1,width/540,height/250) : Math.min(1,width/360,height/250);
  const w = object.width*unit*value.scale, h = object.height*unit*value.scale;
  const factor = Math.min(1,width/w,height/h);
  return {x:clamp(value.x*width/100,0,Math.max(0,width-w*factor)),y:clamp(value.y*height/100,0,Math.max(0,height-h*factor)),w:w*factor,h:h*factor};
}
export class ButtonLayout {
  constructor(surface, getLayouts, save, profile={}) {
    this.profile={id:"gb",title:"配置編集",objects:LAYOUT_OBJECTS,defaults:defaultLayout,normalize:normalizeLayout,surfaceSelector:".touch-controls",size:[160,144],getCanvas:()=>$("#display"),getDisplay:()=>$("#display"),element:(surface,object)=>object.id==="dpad"?surface.querySelector(".dpad"):surface.querySelector(`[data-key="${object.keys[0]}"]`),...profile};
    this.surface = surface; this.getLayouts = getLayouts; this.save = save;
    this.dialog = $("#layout-editor");
    this.headerActions = $("#layout-header-actions");this.heading = $("#layout-title");
    this.dialog.addEventListener("close", () => {
      if(!this.active)return;this.active=false;
      this.dialog.prepend(this.heading,this.headerActions);$("#layout-scene").replaceChildren();this.previewFrame=this.previewSurface=this.previewCanvas=null;
      document.documentElement.classList.remove("editing-layout");
      document.querySelector('meta[name="viewport"]').content = this.previousViewport;
    });
    new ResizeObserver(() => this.refreshPreview()).observe(this.dialog);
    window.addEventListener("resize", () => this.refreshPreview());
    window.visualViewport?.addEventListener("resize", () => this.refreshPreview());
  }
  bindControls(){
    $("#layout-button").onchange = () => this.select($("#layout-button").value);
    $("#layout-toggle").onclick = () => this.toggleTools();
    $("#layout-reset").onclick = () => { this.draft[this.orientation] = this.profile.defaults(this.orientation); this.select(this.selected); };
    $("#layout-cancel").onclick = () => this.dialog.close();
    $("#layout-save").onclick = async () => {
      try { await this.save(structuredClone(this.draft)); this.apply(); this.dialog.close(); }
      catch (error) { $("#layout-message").textContent = `保存できませんでした。${error.message}`;this.toggleTools(true); }
    };
  }
  get orientation() { return this.mode; }
  currentOrientation() { return matchMedia("(orientation: landscape)").matches ? "landscape" : "portrait"; }
  place(frame,surface,canvas,layout,orientation) {
    if(this.profile.place)return this.profile.place(frame,surface,canvas,layout,orientation);
    const bounds = controlBounds(frame,canvas,orientation);
    if (!bounds) return;
    placeBox(surface,bounds);
    for (const object of this.profile.objects) {
      const box = objectGeometry(object,layout.objects[object.id],bounds.w,bounds.h,orientation);
      if (object.id === "dpad") {
        placeBox(surface.querySelector(".dpad"),box);
        for (const button of surface.querySelectorAll('.dpad [data-key]')) {
          const [x,y] = DIRECTIONS[button.dataset.key];
          placeBox(button,{x:x*box.w/3,y:y*box.h/3,w:box.w/3,h:box.h/3});
        }
      } else placeBox(surface.querySelector(`[data-key="${object.keys[0]}"]`),box);
    }
  }
  apply() {
    const orientation = this.currentOrientation(),display=this.profile.getDisplay();
    if(this.surface.hidden||!display)return;
    this.place($("#game-screen"),this.surface,display,this.profile.normalize(this.getLayouts()?.[orientation],orientation),orientation);
  }
  toggleTools(open = $("#layout-tools").hidden) {
    $("#layout-tools").hidden = !open;
    $("#layout-toggle").setAttribute("aria-expanded",String(open));
  }
  open() {
    if(this.dialog.open)return;this.active=true;this.bindControls();this.heading.textContent=this.profile.title;
    this.draft = Object.fromEntries(["portrait","landscape"].map(mode=>[mode,this.profile.normalize(this.getLayouts()?.[mode],mode)]));
    this.selected = "a";this.mode = this.currentOrientation();
    this.previousViewport = document.querySelector('meta[name="viewport"]').content;
    document.querySelector('meta[name="viewport"]').content = "width=device-width,initial-scale=1,viewport-fit=cover,maximum-scale=1,user-scalable=no";
    document.documentElement.classList.add("editing-layout");
    $("#layout-message").textContent = "";
    $("#layout-button").replaceChildren(...this.profile.objects.map(object=>new Option(object.name,object.id)));
    this.buildScene();this.toggleTools(false);
    this.dialog.showModal();this.refreshPreview();this.select(this.selected);
  }
  buildScene() {
    const source = $("#game-screen"), clone = source.cloneNode(true);
    clone.removeAttribute("hidden");clone.classList.remove("screen");
    for (const element of [clone,...clone.querySelectorAll("[id]")]) element.removeAttribute("id");
    clone.id = "layout-stage";
    const header = clone.querySelector(".game-header");
    header.setAttribute("aria-label","配置編集");header.replaceChildren(this.heading,this.headerActions);
    // Never insert a cloned runtime iframe: it would start a second WASM instance.
    for(const iframe of clone.querySelectorAll("iframe"))iframe.remove();
    for(const overlay of clone.querySelectorAll(".resume-overlay,.n64-recovery-status"))overlay.remove();
    clone.classList.toggle("n64-game",this.profile.id==="n64");
    clone.querySelector(".touch-controls").hidden=this.profile.id!=="gb";
    clone.querySelector(".n64-controls").hidden=this.profile.id!=="n64";
    this.previewCanvas=clone.querySelector("canvas");this.previewCanvas.hidden=false;
    const canvas=this.profile.getCanvas();
    [this.previewCanvas.width,this.previewCanvas.height]=this.profile.id==="gb"&&canvas?[canvas.width,canvas.height]:this.profile.size;
    if(canvas)try{this.previewCanvas.getContext("2d").drawImage(canvas,0,0,this.previewCanvas.width,this.previewCanvas.height);}catch{}
    $("#layout-scene").replaceChildren(clone);
    this.previewFrame = clone;this.previewSurface = clone.querySelector(this.profile.surfaceSelector);this.previewSurface.id = "layout-preview";
    for (const object of this.profile.objects) {
      const element = this.profile.element(this.previewSurface,object);
      element.dataset.object = object.id;element.setAttribute("aria-label",object.name);
      if (["dpad","cbuttons","stick"].includes(object.id)) { element.setAttribute("role","button");element.tabIndex = 0; }
      let drag;
      element.onpointerdown = event => {
        if (drag) return;
        event.preventDefault();this.select(object.id);this.toggleTools(false);
        drag = {pointer:event.pointerId,x:event.clientX,y:event.clientY,mode:this.orientation,box:this.geometry(object),bounds:this.previewSurface.getBoundingClientRect()};
        element.setPointerCapture(event.pointerId);
      };
      element.onpointermove = event => {
        if (!drag || drag.pointer !== event.pointerId) return;
        if (drag.mode !== this.orientation) { drag = null;return; }
        event.preventDefault();
        const value = this.draft[this.orientation].objects[object.id];
        value.x = clamp(drag.box.x+event.clientX-drag.x,0,Math.max(0,drag.bounds.width-drag.box.w))/drag.bounds.width*100;
        value.y = clamp(drag.box.y+event.clientY-drag.y,0,Math.max(0,drag.bounds.height-drag.box.h))/drag.bounds.height*100;
        this.placePreview();
      };
      element.onpointerup = element.onpointercancel = element.onlostpointercapture = event => { if (drag?.pointer === event.pointerId) drag = null; };
      element.onkeydown = event => { if (["Enter","Space"].includes(event.code)) { event.preventDefault();this.select(object.id);this.toggleTools(true); } };
      element.onclick = () => this.select(object.id);
    }
  }
  refreshPreview() {
    if (!this.active || !this.dialog.open || !this.previewFrame) return;
    const changed = this.mode !== this.currentOrientation();this.mode = this.currentOrientation();
    fitGameCanvas(this.previewCanvas);
    this.placePreview();
    $("#layout-orientation").textContent = this.mode === "portrait" ? "縦画面の配置" : "横画面の配置";
    if (changed || !$("#layout-scale")) this.select(this.selected);
  }
  select(id) {
    this.selected = id;$("#layout-button").value = id;
    for (const child of this.previewSurface.querySelectorAll("[data-object]")) child.classList.toggle("selected",child.dataset.object === id);
    this.fields();this.placePreview();
  }
  geometry(object) {
    const bounds = this.previewSurface.getBoundingClientRect();
    return objectGeometry(object,this.draft[this.orientation].objects[object.id],bounds.width,bounds.height,this.orientation);
  }
  placePreview() { this.place(this.previewFrame,this.previewSurface,this.previewCanvas,this.draft[this.orientation],this.orientation); }
  fields() {
    const value = this.draft[this.orientation].objects[this.selected];
    const label = document.createElement("label"), input = document.createElement("input"), output = document.createElement("output");
    const object = this.profile.objects.find(object=>object.id === this.selected), bounds = this.previewSurface.getBoundingClientRect();
    const base = objectGeometry(object,{x:0,y:0,scale:1},bounds.width,bounds.height,this.orientation);
    const maximum = Math.floor(Math.min(2,bounds.width/base.w,bounds.height/base.h)*20)*5;
    value.scale = Math.min(value.scale,maximum/100);
    input.type = "range";input.min = 50;input.max = maximum;input.step = 5;input.value = value.scale*100;
    input.id = "layout-scale";output.textContent = `${Math.round(value.scale*100)}%`;
    input.oninput = () => { value.scale = Number(input.value)/100;output.textContent = `${input.value}%`;this.placePreview(); };
    label.append("スケール ",output,input);$("#layout-fields").replaceChildren(label);
  }
}
