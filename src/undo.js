// Undo / redo history of snapshots (used by the face editor). Pure, unit tested.

export class UndoStack {
  /** @param {number} [limit] how many steps are kept */
  constructor(limit = 100) {
    this.limit = Math.max(1, limit | 0);
    /** @type {string[]} */ this.past = [];
    /** @type {string[]} */ this.future = [];
  }

  /**
   * Remember `state` (any JSON-able value) as the state before a change.
   * A snapshot identical to the latest one is not stored twice.
   */
  push(state) {
    const snap = JSON.stringify(state);
    if (this.past[this.past.length - 1] === snap) return false;
    this.past.push(snap);
    if (this.past.length > this.limit) this.past.shift();
    this.future.length = 0;   // a new change makes the redo history meaningless
    return true;
  }

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }

  /** current: the state now. Returns the state to go back to, or undefined. */
  undo(current) {
    if (!this.past.length) return undefined;
    this.future.push(JSON.stringify(current));
    return JSON.parse(/** @type {string} */ (this.past.pop()));
  }

  /** current: the state now. Returns the state to go forward to, or undefined. */
  redo(current) {
    if (!this.future.length) return undefined;
    this.past.push(JSON.stringify(current));
    return JSON.parse(/** @type {string} */ (this.future.pop()));
  }

  clear() { this.past.length = 0; this.future.length = 0; }
}
