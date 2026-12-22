// Web'in KeyboardEvent.code değerini (ayarlarda saklanan bas-konuş tuşu)
// uiohook'un sistem genelindeki tuş koduna çevirir. Klavye düzeninden
// bağımsızdır: ikisi de tuşun fiziksel yerini anlatır.
const { UiohookKey } = require('uiohook-napi');

const SPECIAL = {
  ControlLeft: 'Ctrl', ControlRight: 'CtrlRight',
  ShiftLeft: 'Shift', ShiftRight: 'ShiftRight',
  AltLeft: 'Alt', AltRight: 'AltRight',
  MetaLeft: 'Meta', MetaRight: 'MetaRight',
};

// UiohookKey'de adı olmayan tuşlar (libuiohook VC_* kodları)
const EXTRA = {
  IntlBackslash: 0x0056, // Türkçe klavyede Z'nin solundaki < > tuşu
  Pause: 0x0E45,
  ContextMenu: 0x0E5D,
};

function codeToKeycode(code) {
  if (!code || typeof code !== 'string') return null;
  if (EXTRA[code] !== undefined) return EXTRA[code];
  let name = SPECIAL[code];
  if (!name) {
    if (/^Key[A-Z]$/.test(code)) name = code.slice(3);
    else if (/^Digit[0-9]$/.test(code)) name = code.slice(5);
    else name = code;
  }
  const kc = UiohookKey[name];
  return typeof kc === 'number' ? kc : null;
}

module.exports = { codeToKeycode };
