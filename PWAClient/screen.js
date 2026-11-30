// SPDX-License-Identifier: GPL-3.0-or-later
// Shared by gameplay and the full-size layout editor.
export function positionCanvasOverlay(button, canvas) {
  const display = canvas.getBoundingClientRect(), parent = canvas.parentElement.getBoundingClientRect();
  Object.assign(button.style, {left:`${display.left-parent.left}px`,top:`${display.top-parent.top}px`,width:`${display.width}px`,height:`${display.height}px`});
}
export function fitGameCanvas(canvas) {
  const bounds = canvas.parentElement.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return;
  const style = getComputedStyle(canvas.parentElement);
  const height = bounds.height-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom);
  const ratio = canvas.width/canvas.height;
  const width = Math.floor(Math.min(bounds.width,Math.max(0,height)*ratio,640));
  canvas.style.width = `${width}px`;
  canvas.style.height = `${Math.floor(width/ratio)}px`;
}
export function controlBounds(frame, canvas, orientation) {
  const bounds = frame.getBoundingClientRect(), display = canvas.getBoundingClientRect();
  if (!bounds.width || !bounds.height || !display.height) return null;
  const style = getComputedStyle(frame);
  const left = parseFloat(style.paddingLeft), right = parseFloat(style.paddingRight);
  const top = orientation === "portrait" ? display.bottom-bounds.top+2 :
    frame.querySelector(".game-header").getBoundingClientRect().bottom-bounds.top+6;
  return {x:left,y:top,w:Math.max(1,bounds.width-left-right),h:Math.max(1,bounds.height-top-parseFloat(style.paddingBottom))};
}
export function placeBox(element, box) {
  for (const [key,property] of Object.entries({x:"left",y:"top",w:"width",h:"height"})) element.style[property] = `${box[key]}px`;
}
