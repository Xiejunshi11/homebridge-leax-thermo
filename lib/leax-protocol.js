function sumLow8(bytes) {
  let s = 0;
  for (const b of bytes) s = (s + b) & 0xFF;
  return s;
}

function u16(n) { return [(n >> 8) & 0xFF, n & 0xFF]; }

function hexByte(str) { return parseInt(str, 16) & 0xFF; }

function cToProtoPair(c) {
  const val = Math.round(c * 10);
  return [(val >> 8) & 0xFF, val & 0xFF];
}
function protoPairToC(hi, lo) {
  const v = ((hi << 8) | lo) & 0xFFFF;
  return v / 10.0;
}

function buildFrame(fc, dataBytes) {
  const len = u16(dataBytes.length);
  const body = [fc, ...len, ...dataBytes];
  const chk = sumLow8([0x55, ...body]);
  return Buffer.from([0x55, ...body, chk, 0xAA]);
}

function buildCtrlFrame(panelTypeHex, panelIdHex, parseType, pointId, valueBytes) {
  const data = [hexByte(panelTypeHex), hexByte(panelIdHex), parseType, pointId, ...valueBytes];
  return buildFrame(0x86, data);
}

function buildQueryFrame(panelIdHex) {
  return buildFrame(0x87, [hexByte(panelIdHex)]);
}

module.exports = {
  sumLow8, buildFrame, buildCtrlFrame, buildQueryFrame,
  cToProtoPair, protoPairToC, hexByte
};
