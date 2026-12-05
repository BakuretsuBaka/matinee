// Moving around with a TV remote, a gamepad or the arrow keys ("spatial navigation"), and the 10-foot TV mode.
//
// Arrow keys move the focus to the nearest button, link or card in that direction; Enter (remote OK, gamepad A)
// opens it; Back / Escape (gamepad B) goes back. Gamepads are read with the Gamepad API and turned into the
// same keys, so the player's own shortcuts work too (←/→ seek, space play/pause).
//
// It's on in TV mode (Settings), on Android (only remotes and keyboards send arrow keys there), and once a
// gamepad is used. The player and Shorts keep their own arrow keys (seek / next clip).
import { isAndroid } from '../platform';
import { getPrefs, subscribePrefs } from '../store/prefs';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea, [tabindex]:not([tabindex="-1"])';
type Dir = 'up' | 'down' | 'left' | 'right';
const DIRS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

let gamepadUsed = false;

/** Android TV and similar: Android with no touch screen or mouse. */
export const looksLikeTv = () => isAndroid && window.matchMedia('(any-pointer: none)').matches;

export const tvModeOn = () => getPrefs().tvMode ?? looksLikeTv();
const navOn = () => tvModeOn() || isAndroid || gamepadUsed;

/** Pages whose arrow keys belong to the page (seek in the player, next clip in Shorts). */
const ownArrowKeys = () => /^#\/(watch|shorts)(\/|$)/.test(location.hash);

function visible(el: Element) {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const s = getComputedStyle(el);
  return s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[inert], [aria-hidden="true"]');
}

function candidates(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
}

/** The nearest focusable thing from `from` in direction `dir`. */
export function nearest(from: DOMRect, dir: Dir, items: HTMLElement[], self?: Element): HTMLElement | undefined {
  let best: HTMLElement | undefined;
  let bestScore = Infinity;
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  for (const el of items) {
    if (el === self || el.contains(self ?? null) || self?.contains(el)) continue;
    const r = el.getBoundingClientRect();
    let along: number; // distance in the direction of travel
    let across: number; // sideways gap (0 when they overlap)
    if (dir === 'down' || dir === 'up') {
      along = dir === 'down' ? r.top - from.bottom : from.top - r.bottom;
      if ((dir === 'down' ? r.top + r.height / 2 : cy) <= (dir === 'down' ? cy : r.top + r.height / 2)) continue;
      across = Math.max(0, r.left - from.right, from.left - r.right);
    } else {
      along = dir === 'right' ? r.left - from.right : from.left - r.right;
      if ((dir === 'right' ? r.left + r.width / 2 : cx) <= (dir === 'right' ? cx : r.left + r.width / 2)) continue;
      across = Math.max(0, r.top - from.bottom, from.top - r.bottom);
    }
    const score = Math.max(along, -8) + across * 3;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

// The element the remote moved to wears .nav-focus (styled like focus, but it also shows while the window
// is in the background, where :focus doesn't apply); it comes off when focus moves on.
function markFocus(el: Element | null) {
  document.querySelectorAll('.nav-focus').forEach((e) => e !== el && e.classList.remove('nav-focus'));
  el?.classList.add('nav-focus');
}

function focusEl(el: HTMLElement, dir: Dir) {
  el.focus({ preventScroll: true });
  markFocus(el);
  // keep the focused card well inside the screen, and its row scrolled to it
  el.scrollIntoView({ block: dir === 'up' || dir === 'down' ? 'center' : 'nearest', inline: 'nearest', behavior: 'smooth' });
}

function move(dir: Dir): boolean {
  const items = candidates();
  const current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : undefined;
  if (!current || !visible(current)) {
    // nothing focused yet: start with the first thing on screen in the page itself
    const first = items.find((el) => el.closest('main') && el.getBoundingClientRect().top >= 0) ?? items[0];
    if (first) focusEl(first, dir);
    return !!first;
  }
  const next = nearest(current.getBoundingClientRect(), dir, items, current);
  if (next) {
    focusEl(next, dir);
    return true;
  }
  if (dir === 'up' || dir === 'down') {
    // nothing further that way: scroll the page (long descriptions, comment lists)
    window.scrollBy({ top: (dir === 'down' ? 1 : -1) * window.innerHeight * 0.6, behavior: 'smooth' });
    return true;
  }
  return false;
}

function typingIn(el: EventTarget | null): el is HTMLElement {
  return el instanceof HTMLElement && (!!el.closest('textarea, [contenteditable]') || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'button', 'submit'].includes(el.type)));
}

function onKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !navOn()) return;
  const dir = DIRS[e.key];
  if (dir) {
    if (ownArrowKeys()) return;
    // in a text box, ←/→ move the cursor; ↑/↓ leave it
    if (typingIn(e.target) && (dir === 'left' || dir === 'right')) return;
    if (e.target instanceof HTMLSelectElement) return;
    if (move(dir)) e.preventDefault();
  } else if ((e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack') && !ownArrowKeys()) {
    // Back: close a menu first if one is open (they listen for Escape themselves), otherwise go back
    if (document.querySelector('.track-popover, .browse-sheet, .dropdown.open .dropdown-menu')) return;
    if (typingIn(e.target)) return (e.target as HTMLElement).blur();
    if (history.length > 1) history.back();
  }
}

// ---------- gamepads ----------

const REPEAT_DELAY = 380;
const REPEAT_EVERY = 110;
const held = new Map<string, number>(); // key -> next repeat time
let polling = false;

function press(key: string) {
  const target = (document.activeElement as HTMLElement | null) ?? document.body;
  const ev = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  target.dispatchEvent(ev);
  return ev;
}

function activate() {
  const el = document.activeElement as HTMLElement | null;
  if (el && el !== document.body && el.matches(FOCUSABLE)) el.click();
  else press(' '); // nothing focused (e.g. the player): play / pause
}

function poll() {
  const pads = navigator.getGamepads?.().filter((p): p is Gamepad => !!p) ?? [];
  if (!pads.length) {
    polling = false;
    return;
  }
  const now = performance.now();
  const down = new Set<string>();
  for (const p of pads) {
    const b = (i: number) => !!p.buttons[i]?.pressed;
    const [x = 0, y = 0] = p.axes;
    if (b(12) || y < -0.6) down.add('ArrowUp');
    if (b(13) || y > 0.6) down.add('ArrowDown');
    if (b(14) || x < -0.6) down.add('ArrowLeft');
    if (b(15) || x > 0.6) down.add('ArrowRight');
    if (b(0)) down.add('A');
    if (b(1)) down.add('Escape');
    if (b(9)) down.add(' ');
    if (b(4)) down.add('LB');
    if (b(5)) down.add('RB');
  }
  for (const key of down) {
    const next = held.get(key);
    const first = next === undefined;
    if (!first && now < next) continue;
    const repeats = key.startsWith('Arrow') || key === 'LB' || key === 'RB';
    if (!first && !repeats) continue;
    held.set(key, now + (first ? REPEAT_DELAY : REPEAT_EVERY));
    if (first && !gamepadUsed) {
      gamepadUsed = true;
      applyClasses();
    }
    if (key === 'A') activate();
    else if (key === 'LB' || key === 'RB') {
      // shoulder buttons: seek in the player, a page at a time elsewhere
      if (ownArrowKeys()) press(key === 'LB' ? 'ArrowLeft' : 'ArrowRight');
      else window.scrollBy({ top: (key === 'LB' ? -1 : 1) * window.innerHeight * 0.85, behavior: 'smooth' });
    } else press(key);
  }
  for (const key of [...held.keys()]) if (!down.has(key)) held.delete(key);
  requestAnimationFrame(poll);
}

function startPolling() {
  if (polling) return;
  polling = true;
  requestAnimationFrame(poll);
}

// ---------- page classes ----------

function applyClasses() {
  const root = document.documentElement;
  root.classList.toggle('tv-mode', tvModeOn());
  root.classList.toggle('remote-nav', navOn());
}

export function startRemoteNav() {
  applyClasses();
  subscribePrefs(applyClasses);
  // capture phase, so this sees arrow keys before pages do; it steps aside on the player and in Shorts
  window.addEventListener('keydown', onKey, true);
  document.addEventListener('focusin', (e) => markFocus(navOn() && e.target instanceof Element && e.target !== document.body ? e.target : null));
  document.addEventListener('pointerdown', () => markFocus(null), true);
  window.addEventListener('gamepadconnected', startPolling);
  if (navigator.getGamepads?.().some(Boolean)) startPolling();
}
