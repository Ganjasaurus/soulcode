// Radial Quick-Wheel: 5 slots on an object, 3 on empty ground. Pure DOM + CSS transforms, pointer friendly.
const ICONS = {move: 'move', duplicate: 'copy', logic: 'bolt', color: 'sparkles', delete: 'trash', place: 'box', paint: 'layers', undo: 'undo'};
const RADIUS = 86, BUTTON = 52, PAD = 10;

export function createWheel({root, icon, t, onPick}) {
  let open = false;

  function close() {
    open = false;
    root.hidden = true;
    root.innerHTML = '';
  }

  function show(x, y, slots) {
    const n = slots.length, span = n === 3 ? 180 : 360, start = n === 3 ? -180 : -90;
    const reach = RADIUS + BUTTON / 2 + PAD;
    const w = window.innerWidth, h = window.innerHeight;
    let topSafe = 0;
    if (typeof getComputedStyle === 'function' && typeof document !== 'undefined' && document.documentElement) {
      const cap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cap-b'));
      if (isFinite(cap) && cap > 0) topSafe = cap;
    }
    // Keep the whole ring on screen and clear of the RedNote top capsule.
    const cx = Math.max(reach, Math.min(w - reach, x));
    const cy = Math.max(reach + topSafe, Math.min(h - reach, y));
    let html = '<button type="button" class="wheel-center" aria-label="' + t('wheel.close') + '" style="left:' + cx + 'px;top:' + cy + 'px">' + icon('close') + '</button>';
    for (let i = 0; i < n; i++) {
      const a = (start + (n === 3 ? (span / (n - 1)) * i : (span / n) * i)) * Math.PI / 180;
      const bx = Math.round(cx + Math.cos(a) * RADIUS), by = Math.round(cy + Math.sin(a) * RADIUS);
      const id = slots[i];
      html += '<button type="button" class="wheel-slot" data-wheel="' + id + '" style="left:' + bx + 'px;top:' + by + 'px">' + icon(ICONS[id] || 'sparkles') + '<span>' + t('wheel.' + id) + '</span></button>';
    }
    root.innerHTML = html;
    root.hidden = false;
    open = true;
    const buttons = root.querySelectorAll('[data-wheel]');
    for (let i = 0; i < buttons.length; i++) {
      buttons[i].onclick = e => { e.stopPropagation(); onPick(buttons[i].getAttribute('data-wheel')); };
    }
    root.querySelector('.wheel-center').onclick = e => { e.stopPropagation(); close(); };
  }

  root.addEventListener('click', e => { if (e.target === root) close(); });
  root.addEventListener('contextmenu', e => e.preventDefault());

  return {open: show, close, isOpen: () => open};
}
