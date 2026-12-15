/* --------------------------------------------------------------------------
 * Watching editor geometry.
 *
 * Marks are absolutely positioned in viewport coordinates, so anything that
 * moves or resizes the editor silently invalidates every one of them. Gmail's
 * compose does exactly that: focusing the recipient field grows a Cc/Bcc row,
 * blurring it collapses the row again, and dragging the compose corner resizes
 * the window. None of those fires a window `resize`, and while a CSS
 * transition is running the geometry changes on every frame — so the marks
 * have to follow layout instead of an event.
 *
 * A ResizeObserver on the editor and the boxes that contain it catches those
 * resizes (once per frame through a transition); `poke()` samples the same
 * boxes for a few frames after anything else that can reflow the page — focus
 * moving, a class or style flip, the window resizing.
 * ------------------------------------------------------------------------ */

const ANCESTOR_DEPTH = 4; // compose body → its wrappers → the window, wide enough to see the window grow
const SETTLE_FRAMES = 18; // ~300 ms at 60 Hz of sampling after a poke, then stop on our own
const FOLLOW_FRAMES = 8; // keep sampling while the boxes are still moving

export class LayoutWatcher {
  /** @param {(session: object) => void} onMoved called when a session's box changed */
  constructor(onMoved) {
    this.onMoved = onMoved;
    this.sessions = new Set();
    this.keys = new Map(); // session → geometry sampled at the last check
    this.targets = new Map(); // element → the sessions whose marks follow it
    this.observer = typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => this.#observed())
      : null;
    this.frame = 0;
    this.framesLeft = 0;
    this.sampling = false;
  }

  /** Watch a session's editor and the boxes that position it. */
  track(session) {
    this.sessions.add(session);
    this.keys.set(session, this.#sample(session));
    if (!this.observer) return;
    let el = session.el;
    for (let depth = 0; el && depth <= ANCESTOR_DEPTH; depth += 1) {
      let dependents = this.targets.get(el);
      if (!dependents) {
        dependents = new Set();
        this.targets.set(el, dependents);
        this.observer.observe(el);
      }
      dependents.add(session);
      // `parentElement` stops at a shadow boundary; hop out through the host
      // the way editor discovery does.
      el = el.parentElement ?? el.getRootNode?.().host ?? null;
    }
  }

  untrack(session) {
    this.sessions.delete(session);
    this.keys.delete(session);
    for (const [el, dependents] of [...this.targets]) {
      dependents.delete(session);
      if (dependents.size) continue;
      this.observer?.unobserve(el);
      this.targets.delete(el);
    }
  }

  /** Something reflowed: sample the boxes for a while and repaint what moved. */
  poke(frames = SETTLE_FRAMES) {
    this.framesLeft = Math.max(this.framesLeft, frames);
    this.#schedule();
  }

  /** Re-baseline without repainting, for a caller that already painted (scroll). */
  sync() {
    for (const session of this.sessions) this.keys.set(session, this.#sample(session));
  }

  dispose() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.framesLeft = 0;
    this.observer?.disconnect();
    this.sessions.clear();
    this.keys.clear();
    this.targets.clear();
  }

  #observed() {
    // Rects are already fresh inside a ResizeObserver callback, so repaint now:
    // a resize must never leave a mark a frame behind the text.
    this.framesLeft = Math.max(this.framesLeft, FOLLOW_FRAMES);
    this.#sampleAll();
    this.#schedule();
  }

  #schedule() {
    if (this.frame || this.framesLeft <= 0 || !this.sessions.size) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      // Still moving (a transition, a drag, a row animating shut) keeps the
      // window open; a quiet frame closes it by one.
      this.framesLeft = this.#sampleAll()
        ? Math.max(this.framesLeft, FOLLOW_FRAMES)
        : this.framesLeft - 1;
      this.#schedule();
    });
  }

  /** @returns {boolean} whether any session's box moved since the last sample */
  #sampleAll() {
    if (this.sampling) return false;
    this.sampling = true;
    let moved = false;
    try {
      for (const session of this.sessions) {
        const key = this.#sample(session);
        if (key === this.keys.get(session)) continue;
        this.keys.set(session, key);
        moved = true;
        this.onMoved?.(session);
      }
    } finally {
      this.sampling = false;
    }
    return moved;
  }

  /** Geometry that a mark's position depends on, at whole-pixel resolution. */
  #sample(session) {
    const el = session.el;
    if (!el || !el.isConnected) return '';
    const rect = el.getBoundingClientRect();
    return [rect.left, rect.top, rect.width, rect.height, el.scrollLeft || 0, el.scrollTop || 0]
      .map((value) => Math.round(value))
      .join(',');
  }
}