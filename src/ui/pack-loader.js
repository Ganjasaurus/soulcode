// Loads the lazy player pack with a <script> tag (no network API calls, no fetch). The pack file sets
// self.__SC_PLAYER_PACK__ = {version, js:'<player source>'}.
import {PLAYER_PACK_GLOBAL, PLAYER_PACK_PATH} from '../contracts.js';

let pending = null;

function current() {
  const pack = self[PLAYER_PACK_GLOBAL];
  return pack && typeof pack.js === 'string' && pack.js ? pack.js : '';
}

export function loadPlayerPack(timeoutMs) {
  const ready = current();
  if (ready) return Promise.resolve(ready);
  if (pending) return pending;
  pending = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    let settled = false;
    const finish = (ok, err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      s.onload = s.onerror = null;
      if (s.parentNode) s.parentNode.removeChild(s);
      pending = null;
      const js = ok ? current() : '';
      if (js) resolve(js); else reject(err || new Error('Player pack is missing'));
    };
    const timer = setTimeout(() => finish(false, new Error('Player pack timed out')), timeoutMs || 8000);
    s.onload = () => finish(true);
    s.onerror = () => finish(false, new Error('Player pack could not be loaded'));
    s.async = true;
    s.src = PLAYER_PACK_PATH;
    (document.head || document.documentElement).appendChild(s);
  });
  return pending;
}
