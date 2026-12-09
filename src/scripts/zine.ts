// The zine reader: shows a trip's zine as a book lying open, and turns its pages like paper.
//
// How a turn is drawn: the corner you pull follows your finger. The fold line sits halfway
// between where the corner started and where it is now, so the page bends at an angle when you
// pull up or down. The lifted part rolls over a soft curve (thin bands, each tilted a little
// further round), then lies back across the page showing its other side. The roll flattens out
// near the spine, so the page never comes loose from the binding.
//
// On wide screens two pages show side by side. On narrow screens (phones) one page shows at a
// time and the turned page slides off to the left.

type Pt = { x: number; y: number };
type Turn = {
  dir: 1 | -1;            // 1 = forward (the right page lifts), -1 = back (the left page lifts)
  reverse: boolean;       // one-page view going back: the page comes back in from the left
  to: number;             // the spread (two-page view) or page (one-page view) after the turn
  W: number; H: number;
  sx: number;             // where the spine is, in the turning page's own coordinates
  C: Pt; P: Pt; G: Pt;    // the corner's resting place, where it is drawn, where it is heading
  mode: 'follow' | 'glide' | 'landing';
  peek?: boolean;
  speed?: number; r?: number;
  pending?: () => void;
  leaf?: HTMLElement;
  els?: Els;
};
type Els = { ff: HTMLElement; cast: HTMLElement; bw: HTMLElement; bl: HTMLElement; cs: HTMLElement[]; cb: HTMLElement[] };

const BANDS = 12;
const TURN_MS = 1150;
const LIFT = 0.16;
const FOLLOW = 0.3;
const EMPTY = 'polygon(0 0, 0 0, 0 0)';
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const easeInOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const easeOut = (k: number) => 1 - Math.pow(1 - k, 3);
const polygon = (pts: Pt[]) => (pts.length < 3 ? EMPTY : 'polygon(' + pts.map((p) => p.x.toFixed(1) + 'px ' + p.y.toFixed(1) + 'px').join(', ') + ')');
const m3 = (A: number[]) => 'matrix3d(' + A.map((v) => v.toFixed(5)).join(',') + ')';
function mul(A: number[], B: number[]) {       // 4x4, column-major, as CSS matrix3d expects
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let v = 0; for (let k = 0; k < 4; k++) v += A[k * 4 + r] * B[c * 4 + k]; o[c * 4 + r] = v;
  }
  return o;
}
const div = (cls: string, style = '') => { const d = document.createElement('div'); d.className = cls; if (style) d.style.cssText = style; return d; };

function setup(root: HTMLElement) {
  if (root.dataset.ready) return;
  root.dataset.ready = '1';
  const store = Array.from(root.querySelectorAll<HTMLElement>('[data-zine-store] > [data-page]'));
  const book = root.querySelector<HTMLElement>('[data-book]')!;
  const cells = { L: root.querySelector<HTMLElement>('[data-cell="L"]')!, R: root.querySelector<HTMLElement>('[data-cell="R"]')! };
  const slots = { L: cells.L.querySelector<HTMLElement>('[data-slot]')!, R: cells.R.querySelector<HTMLElement>('[data-slot]')! };
  const counter = root.querySelector<HTMLElement>('[data-counter]')!;
  const prevBtn = root.querySelector<HTMLButtonElement>('[data-prev]')!;
  const nextBtn = root.querySelector<HTMLButtonElement>('[data-next]')!;
  const dotsBox = root.querySelector<HTMLElement>('[data-dots]')!;
  const N = store.length;
  const spreads = 1 + Math.ceil((N - 1) / 2);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const narrow = matchMedia('(max-width: 720px)');

  let single = narrow.matches;
  let at = 0;                 // spread (two-page view) or page (one-page view)
  let t: Turn | null = null;
  let raf = 0;
  let drag: null | { id: number; dir: 1 | -1; x0: number; y0: number; k: number; lx: number; lt: number; v: number; started: boolean; bottom: boolean; base: Pt | null; reverse: boolean } = null;

  // ---------- which pages show where ----------
  const spreadPages = (s: number): [number | null, number | null] => (s === 0 ? [null, 0] : [2 * s - 1, 2 * s < N ? 2 * s : null]);
  const lastAt = () => (single ? N - 1 : spreads - 1);
  const clone = (i: number | null) => {
    if (i == null || !store[i]) return null;
    const node = store[i].firstElementChild!.cloneNode(true) as HTMLElement;
    node.querySelectorAll('img').forEach((im) => { im.loading = 'eager'; im.draggable = false; });
    return node;
  };
  const paper = () => div('zine-paper');
  function fill(slot: HTMLElement, i: number | null) {
    slot.replaceChildren(...[clone(i)].filter(Boolean) as HTMLElement[]);
    slot.parentElement!.classList.toggle('is-empty', i == null);
  }
  function show(left: number | null, right: number | null) {
    if (single) { fill(slots.R, right); fill(slots.L, null); }
    else { fill(slots.L, left); fill(slots.R, right); }
  }
  function label(a: number) {
    if (single) return a === 0 ? 'Cover' : a === N - 1 ? 'Back cover' : `Page ${a + 1} of ${N}`;
    if (a === 0) return 'Cover';
    if (a === spreads - 1) return `Page ${N - 1} · Back cover`;
    const [l, r] = spreadPages(a);
    return `Pages ${(l ?? 0) + 1}–${(r ?? 0) + 1} of ${N}`;
  }
  function settle() {
    if (single) show(null, at);
    else { const [l, r] = spreadPages(at); show(l, r); }
    book.classList.toggle('is-single', single);
    book.classList.toggle('is-closed', !single && at === 0);
    counter.textContent = label(at);
    prevBtn.disabled = at === 0;
    nextBtn.disabled = at === lastAt();
    renderDots();
    warm();
  }
  function renderDots() {
    const count = single ? N : spreads;
    // Too many to show as dashes (a long zine, or one page at a time): a thin progress line instead.
    const many = count > 18;
    dotsBox.classList.toggle('is-bar', many);
    if (many) {
      if (!dotsBox.querySelector('i')) dotsBox.replaceChildren(document.createElement('i'));
      (dotsBox.firstElementChild as HTMLElement).style.width = `${((at + 1) / count) * 100}%`;
      dotsBox.setAttribute('aria-hidden', 'true');
      return;
    }
    dotsBox.removeAttribute('aria-hidden');
    if (dotsBox.querySelector('i')) dotsBox.replaceChildren();
    if (dotsBox.childElementCount !== count) {
      dotsBox.replaceChildren(...Array.from({ length: count }, (_, i) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'zine-dot';
        b.addEventListener('click', () => { if (!t) { at = i; settle(); } });
        return b;
      }));
    }
    Array.from(dotsBox.children).forEach((b, i) => {
      (b as HTMLElement).setAttribute('aria-label', 'Go to ' + label(i));
      if (i === at) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
  }
  // Start loading the photos of the next and previous few pages, so turning never shows a gap.
  function warm() {
    const centre = single ? at : at * 2;
    for (let i = Math.max(0, centre - 3); i <= Math.min(N - 1, centre + 4); i++) {
      store[i].querySelectorAll('img').forEach((im) => { if (im.loading !== 'eager') im.loading = 'eager'; });
    }
  }

  // ---------- starting a turn ----------
  function begin(dir: 1 | -1, bottom: boolean, mode: Turn['mode'], reverse = false): Turn | null {
    if (t) return null;
    const to = reverse ? at - 1 : at + dir;
    if (to < 0 || to > lastAt()) return null;
    const cell = single ? cells.R : dir > 0 ? cells.R : cells.L;
    const W = cell.clientWidth, H = cell.clientHeight;
    const C = { x: dir > 0 ? W : 0, y: bottom ? H : 0 };
    const start = reverse ? { x: -W, y: C.y } : { ...C };
    t = { dir, reverse, to, W, H, sx: dir > 0 ? 0 : W, C, P: { ...start }, G: { ...start }, mode, speed: 0 };

    // What the turning sheet shows on each side, and what lies underneath it.
    let front: number | null, back: number | null;
    if (single) {
      front = reverse ? at - 1 : at;
      back = null;
      if (!reverse) show(null, at + 1);
    } else {
      const [l, r] = spreadPages(at), [nl, nr] = spreadPages(to);
      if (dir > 0) { front = r; back = nl; show(l, nr); }
      else { front = l; back = nr; show(nl, r); }
      book.classList.remove('is-closed');
    }
    t.leaf = buildLeaf(front, back, dir, cell);
    cell.appendChild(t.leaf);
    paint();
    return t;
  }

  function buildLeaf(front: number | null, back: number | null, dir: 1 | -1, cell: HTMLElement) {
    const leaf = div('zine-leaf');
    const spineF = dir > 0 ? 'zine-spine-l' : 'zine-spine-r';   // the shading along the spine, on each side of the sheet
    const spineB = dir > 0 ? 'zine-spine-r' : 'zine-spine-l';
    const face = (i: number | null) => clone(i) ?? paper();
    const cast = div('zine-cast'); cast.appendChild(div('zine-band'));
    const ff = div('zine-ff'); ff.append(face(front), div(spineF));
    const cs: HTMLElement[] = [], cb: HTMLElement[] = [];
    const W = cell.clientWidth, H = cell.clientHeight;
    for (let k = 0; k < BANDS; k++) {
      for (const [list, i] of [[cs, front], [cb, back]] as const) {
        const strip = div('zine-strip');
        const pin = div('zine-pin', `width:${W}px;height:${H}px`);
        pin.append(face(i), div('zine-shade'));
        strip.appendChild(pin);
        list.push(strip);
      }
    }
    const bw = div('zine-bw'), bl = div('zine-bl');
    bl.append(face(back), div(spineB), div('zine-band'));
    bw.appendChild(bl);
    leaf.append(cast, ff, ...cs, ...cb, bw);
    if (t) t.els = { ff, cast, bw, bl, cs, cb };
    return leaf;
  }

  // ---------- drawing the sheet ----------
  function clampP(P: Pt): Pt {
    const T = t!;
    let p = { x: P.x, y: T.C.y > 0 ? Math.min(P.y, T.H) : Math.max(P.y, 0) };
    const near = { x: T.sx, y: T.C.y }, far = { x: T.sx, y: T.H - T.C.y };
    let dx = p.x - near.x, dy = p.y - near.y, d = Math.hypot(dx, dy);
    if (d > T.W) p = { x: near.x + dx * T.W / d, y: near.y + dy * T.W / d };
    const D = Math.hypot(T.W, T.H);
    dx = p.x - far.x; dy = p.y - far.y; d = Math.hypot(dx, dy);
    if (d > D) p = { x: far.x + dx * D / d, y: far.y + dy * D / d };
    return p;
  }

  function paint() {
    const T = t;
    if (!T || !T.els) return;
    const E = T.els;
    const hideBands = () => { E.cs.concat(E.cb).forEach((el) => { el.style.visibility = 'hidden'; }); };
    const { W, H, C } = T;
    const P = clampP(T.P);
    const vx = C.x - P.x, vy = C.y - P.y, len = Math.hypot(vx, vy);
    if (len < 0.5) {
      E.ff.style.clipPath = 'none'; E.bl.style.clipPath = EMPTY; E.cast.style.clipPath = EMPTY;
      E.bw.style.filter = 'none'; hideBands();
      return;
    }
    const m = { x: vx / len, y: vy / len }, h = len / 2;
    const M = { x: (P.x + C.x) / 2, y: (P.y + C.y) / 2 };
    const mM = m.x * M.x + m.y * M.y;
    const U = (X: Pt) => X.x * m.x + X.y * m.y - mM;   // distance along the pull, from the crease
    const rect = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
    const cut = (poly: Pt[], c: number, side: number) => {
      const out: Pt[] = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const va = (U(a) - c) * side, vb = (U(b) - c) * side;
        if (va >= 0) out.push(a);
        if ((va >= 0) !== (vb >= 0)) { const k = va / (va - vb); out.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }); }
      }
      return out;
    };
    const flip = (p: Pt) => ({ x: W - p.x, y: p.y });

    // The roll: soft, looser when moving fast, never so large that the spine would lift.
    const spineGap = Math.min(-U({ x: T.sx, y: 0 }), -U({ x: T.sx, y: H }));
    const want = W * (0.05 + 0.06 * clamp(T.speed || 0, 0, 1));
    T.r = T.r == null ? want : T.r + (want - T.r) * 0.2;
    const R = Math.max(0, Math.min(T.r, 0.6 * h, (2 / Math.PI) * Math.max(0, spineGap)));
    const ua = -Math.PI * R / 2, ub = ua + Math.PI * R;
    const prog = clamp(len / (2 * W), 0, 1);
    const f = clamp((1 - prog) * 3, 0, 1);              // shadows fade out as the page lands

    E.ff.style.clipPath = polygon(cut(rect, ua, -1));

    // The part lying back across the page: the other side of the sheet, mirrored over the crease.
    const a = 1 - 2 * m.x * m.x, b = -2 * m.x * m.y, d = 1 - 2 * m.y * m.y;
    const tx = 2 * mM * m.x, ty = 2 * mM * m.y;
    E.bw.style.transform = `matrix(${[-a, -b, b, d, a * W + tx, b * W + ty].map((v) => v.toFixed(4)).join(',')})`;
    E.bl.style.clipPath = polygon(cut(rect, ub, 1).map(flip));
    E.bw.style.filter = f > 0.02 ? `drop-shadow(0 0 ${(16 * f).toFixed(1)}px rgba(0,0,0,${(0.3 * f).toFixed(3)}))` : 'none';
    const big = 4 * Math.max(W, H);
    const place = (band: HTMLElement, at: Pt, angle: number) => {
      band.style.left = at.x + 'px'; band.style.top = (at.y - big / 2) + 'px';
      band.style.width = big + 'px'; band.style.height = big + 'px';
      band.style.transform = `rotate(${angle}rad)`;
    };
    const bb = E.bl.lastElementChild as HTMLElement;
    place(bb, flip({ x: M.x + ub * m.x, y: M.y + ub * m.y }), Math.atan2(m.y, -m.x));
    const soft = 1 - clamp(R / (0.12 * W), 0, 1);
    bb.style.background = `linear-gradient(90deg, rgba(0,0,0,${((0.08 + 0.2 * soft) * f).toFixed(3)}) 0px, rgba(255,255,255,${(0.08 * f).toFixed(3)}) ${(12 + 0.12 * h).toFixed(1)}px, rgba(0,0,0,0) ${(30 + 0.4 * h).toFixed(1)}px)`;

    // Shadow on the page underneath, strongest right under the roll.
    E.cast.style.clipPath = polygon(cut(rect, ua, 1));
    const cb = E.cast.lastElementChild as HTMLElement;
    place(cb, { x: M.x + ua * m.x, y: M.y + ua * m.y }, Math.atan2(m.y, m.x));
    const reach = Math.min(Math.PI * R + 0.6 * h, 0.45 * W) + 10;
    cb.style.background = `linear-gradient(90deg, rgba(0,0,0,${(0.45 * f).toFixed(3)}) 0px, rgba(0,0,0,${(0.15 * f).toFixed(3)}) ${(reach * 0.35).toFixed(1)}px, rgba(0,0,0,0) ${reach.toFixed(1)}px)`;

    // The roll itself: narrow bands lying along the crease, each tilted a little further round.
    // They are projected flat here (no browser 3D), drawn in order from the bottom of the roll up.
    if (R < 0.5) { hideBands(); return; }
    const step = Math.PI * R / BANDS;
    const MIR = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, W, 0, 0, 1];
    const w = { x: -m.y, y: m.x };
    const mb = { x: -m.x, y: m.y }, wb = { x: w.x, y: -w.y };
    const long = 2 * Math.hypot(W, H);
    const frame = (o: Pt, p: Pt, q: Pt) => [p.x, p.y, 0, 0, q.x, q.y, 0, 0, 0, 0, 1, 0, o.x, o.y, 0, 1];
    const unframe = (o: Pt, p: Pt, q: Pt) => `matrix(${[p.x, q.x, p.y, q.y, -(o.x * p.x + o.y * p.y), -(o.x * q.x + o.y * q.y)].map((v) => v.toFixed(4)).join(',')})`;
    for (let k = 0; k < BANDS; k++) {
      const d0 = k * step, th = (k + 0.5) * step / R;
      const cos = Math.cos(th), sin = Math.sin(th), al = cos - 1;
      const c0 = ua + d0, u0 = ua + R * Math.sin(d0 / R), z0 = R * (1 - Math.cos(d0 / R));
      const K1 = u0 - c0 * cos - al * mM, K2 = z0 - c0 * sin - sin * mM;
      const S = [1 + al * m.x * m.x, al * m.x * m.y, sin * m.x, 0, al * m.x * m.y, 1 + al * m.y * m.y, sin * m.y, 0,
        -sin * m.x, -sin * m.y, cos, 0, m.x * K1, m.y * K1, K2, 1];
      const o = { x: M.x + (c0 - 0.6) * m.x - (long / 2) * w.x, y: M.y + (c0 - 0.6) * m.y - (long / 2) * w.y };
      const ob = flip({ x: o.x + long * w.x, y: o.y + long * w.y });
      const front = E.cs[k], back = E.cb[k];
      front.style.visibility = cos >= 0 ? 'visible' : 'hidden';
      back.style.visibility = cos >= 0 ? 'hidden' : 'visible';
      for (const el of [front, back]) { el.style.width = (step + 1.2).toFixed(2) + 'px'; el.style.height = long.toFixed(0) + 'px'; }
      front.style.transform = m3(mul(S, frame(o, m, w)));
      (front.firstElementChild as HTMLElement).style.transform = unframe(o, m, w);
      back.style.transform = m3(mul(mul(S, MIR), frame(ob, mb, wb)));
      (back.firstElementChild as HTMLElement).style.transform = unframe(ob, mb, wb);
      ((front.firstElementChild as HTMLElement).lastElementChild as HTMLElement).style.background = `rgba(0,0,0,${(0.3 * (1 - cos) * f).toFixed(3)})`;
      ((back.firstElementChild as HTMLElement).lastElementChild as HTMLElement).style.background = `rgba(0,0,0,${(0.26 * (1 + cos) * f).toFixed(3)})`;
    }
  }

  // ---------- moving the sheet ----------
  function follow() {
    cancelAnimationFrame(raf);
    const step = () => {
      if (!t || t.mode !== 'follow') return;
      const nx = t.P.x + (t.G.x - t.P.x) * FOLLOW, ny = t.P.y + (t.G.y - t.P.y) * FOLLOW;
      t.speed = 0.8 * (t.speed || 0) + 0.2 * (Math.hypot(nx - t.P.x, ny - t.P.y) / 25);
      t.P = { x: nx, y: ny };
      paint();
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }
  // Glide the corner to the far side (`over`) or back to where it started.
  function glide(over: boolean, ms: number, lift: number, ease: (k: number) => number) {
    const T = t;
    if (!T) return;
    cancelAnimationFrame(raf);
    T.mode = 'glide';
    const from = clampP(T.P);
    const to = over ? { x: 2 * T.sx - T.C.x, y: T.C.y } : { ...T.C };
    if (still) ms = 1;
    const up = T.C.y > 0 ? -1 : 1;
    const start = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / ms), e = ease(k);
      const np = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e + up * lift * T.H * Math.sin(Math.PI * e) };
      T.speed = 0.8 * (T.speed || 0) + 0.2 * (Math.hypot(np.x - T.P.x, np.y - T.P.y) / 25);
      T.P = np;
      paint();
      if (k < 1) raf = requestAnimationFrame(step);
      else end(T.reverse ? !over : over);
    };
    raf = requestAnimationFrame(step);
  }
  // The turn is over. If it went through, put the new pages in the book underneath the sheet
  // first, and only take the sheet away once their photos are drawn, so nothing flickers.
  function end(turned: boolean) {
    const T = t;
    if (!T) return;
    T.mode = 'landing';
    if (turned) at = T.to;
    settle();
    const imgs = Array.from(book.querySelectorAll<HTMLImageElement>('[data-slot] img'));
    const ready = imgs.map((im) => (im.decode ? im.decode().catch(() => {}) : Promise.resolve()));
    Promise.race([Promise.all(ready), new Promise((r) => setTimeout(r, 400))]).then(() => requestAnimationFrame(() => requestAnimationFrame(() => {
      T.leaf?.remove();
      if (t === T) t = null;
    })));
  }
  function tap(dir: 1 | -1, bottom = true) {
    if (single && dir < 0) {
      const T = begin(1, bottom, 'glide', true);
      if (T) glide(false, TURN_MS, LIFT, easeInOut);
      return;
    }
    if (begin(dir, bottom, 'glide')) glide(true, TURN_MS, LIFT, easeInOut);
  }

  // ---------- pointer ----------
  function local(e: PointerEvent, cell: HTMLElement) {
    const r = cell.getBoundingClientRect();
    const k = cell.clientWidth / (r.width || 1);
    return { k, x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k, h: r.height * k };
  }
  function down(e: PointerEvent, side: 'L' | 'R') {
    if (e.button > 0 || (e.target as HTMLElement).closest('a')) return;
    if (t && t.mode !== 'follow') return;
    const cell = cells[side];
    const l = local(e, cell);
    const dir: 1 | -1 = single ? 1 : side === 'R' ? 1 : -1;
    drag = { id: e.pointerId, dir, x0: e.clientX, y0: e.clientY, k: l.k, lx: e.clientX, lt: e.timeStamp, v: 0, started: false, bottom: l.y > l.h / 2, base: null, reverse: false };
    if (t && t.peek) { t.peek = false; drag.started = true; drag.base = { ...t.G }; drag.dir = t.dir; }
    try { cell.setPointerCapture(e.pointerId); } catch { /* fine without */ }
  }
  function move(e: PointerEvent, side: 'L' | 'R') {
    const d = drag;
    if (!d) { hover(e, side); return; }
    if (e.pointerId !== d.id) return;
    const ddx = (e.clientX - d.x0) * d.k, ddy = (e.clientY - d.y0) * d.k;
    if (!d.started) {
      if (Math.abs(ddx) < 7) return;
      // One-page view: pulling right brings the previous page back.
      if (single && ddx > 0) {
        const T = begin(1, d.bottom, 'follow', true);
        if (!T) { drag = null; return; }
        d.reverse = true; d.base = { ...T.P };
      } else {
        if ((d.dir > 0 ? -ddx : ddx) < 0) { drag = null; return; }
        const T = begin(d.dir, d.bottom, 'follow');
        if (!T) { drag = null; return; }
        d.base = { ...T.C };
      }
      d.started = true;
      follow();
    }
    if (!t) return;
    const sign = d.reverse ? 1 : d.dir > 0 ? -1 : 1;
    const dt = Math.max(1, e.timeStamp - d.lt);
    d.v = 0.6 * d.v + 0.4 * (((e.clientX - d.lx) * d.k * sign) / dt);
    d.lx = e.clientX; d.lt = e.timeStamp;
    t.G = { x: d.base!.x + ddx, y: d.base!.y + ddy };
  }
  function up(e: PointerEvent) {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    drag = null;
    const cancelled = e.type === 'pointercancel';
    if (!d.started) {
      if (cancelled || (e.target as HTMLElement).closest('a')) return;
      if (t && t.peek) { t.peek = false; glide(true, 850, 0.08, easeOut); return; }
      if (single) tap(e.clientX - cells.R.getBoundingClientRect().left < cells.R.getBoundingClientRect().width * 0.3 ? -1 : 1, d.bottom);
      else tap(d.dir, d.bottom);
      return;
    }
    if (!t) return;
    t.P = clampP(t.P);
    // How far it has travelled, from 0 (where it started) to 1 (landed).
    const prog = d.reverse ? (t.P.x + t.W) / (2 * t.W) : ((t.C.x - t.P.x) * t.dir) / (2 * t.W);
    const go = !cancelled && d.v > -0.2 && (prog > 0.3 || d.v > 0.35);
    const ms = Math.round(240 + 760 * (go ? 1 - prog : prog));
    if (d.reverse) glide(!go, ms, 0.04, easeOut);
    else glide(go, ms, 0.04, easeOut);
  }
  // With a mouse, the corner lifts a little when you hover near it.
  function hover(e: PointerEvent, side: 'L' | 'R') {
    if (e.pointerType !== 'mouse' || still) return;
    if (t && !t.peek) return;
    const cell = cells[side];
    const l = local(e, cell);
    const W = cell.clientWidth, H = cell.clientHeight;
    const dir: 1 | -1 = single || side === 'R' ? 1 : -1;
    const corner = t ? t.C : { x: dir > 0 ? W : 0, y: l.y > H / 2 ? H : 0 };
    const dist = Math.hypot(l.x - corner.x, l.y - corner.y);
    if (!t) {
      if (dist > 0.16 * W) return;
      const T = begin(dir, corner.y > 0, 'follow');
      if (!T) return;
      T.peek = true;
      follow();
    }
    if (!t) return;
    if (dist > 0.28 * W) { t.peek = false; glide(false, 300, 0, easeOut); return; }
    t.G = { x: corner.x + (l.x - corner.x) * 0.9, y: corner.y + (l.y - corner.y) * 0.9 };
  }

  for (const side of ['L', 'R'] as const) {
    const cell = cells[side];
    cell.addEventListener('pointerdown', (e) => down(e, side));
    cell.addEventListener('pointermove', (e) => move(e, side));
    cell.addEventListener('pointerup', up);
    cell.addEventListener('pointercancel', up);
    cell.addEventListener('pointerleave', () => { if (!drag && t && t.peek) { t.peek = false; glide(false, 300, 0, easeOut); } });
    cell.addEventListener('dragstart', (e) => e.preventDefault());
  }
  prevBtn.addEventListener('click', () => tap(-1));
  nextBtn.addEventListener('click', () => tap(1));
  const onKey = (e: KeyboardEvent) => {
    if (!root.isConnected) { document.removeEventListener('keydown', onKey); return; }
    if (e.defaultPrevented || e.altKey || e.metaKey || e.ctrlKey || (e.target as HTMLElement).closest('input, textarea, select')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); tap(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); tap(-1); }
  };
  document.addEventListener('keydown', onKey);
  narrow.addEventListener('change', () => {
    if (!root.isConnected || t) return;
    const page = single ? at : at === 0 ? 0 : 2 * at - 1;
    single = narrow.matches;
    at = single ? page : page === 0 ? 0 : Math.floor((page + 1) / 2);
    settle();
  });
  root.classList.add('is-live');
  settle();
}

document.addEventListener('astro:page-load', () => {
  document.querySelectorAll<HTMLElement>('[data-zine]').forEach(setup);
});
