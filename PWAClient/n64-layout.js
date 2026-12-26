// SPDX-License-Identifier: GPL-3.0-or-later
import {objectGeometry} from './layout.js';
import {controlBounds,placeBox} from './screen.js';
export const N64_LAYOUT_OBJECTS=[
 {id:'dpad',name:'DPAD',selector:'.n64-dpad',width:120,height:120},
 {id:'cbuttons',name:'C BUTTONS',selector:'.n64-cbuttons',width:120,height:120},
 {id:'stick',name:'ANALOG STICK',selector:'[data-n64-stick]',width:88,height:88},
 {id:'a',name:'A',selector:'[data-n64-button="A"]',width:62,height:62},
 {id:'b',name:'B',selector:'[data-n64-button="B"]',width:62,height:62},
 {id:'l',name:'L',selector:'[data-n64-button="L"]',width:68,height:30},
 {id:'z',name:'Z',selector:'[data-n64-button="Z"]',width:68,height:30},
 {id:'start',name:'START',selector:'[data-n64-button="START"]',width:78,height:30},
 {id:'r',name:'R',selector:'[data-n64-button="R"]',width:68,height:30},
];
export function defaultN64Layout(orientation){
 const positions=orientation==='landscape'?[[1,25],[100,16],[20,100],[100,100],[82,100],[0,0],[15,0],[46,100],[100,0]]:[[0,16],[100,16],[34,100],[100,100],[64,100],[0,0],[26,0],[49,0],[100,0]];
 return {version:1,objects:Object.fromEntries(N64_LAYOUT_OBJECTS.map((o,i)=>[o.id,{x:positions[i][0],y:positions[i][1],scale:1}]))};
}
export function normalizeN64Layout(saved,orientation){
 const result=defaultN64Layout(orientation);
 if(saved?.version!==1)return result;
 for(const object of N64_LAYOUT_OBJECTS)for(const key of ['x','y','scale']){const v=saved.objects?.[object.id]?.[key];if(Number.isFinite(v))result.objects[object.id][key]=Math.min(key==='scale'?2:100,Math.max(key==='scale' ? .5 : 0,v));}
 return result;
}
const cells={UP:[1,0],LEFT:[0,1],RIGHT:[2,1],DOWN:[1,2],CUP:[1,0],CLEFT:[0,1],CRIGHT:[2,1],CDOWN:[1,2]};
export function placeN64Controls(frame,surface,canvas,layout,orientation){
 const bounds=controlBounds(frame,canvas,orientation);if(!bounds)return;placeBox(surface,bounds);
 for(const object of N64_LAYOUT_OBJECTS){
  const box=objectGeometry(object,layout.objects[object.id],bounds.w,bounds.h,orientation),element=surface.querySelector(object.selector);placeBox(element,box);
  if(object.id==='dpad'||object.id==='cbuttons')for(const button of element.querySelectorAll('[data-n64-button]')){const [x,y]=cells[button.dataset.n64Button];placeBox(button,{x:x*box.w/3,y:y*box.h/3,w:box.w/3,h:box.h/3});}
 }
}
export const N64_LAYOUT_PROFILE={id:'n64',title:'N64 配置編集',objects:N64_LAYOUT_OBJECTS,defaults:defaultN64Layout,normalize:normalizeN64Layout,surfaceSelector:'.n64-controls',size:[640,480],getCanvas:()=>document.querySelector('.n64-runtime')?.contentDocument?.querySelector('canvas'),getDisplay:()=>document.querySelector('.n64-runtime'),element:(surface,object)=>surface.querySelector(object.selector),place:placeN64Controls};
