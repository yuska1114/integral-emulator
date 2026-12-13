// SPDX-License-Identifier: GPL-3.0-or-later
export const N64_BUTTONS={A:0,B:1,L:2,START:3,UP:4,DOWN:5,LEFT:6,RIGHT:7,CDOWN:8,CUP:9,CLEFT:10,CRIGHT:11,Z:12,R:13};
const KEYS={KeyJ:'A',KeyK:'B',Enter:'START',Space:'Z',KeyQ:'L',KeyE:'R',ArrowUp:'UP',ArrowDown:'DOWN',ArrowLeft:'LEFT',ArrowRight:'RIGHT',KeyI:'CUP',KeyL:'CDOWN',KeyU:'CLEFT',KeyO:'CRIGHT'};
export class N64Controller {
  constructor(root,input){
    this.root=root;this.input=input;this.enabled=false;this.sources=new Map();this.axes=new Map();this.keys=new Set();this.stickPointer=null;
    for(const button of root.querySelectorAll('[data-n64-button]')){
      button.dataset.label=button.dataset.n64Button;button.textContent='';
      button.addEventListener('pointerdown',event=>{event.preventDefault();if(!this.enabled||event.button>0)return;button.setPointerCapture(event.pointerId);this.setButton('touch-'+event.pointerId,button.dataset.n64Button,true);});
      for(const type of ['pointerup','pointercancel','lostpointercapture'])button.addEventListener(type,event=>{event.preventDefault();this.setButton('touch-'+event.pointerId,button.dataset.n64Button,false);});
    }
    this.pad=root.querySelector('[data-n64-stick]');this.knob=this.pad.querySelector('span');
    this.pad.addEventListener('pointerdown',event=>{event.preventDefault();if(!this.enabled||this.stickPointer!==null||event.button>0)return;this.stickPointer=event.pointerId;this.pad.setPointerCapture(event.pointerId);this.move(event);});
    this.pad.addEventListener('pointermove',event=>{if(this.stickPointer===event.pointerId){event.preventDefault();this.move(event);}});
    for(const type of ['pointerup','pointercancel','lostpointercapture'])this.pad.addEventListener(type,event=>{if(this.stickPointer===event.pointerId){this.stickPointer=null;this.setAxes('touch',[0,0]);}});
    for(const type of ['keydown','keyup'])window.addEventListener(type,event=>this.key(event,type==='keydown'));
    window.addEventListener('blur',()=>this.clear());document.addEventListener('visibilitychange',()=>{if(document.hidden)this.clear();});
    for(const type of ['contextmenu','selectstart','dragstart','touchstart','touchmove','touchend'])root.addEventListener(type,event=>{if(event.cancelable)event.preventDefault();window.getSelection?.()?.removeAllRanges();},{passive:false});
  }
  setEnabled(enabled){if(this.enabled===enabled)return;this.enabled=enabled;if(!enabled){this.clear();cancelAnimationFrame(this.timer);}else this.poll();}
  held(name,player){return [...this.sources.values()].some(value=>value.name===name&&value.player===player);}
  setButton(source,name,down,player=0){
    if(down&&!this.enabled)return;
    const previous=this.sources.get(source);if((!down&&!previous)||(down&&previous?.name===name&&previous.player===player))return;
    const before=this.held(name,player);
    down?this.sources.set(source,{name,player}):this.sources.delete(source);
    const held=this.held(name,player);if(before===held)return;
    this.input(player,N64_BUTTONS[name],held?1:0);
    if(player===0)this.root.querySelector(`[data-n64-button="${name}"]`)?.classList.toggle('held',held);
  }
  setAxes(source,xy,player=0){this.axes.set(source,{xy,player});this.sendAxes(player);}
  sendAxes(player){
    let x=0,y=0;for(const value of this.axes.values())if(value.player===player){x+=value.xy[0];y+=value.xy[1];}
    const length=Math.hypot(x,y);if(length>1){x/=length;y/=length;}
    const key=`${Math.round(x*32767)},${Math.round(y*32767)}`;this.lastAxes??=[];if(this.lastAxes[player]===key)return;this.lastAxes[player]=key;
    for(const [id,value] of [[16,Math.max(0,x)],[17,Math.max(0,-x)],[18,Math.max(0,-y)],[19,Math.max(0,y)]])this.input(player,id,Math.round(value*32767));
    if(player===0)this.knob.style.transform=`translate(${x*26}px,${-y*26}px)`;
  }
  move(event){const box=this.pad.getBoundingClientRect(),radius=box.width/2;this.setAxes('touch',[(event.clientX-box.left-radius)/(radius*.7),-(event.clientY-box.top-radius)/(radius*.7)]);}
  key(event,down){
    if(!this.enabled||/^(INPUT|SELECT|TEXTAREA)$/.test(event.target?.tagName))return;
    if(KEYS[event.code]){event.preventDefault();this.setButton('key-'+event.code,KEYS[event.code],down);}
    if(['KeyW','KeyA','KeyS','KeyD'].includes(event.code)){event.preventDefault();down?this.keys.add(event.code):this.keys.delete(event.code);this.setAxes('keys',[(this.keys.has('KeyD')?1:0)-(this.keys.has('KeyA')?1:0),(this.keys.has('KeyW')?1:0)-(this.keys.has('KeyS')?1:0)]);}
  }
  poll(){
    if(!this.enabled)return;
    const pads=Array.from(navigator.getGamepads?.()||[]).filter(pad=>pad?.connected&&pad.mapping==='standard').slice(0,4);
    for(let player=0;player<4;player++){
      const pad=pads[player],map={A:0,B:1,Z:6,L:4,R:5,START:9,UP:12,DOWN:13,LEFT:14,RIGHT:15};
      for(const [name,id] of Object.entries(map))this.setButton(`pad-${player}-${name}`,name,Boolean(pad?.buttons[id]?.pressed),player);
      for(const [name,value] of [['CLEFT',(pad?.axes[2]||0)<-.4],['CRIGHT',(pad?.axes[2]||0)>.4],['CUP',(pad?.axes[3]||0)<-.4],['CDOWN',(pad?.axes[3]||0)>.4]])this.setButton(`pad-${player}-${name}`,name,value,player);
      const axis=value=>Math.abs(value||0)<.15?0:value;this.setAxes('pad-'+player,[axis(pad?.axes[0]),-axis(pad?.axes[1])],player);
    }
    this.timer=requestAnimationFrame(()=>this.poll());
  }
  clear(){for(const [source,{name,player}] of [...this.sources])this.setButton(source,name,false,player);this.keys.clear();this.axes.clear();this.stickPointer=null;for(let player=0;player<4;player++)this.sendAxes(player);}
}
