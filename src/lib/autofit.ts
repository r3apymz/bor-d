// Keeps big figures on one line: if an amount is wider than its card, its font shrinks just enough
// to fit (never truncated, never split). Only touches elements that actually overflow.
const SELECTOR = '.stat-value:not(.is-text), .hero-amount';
const MIN_PX = 12;

function fit(el: HTMLElement) {
  el.style.fontSize = '';
  if (el.scrollWidth <= el.clientWidth + 1 || el.clientWidth === 0) return;
  const base = parseFloat(getComputedStyle(el).fontSize);
  let size = Math.max(MIN_PX, Math.floor(base * (el.clientWidth / el.scrollWidth)));
  el.style.fontSize = `${size}px`;
  // one corrective step for rounding / letter-spacing
  while (el.scrollWidth > el.clientWidth + 1 && size > MIN_PX) { size -= 1; el.style.fontSize = `${size}px`; }
}

let queued = false;
function fitAll() {
  if (queued) return;
  queued = true;
  // a short timer (not rAF) so it also settles while the window is in the background
  setTimeout(() => {
    queued = false;
    document.querySelectorAll<HTMLElement>(SELECTOR).forEach(fit);
  }, 16);
}

export function installAutoFit() {
  if (typeof window === 'undefined' || typeof MutationObserver === 'undefined') return;
  const mo = new MutationObserver(fitAll);
  mo.observe(document.body, { subtree: true, childList: true, characterData: true });
  window.addEventListener('resize', fitAll);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(fitAll).observe(document.body);
  fitAll();
}
