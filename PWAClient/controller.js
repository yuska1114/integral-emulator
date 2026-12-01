// SPDX-FileCopyrightText: 2026 yuska (GitHub: @yuska1114)
// SPDX-License-Identifier: GPL-3.0-or-later
export const DEFAULT_KEYS = ["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "KeyX", "KeyZ", "ShiftRight", "Enter", "KeyF", "KeyT"];
export const KEY_NAMES = ["RIGHT", "LEFT", "UP", "DOWN", "A", "B", "SELECT", "START", "F · FAST / 1P", "T · TURBO / 2P"];

export class Controller {
  constructor(element, isPlaying) {
    this.element = element;
    this.keys = [...DEFAULT_KEYS];
    this.keyboard = new Set();
    this.pointers = new Map();
    this.latched = 0;
    this.speed = 1;
    this.turboButtons = 0;
    this.turboCapturing = false;
    this.isPlaying = isPlaying;
    this.capture = null;
    this.twoSlot = false;this.player = 0;
    for (const button of element.querySelectorAll?.('[data-key]') || []) {
      button.dataset.label = button.dataset.label || button.textContent;
      if (!button.hasAttribute('aria-label')) button.setAttribute('aria-label',button.dataset.label);
      // Generated labels have no selectable text nodes for iOS's loupe.
      button.textContent = '';
    }
    for (const name of ['touchstart','touchmove','touchend','contextmenu','selectstart','dragstart']) {
      element.addEventListener(name,event=>{
        if (this.isPlaying()) {
          if(event.cancelable)event.preventDefault();
          window.getSelection?.()?.removeAllRanges();
        }
      },{capture:true,passive:false});
    }
    window.addEventListener("keydown", event => {
      if (this.capture) {
        event.preventDefault();
        const capture = this.capture;
        this.capture = null;
        capture(event.code);
        return;
      }
      if (event.target.closest("input, select, textarea") || !isPlaying()) return;
      if (this.keys.includes(event.code)) {
        event.preventDefault();
        if (!this.keyboard.has(event.code)) this.press(this.keys.indexOf(event.code));
        this.keyboard.add(event.code);
      }
    });
    window.addEventListener("keyup", event => { this.keyboard.delete(event.code); if (event.code === this.keys[9] && ![...this.pointers.values()].includes(9)) this.turboCapturing = false; });
    window.addEventListener("blur", () => this.clear());
    element.addEventListener("pointerdown", event => this.movePointer(event));
    element.addEventListener("pointermove", event => {
      if (this.pointers.has(event.pointerId)) this.movePointer(event);
    });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
      element.addEventListener(name, event => { this.pointers.delete(event.pointerId); if (!this.keyboard.has(this.keys[9]) && ![...this.pointers.values()].includes(9)) this.turboCapturing = false; });
    }
  }
  movePointer(event) {
    if (!this.isPlaying()) return;
    event.preventDefault();
    if (event.type === 'pointerdown') this.element.setPointerCapture?.(event.pointerId);
    window.getSelection?.()?.removeAllRanges();
    let button = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-key]");
    if (button && this.element.contains && !this.element.contains(button)) button = null;
    if (!button) {
      this.pointers.set(event.pointerId, null);
      if (!this.keyboard.has(this.keys[9]) && ![...this.pointers.values()].includes(9)) this.turboCapturing = false;
      return;
    }
    if (event.type === "pointerdown" && !this.element.setPointerCapture) button.setPointerCapture(event.pointerId);
    const key = Number(button.dataset.key);
    if (this.pointers.get(event.pointerId) !== key) this.press(key);
    this.pointers.set(event.pointerId, key);
    if (!this.keyboard.has(this.keys[9]) && ![...this.pointers.values()].includes(9)) this.turboCapturing = false;
  }
  setTwoSlot(enabled) {
    this.twoSlot=enabled;this.player=0;this.speed=1;this.turboButtons=0;this.clear();this.refreshButtons();
  }
  setRoomMode(enabled) {
    this.roomMode=enabled;this.setTwoSlot(false);
    for (const button of elementButtons(this)) button.hidden=enabled;
  }
  choosePlayer(index) {
    if (this.player!==index) {this.clear();this.player=index;this.onPlayerChange?.(index);}
    this.refreshButtons();
  }
  press(key) {
    if (this.roomMode && key >= 8) return;
    if (this.twoSlot && (key===8 || key===9)) { this.choosePlayer(key-8);return; }
    if (key === 8) this.speed = this.speed >= 4 ? 1 : this.speed + 1;
    else if (key === 9) {
      if (this.turboButtons) { this.turboButtons = 0; this.turboCapturing = false; }
      else this.turboCapturing = true;
    } else if (key >= 0 && key < 8) { this.latched |= 1 << key; if (this.turboCapturing) this.turboButtons |= 1 << key; }
  }
  clear() {
    this.keyboard.clear();
    this.pointers.clear();
    this.latched = 0;
    this.turboCapturing = false;
  }
  mask() {
    let mask = this.latched;
    this.latched = 0;
    for (let index = 0; index < 8; index++) if (this.keyboard.has(this.keys[index])) mask |= 1 << index;
    for (const key of this.pointers.values()) if (key !== null && key < 8) mask |= 1 << key;
    for (const pad of navigator.getGamepads?.() || []) {
      if (!pad?.connected || pad.mapping !== "standard") continue;
      const buttons = [15, 14, 12, 13, 0, 1, 8, 9];
      buttons.forEach((button, key) => { if (pad.buttons[button]?.pressed) mask |= 1 << key; });
      if (pad.axes[0] > 0.4) mask |= 1;
      if (pad.axes[0] < -0.4) mask |= 2;
      if (pad.axes[1] < -0.4) mask |= 4;
      if (pad.axes[1] > 0.4) mask |= 8;
    }
    if (this.turboCapturing) this.turboButtons |= mask;
    if (this.turboButtons) {
      mask &= ~this.turboButtons;
      if (Math.floor(performance.now() / 67) % 2 === 0) mask |= this.turboButtons;
    }
    this.refreshButtons();
    return mask;
  }
  refreshButtons() {
    const state=`${this.twoSlot}:${this.player}:${this.speed}:${Boolean(this.turboButtons)}`;
    if (this.presentationState===state) return;
    this.presentationState=state;
    for (const button of elementButtons(this)) {
      const key=Number(button.dataset.key), chosen=this.twoSlot && key-8===this.player;
      button.classList.toggle("active",this.twoSlot ? chosen : key===8 ? this.speed!==1 : Boolean(this.turboButtons));
      button.classList.toggle("player-selected",chosen);
      button.setAttribute?.("aria-pressed",String(this.twoSlot ? chosen : key===8 ? this.speed!==1 : Boolean(this.turboButtons)));
      button.setAttribute?.("aria-label",this.twoSlot ? `${key===8?"1P":"2P"}画面に切り替え` : key===8 ? "FAST" : "TURBO");
      button.dataset.label=this.twoSlot ? key===8?"1P":"2P" : key===8 ? this.speed===1?"F":`F ×${this.speed}` : "T";
    }
  }

}

function elementButtons(controller) { return controller.element.querySelectorAll?.(".speed-buttons button") || []; }
