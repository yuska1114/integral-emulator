// SPDX-License-Identifier: GPL-3.0-or-later
export const N64_BUTTONS={A:0,B:1,L:2,START:3,UP:4,DOWN:5,LEFT:6,RIGHT:7,CDOWN:8,CUP:9,CLEFT:10,CRIGHT:11,Z:12,R:13};
export const N64_KEY_ACTIONS=['A','B','START','Z','L','R','UP','DOWN','LEFT','RIGHT','CUP','CDOWN','CLEFT','CRIGHT','STICK_UP','STICK_DOWN','STICK_LEFT','STICK_RIGHT'];
export const N64_DEFAULT_KEYS=Object.freeze({A:'KeyJ',B:'KeyK',START:'Enter',Z:'Space',L:'KeyQ',R:'KeyE',UP:'ArrowUp',DOWN:'ArrowDown',LEFT:'ArrowLeft',RIGHT:'ArrowRight',CUP:'KeyI',CDOWN:'KeyL',CLEFT:'KeyU',CRIGHT:'KeyO',STICK_UP:'KeyW',STICK_DOWN:'KeyS',STICK_LEFT:'KeyA',STICK_RIGHT:'KeyD'});
export function normalizeN64Keys(saved){
 const result={},used=new Set();
 for(const action of N64_KEY_ACTIONS){const requested=saved?.[action],candidate=typeof requested==='string'&&/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(requested)&&!['Escape','Unidentified'].includes(requested)&&!used.has(requested)?requested:N64_DEFAULT_KEYS[action];const code=!used.has(candidate)?candidate:Object.values(N64_DEFAULT_KEYS).find(key=>!used.has(key));result[action]=code;used.add(code);}
 return result;
}
export class N64Controller {
  constructor(root,input){
    this.root=root;this.input=input;this.enabled=false;this.sources=new Map();this.axes=new Map();this.keys=new Set();this.stickPointer=null;this.padPointers=new Map();this.keyBindings=normalizeN64Keys();this.capture=null;
    for(const button of root.querySelectorAll('[data-n64-button]')){
      button.dataset.label=({UP:'▲',DOWN:'▼',LEFT:'◀',RIGHT:'▶',CUP:'▲',CDOWN:'▼',CLEFT:'◀',CRIGHT:'▶'})[button.dataset.n64Button]||button.dataset.n64Button;button.textContent='';
      if(button.closest('[data-n64-pad]'))continue;
      button.addEventListener('pointerdown',event=>{event.preventDefault();if(!this.enabled||event.button>0)return;button.setPointerCapture(event.pointerId);this.setButton('touch-'+event.pointerId,button.dataset.n64Button,true);});
      for(const type of ['pointerup','pointercancel','lostpointercapture'])button.addEventListener(type,event=>{event.preventDefault();this.setButton('touch-'+event.pointerId,button.dataset.n64Button,false);});
    }
    for(const pad of root.querySelectorAll('[data-n64-pad]')){
      const move=event=>{const hit=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-n64-button]'),source='touch-pad-'+event.pointerId,previous=this.sources.get(source);if(hit&&pad.contains(hit))this.setButton(source,hit.dataset.n64Button,true);else if(previous)this.setButton(source,previous.name,false);};
      pad.addEventListener('pointerdown',event=>{event.preventDefault();if(!this.enabled||event.button>0)return;this.padPointers.set(event.pointerId,pad);pad.setPointerCapture(event.pointerId);move(event);});
      pad.addEventListener('pointermove',event=>{if(this.padPointers.get(event.pointerId)===pad){event.preventDefault();move(event);}});
      for(const type of ['pointerup','pointercancel','lostpointercapture'])pad.addEventListener(type,event=>{this.padPointers.delete(event.pointerId);const source='touch-pad-'+event.pointerId,previous=this.sources.get(source);if(previous)this.setButton(source,previous.name,false);});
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
    if(down&&previous&&(previous.name!==name||previous.player!==player))this.setButton(source,previous.name,false,previous.player);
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
    if(player===0)this.knob.style.transform=`translate(${x*68}%,${-y*68}%)`;
  }
  move(event){const box=this.pad.getBoundingClientRect(),radius=box.width/2;this.setAxes('touch',[(event.clientX-box.left-radius)/(radius*.7),-(event.clientY-box.top-radius)/(radius*.7)]);}
  setKeys(saved){this.clear();this.keyBindings=normalizeN64Keys(saved);return {...this.keyBindings};}
  key(event,down){
    if(down&&this.capture){event.preventDefault();event.stopImmediatePropagation();const capture=this.capture;this.capture=null;capture(event.code==='Escape'?null:event.code);return;}
    if(!this.enabled||/^(INPUT|SELECT|TEXTAREA)$/.test(event.target?.tagName))return;
    const action=N64_KEY_ACTIONS.find(action=>this.keyBindings[action]===event.code);if(!action)return;event.preventDefault();
    if(action.startsWith('STICK_')){down?this.keys.add(event.code):this.keys.delete(event.code);const held=action=>this.keys.has(this.keyBindings[action])?1:0;this.setAxes('keys',[held('STICK_RIGHT')-held('STICK_LEFT'),held('STICK_UP')-held('STICK_DOWN')]);}
    else this.setButton('key-'+event.code,action,down);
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
  clear(){for(const [source,{name,player}] of [...this.sources])this.setButton(source,name,false,player);this.keys.clear();this.axes.clear();this.stickPointer=null;this.padPointers.clear();for(let player=0;player<4;player++)this.sendAxes(player);}
}
