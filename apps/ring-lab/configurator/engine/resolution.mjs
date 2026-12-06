/**
 * How sharp the 3D stage draws (its pixel ratio), traded against speed while the ring moves.
 * Plain math with no three.js, so it can be tested on its own.
 *
 * - The aim is 60 frames a second. Frames that come late lower the resolution a step; frames on
 *   time (a 60 Hz screen's pace, or faster) raise it again.
 * - Frames that rebuild the design or bake its shadow and shading measure that work, not the
 *   drawing: `pause` leaves them out, so designing does not blur the view.
 * - On a sharp screen it never goes below one image pixel per screen point.
 * - A step up that turns out too slow is tried again later and later, so the view does not flicker.
 */
const FRAME_MS = 1000 / 60;

export class Resolution {
  /** @param {number} max the screen's pixel ratio (capped by the caller) */
  constructor(max, { step = 0.25 } = {}) {
    this.max = max;
    this.min = Math.min(max, max >= 1.5 ? 1 : 0.75);
    this.step = step;
    this.ratio = max;
    this.times = [];
    this.heldUntil = 0;
    this.changedAt = -Infinity;
    this.raisedAt = -Infinity;
    this.raiseWait = 3000;
  }

  /** Leaves out the frames until `ms` from now: they carry other work than drawing. */
  pause(now, ms = 500) {
    this.times = [];
    this.heldUntil = Math.max(this.heldUntil, now + ms);
  }

  /**
   * Called once a drawn frame. Returns the new ratio when it changes, else null.
   * @param {number} now ms
   * @param {boolean} moving the ring turns or the view moves (a still view is not timed)
   */
  frame(now, moving) {
    if (!moving || now < this.heldUntil) { this.times = []; return null; }
    this.times.push(now);
    while (now - this.times[0] > 1000) this.times.shift();
    if (this.times.length < 20) return null;
    const span = (this.times[this.times.length - 1] - this.times[0]) / (this.times.length - 1);
    if (span > FRAME_MS * 1.2 && this.ratio > this.min && now - this.changedAt > 1200) {
      // Too slow soon after a step up: wait longer before the next try.
      if (now - this.raisedAt < 4000) this.raiseWait = Math.min(this.raiseWait * 2, 30000);
      return this.set(Math.max(this.min, this.ratio - this.step), now);
    }
    if (span <= FRAME_MS * 1.08 && this.ratio < this.max && now - this.changedAt > this.raiseWait) {
      this.raisedAt = now;
      return this.set(Math.min(this.max, this.ratio + this.step), now);
    }
    return null;
  }

  set(ratio, now) {
    this.ratio = ratio;
    this.changedAt = now;
    this.times = [];
    return ratio;
  }
}
