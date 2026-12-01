// In-page layout audit (runs inside the browser via page.evaluate). Returns the
// layout problems visible in the current viewport + scroll position:
//   offscreen-x     text/input running past the left/right screen edge
//   clipped-x/y     text cut by the box it sits in (scrolling boxes excepted)
//   truncated       text shortened with "…" / line-clamped
//   squashed-text   text crushed into a narrow column (a few chars per line)
//   input-overflow  a number wider than its input box
//   unreachable     content past the edge of a screen that can't scroll to it
//   overlap         text drawn over other text
//   text-under-button  text drawn under a button it isn't part of
//   image-distorted an image stretched out of its proportions
//   page-hscroll    the whole page scrolls sideways
// Only what a person actually sees counts: elements must be topmost at their
// own position, so screens parked offscreen and content under a sheet, modal
// or the tab bar are ignored; content inside a scroller is reachable by
// scrolling and is checked at each scroll position instead.
module.exports = function auditPage() {
  const W = innerWidth, H = innerHeight, out = [];
  const vis = (el) => {
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) < 0.05) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  // Ancestors that scroll horizontally (pagers, chip rows) or are translated offscreen own their overflow.
  const inHScroll = (el) => {
    for (let a = el.parentElement; a; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (/(auto|scroll)/.test(s.overflowX) && a.scrollWidth > a.clientWidth + 1) return true;
    }
    return false;
  };
  const fullyVisible = (el) => { // every ancestor down to body is visible
    for (let a = el; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.display === 'none' || s.visibility === 'hidden' || parseFloat(s.opacity) < 0.05) return false;
    }
    return true;
  };
  // Topmost at its own centre (or a few probe points): what a person actually sees.
  // Excludes content covered by a modal / sheet / tab bar and screens parked offscreen.
  const onTop = (el) => {
    const r = el.getBoundingClientRect();
    const pts = [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5]];
    return pts.some(([fx, fy]) => {
      const x = r.left + r.width * fx, y = r.top + r.height * fy;
      if (x < 0 || y < 0 || x >= W || y >= H) return false;
      const hit = document.elementFromPoint(x, y);
      return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
    });
  };
  const inYScroll = (el) => {
    for (let a = el.parentElement; a; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (/(auto|scroll)/.test(s.overflowY)) return true;
    }
    return false;
  };
  // adjustsFontSizeToFit text (marked data-fit by src/ui/Text on web) shrinks to
  // fit on iOS/Android; react-native-web can't, so its "…" here is web-only.
  const fitsOnDevice = (el) => !!el.closest('[data-fit="1"]');
  // Partly scrolled out of its scroller (passing under a fixed header): normal.
  const cutByScroller = (el) => {
    const r = el.getBoundingClientRect();
    for (let a = el.parentElement; a; a = a.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(a).overflowY)) {
        const ar = a.getBoundingClientRect();
        return r.top < ar.top - 1 || r.bottom > ar.bottom + 1;
      }
    }
    return false;
  };
  const label = (el) => (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const rectOf = (r) => [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  const onScreenY = (r) => r.bottom > 0 && r.top < H;

  if (document.documentElement.scrollWidth > W + 1) out.push({ kind: 'page-hscroll', detail: `page is ${document.documentElement.scrollWidth}px wide in a ${W}px viewport` });

  // Leaf text elements (RN-web Text → div/span with direct text).
  const isIcon = (el) => /^[\uE000-\uF8FF\s]+$/.test(el.textContent || '');
  const texts = [...document.querySelectorAll('body *')].filter((el) =>
    [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && vis(el) && fullyVisible(el) && !isIcon(el) && onTop(el));
  const inputs = [...document.querySelectorAll('input, textarea')].filter((el) => vis(el) && fullyVisible(el) && onTop(el));

  for (const el of [...texts, ...inputs]) {
    const r = el.getBoundingClientRect();
    if (!onScreenY(r) || inHScroll(el)) continue;
    if (r.left >= W || r.right <= 0) continue;   // entirely offscreen = a parked screen, not visible
    const t = label(el);
    // 1. Past the screen edge.
    if (r.right > W + 1.5 || r.left < -1.5) out.push({ kind: 'offscreen-x', text: t, rect: rectOf(r) });
    // 2. Clipped horizontally (or vertically by a non-scrolling box) by an ancestor.
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const s = getComputedStyle(a);
      const ar = a.getBoundingClientRect();
      const clipsX = s.overflowX !== 'visible', clipsY = s.overflowY === 'hidden' || s.overflowY === 'clip';
      if (clipsX && (r.right > ar.right + 1.5 || r.left < ar.left - 1.5) && !(/(auto|scroll)/.test(s.overflowX))) {
        out.push({ kind: 'clipped-x', text: t, rect: rectOf(r), by: rectOf(ar) }); break;
      }
      if (clipsY && !inYScroll(el) && (r.bottom > ar.bottom + 1.5 || r.top < ar.top - 1.5) && ar.height > 4) {
        out.push({ kind: 'clipped-y', text: t, rect: rectOf(r), by: rectOf(ar) }); break;
      }
    }
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
      // Typed value wider than the box (no room to show it).
      // Numbers must fit their box; long free text (addresses) scrolling inside a field is normal.
      if (el.value && /^[\d$.,\s-]{1,12}$/.test(el.value) && el.scrollWidth > el.clientWidth + 2) out.push({ kind: 'input-overflow', text: `${el.value} [${el.placeholder}]`, rect: rectOf(r) });
      if (r.width < 40) out.push({ kind: 'input-squashed', text: el.placeholder || el.value, rect: rectOf(r) });
      continue;
    }
    // 3. Truncated / line-clamped text.
    const s = getComputedStyle(el);
    if (!fitsOnDevice(el)) {
      if (el.scrollWidth > el.clientWidth + 1.5 && (s.textOverflow === 'ellipsis' || s.overflow !== 'visible'))
        out.push({ kind: 'truncated', text: t, rect: rectOf(r) });
      else if (el.scrollHeight > el.clientHeight + 2 && s.webkitLineClamp && s.webkitLineClamp !== 'none')
        out.push({ kind: 'truncated', text: t, rect: rectOf(r) });
    }
    // 4. Squashed into a narrow column (char-per-line wrapping).
    const lh = parseFloat(s.lineHeight) || parseFloat(s.fontSize) * 1.2;
    const lines = Math.round(r.height / lh);
    if (t.length >= 4 && lines >= 3 && r.width < Math.max(48, parseFloat(s.fontSize) * 3.2))
      out.push({ kind: 'squashed-text', text: t, rect: rectOf(r), lines });
  }

  // 4b. Unreachable: content past the bottom (or top) edge that cannot be scrolled to.
  //     Text inside a vertical scroller is reachable by scrolling — that's not a cut-off.
  //     Text past the edge of a NON-scrolling screen is: the user can never see it.
  {
    const all = [...document.querySelectorAll('body *')].filter((el) =>
      ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && !isIcon(el)) || el.tagName === 'INPUT' || el.getAttribute('role') === 'button');
    for (const el of all) {
      if (!vis(el) || !fullyVisible(el) || inYScroll(el) || inHScroll(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.left >= W || r.right <= 0) continue;                 // parked offscreen screen
      if (r.bottom > H + 1.5 || r.top < -1.5) {
        // Must not be hidden behind something else at its visible part (e.g. a closed sheet)
        const y = Math.min(Math.max(r.top + 2, 0), H - 1), x = Math.min(Math.max(r.left + r.width / 2, 0), W - 1);
        const hit = document.elementFromPoint(x, y);
        if (r.top < H && hit && !(hit === el || el.contains(hit) || hit.contains(el))) continue;
        out.push({ kind: 'unreachable', text: label(el) || '(button)', rect: rectOf(r) });
      }
    }
  }

  // 5. Text colliding with other text or with buttons.
  const boxes = texts.map((el) => ({ el, r: el.getBoundingClientRect() })).filter((b) => onScreenY(b.r) && !inHScroll(b.el));
  const area = (r) => Math.max(0, r.width) * Math.max(0, r.height);
  const inter = (a, b) => ({ width: Math.min(a.right, b.right) - Math.max(a.left, b.left), height: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) });
  // Inline text (a link inside a sentence) that wraps has a bounding box
  // spanning both lines; compare its actual line boxes instead.
  const lineOverlap = (ea, eb) => {
    let best = 0;
    for (const a of ea.getClientRects()) for (const b of eb.getClientRects()) best = Math.max(best, area(inter(a, b)));
    return best;
  };
  const seen = new Set();
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const A = boxes[i], B = boxes[j];
    if (A.el.contains(B.el) || B.el.contains(A.el)) continue;
    if (cutByScroller(A.el) || cutByScroller(B.el)) continue;
    if (area(inter(A.r, B.r)) <= 30) continue;
    const ov = lineOverlap(A.el, B.el);
    if (ov > 0.25 * Math.min(area(A.r), area(B.r)) && ov > 30) {
      // Ignore stacked/absolute decorative layers (e.g. a hero number under a "locked" overlay) only if one is nearly transparent.
      const key = label(A.el) + '|' + label(B.el); if (seen.has(key)) continue; seen.add(key);
      out.push({ kind: 'overlap', text: `"${label(A.el)}" ↔ "${label(B.el)}"`, rect: rectOf(A.r), with: rectOf(B.r) });
    }
  }
  const buttons = [...document.querySelectorAll('[role=button], button')].filter((b) => vis(b) && fullyVisible(b));
  for (const T of boxes) for (const btn of buttons) {
    if (btn.contains(T.el) || T.el.contains(btn)) continue;
    const br = btn.getBoundingClientRect(); if (!onScreenY(br) || br.width > W * 0.9) continue;
    const ov = area(inter(T.r, br));
    if (ov > 0.3 * Math.min(area(T.r), area(br)) && ov > 40)
      out.push({ kind: 'text-under-button', text: `"${label(T.el)}" under button "${label(btn) || '(icon)'}"`, rect: rectOf(T.r), with: rectOf(br) });
  }

  // 6. Distorted images: stretched backgrounds (RN-web Image) or <img> with mismatched ratio.
  for (const el of document.querySelectorAll('img, [style*="background-image"]')) {
    if (!vis(el)) continue;
    const r = el.getBoundingClientRect(); if (r.width < 8 || r.height < 8) continue;
    const s = getComputedStyle(el);
    let nw, nh;
    if (el.tagName === 'IMG') { nw = el.naturalWidth; nh = el.naturalHeight; if (/(cover|contain|scale-down)/.test(s.objectFit)) continue; }
    else { if (s.backgroundSize !== '100% 100%') continue; const img = el.querySelector('img') ; if (!img) continue; nw = img.naturalWidth; nh = img.naturalHeight; }
    if (!nw || !nh) continue;
    const skew = (r.width / r.height) / (nw / nh);
    if (skew > 1.04 || skew < 0.96) out.push({ kind: 'image-distorted', text: (el.src || '').split('/').pop().slice(0, 40), rect: rectOf(r), skew: +skew.toFixed(2) });
  }
  return out;
};
