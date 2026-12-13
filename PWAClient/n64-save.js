// SPDX-License-Identifier: GPL-3.0-or-later
// Desktop stores one native cartridge battery; libretro's combined .srm is never uploaded.
export function cartridgeSave(original, type, data) {
  const sizes = [512, 2048, 32768, 131072, 0, 0];
  if (!Number.isInteger(type) || type < 0 || type >= sizes.length) throw new Error("N64のSAV形式を確認できません。");
  const size = sizes[type];
  if (!(original instanceof Uint8Array) || original.length > 131072 || original.length < size || data.length !== size) throw new Error("N64のSAVサイズが一致しません。サーバーのSAVは変更していません。");
  const result = original.slice();
  result.set(data);
  return result;
}
export function transferBattery(rom, original, now = Date.now()) {
  if (!(rom instanceof Uint8Array) || rom.length < 32768 || !(original instanceof Uint8Array)) throw new Error("Transfer PakのROM / SAVが不正です。");
  const type = rom[0x147], code = rom[0x149];
  // These are the MBCs implemented by the pinned Mupen GB cartridge reader.
  if (![0,1,2,3,5,6,8,9,0x0f,0x10,0x11,0x12,0x13,0x19,0x1a,0x1b,0x1c,0x1d,0x1e,0xfc].includes(type)) throw new Error("このGBカートリッジ形式はTransfer Pakで使用できません。");
  const sizes = [0,2048,8192,32768,131072,65536];
  if (code >= sizes.length) throw new Error("Transfer PakのGB RAM容量が不正です。");
  const ramSize = type === 5 || type === 6 ? 512 : sizes[code];
  const hasRTC = type === 0x0f || type === 0x10;
  if (original.length !== ramSize && original.length !== ramSize + 48) throw new Error("Transfer PakのSAVサイズがROMと一致しません。");
  let rtc = null;
  if (hasRTC) {
    if(original.length!==ramSize+48)throw new Error('Transfer PakのRTCが不足しています。SAVは変更していません。');
    rtc = original.slice(ramSize);
    const view = new DataView(rtc.buffer,rtc.byteOffset,48), last = view.getBigUint64(40,true);
    const valid = offset => view.getUint32(offset,true) < 60 && view.getUint32(offset+4,true) < 60 && view.getUint32(offset+8,true) < 24 && view.getUint32(offset+12,true) <= 255 && !(view.getUint32(offset+16,true) & ~0xc1);
    if (!valid(0) || !valid(20) || last < 852076800n || last > BigInt(Math.floor(now/1000))) {
      throw new Error('Transfer PakのRTCが不正です。SAVは変更していません。');
    }
  }
  return {ramSize,hasRTC,ram:original.slice(0,ramSize),rtc,original:original.slice()};
}
export function transferSave(battery, ram, rtc) {
  if (ram.length !== battery.ramSize || (battery.hasRTC && rtc?.length !== 48)) throw new Error("Transfer PakのSAVを取得できません。終了せず再試行してください。");
  // Match Desktop's staging merge: preserve any opaque non-RTC tail verbatim.
  const result = battery.hasRTC ? new Uint8Array(battery.ramSize+48) : battery.original.slice();
  result.set(ram);
  if (battery.hasRTC) result.set(rtc,battery.ramSize);
  return result;
}
