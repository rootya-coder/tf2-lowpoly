// Frame-based input state. Held actions are a Set, one-shot presses are edges
// that live until consumed or until the end of the current frame.

export class InputState {
  constructor() {
    this.held = new Set();
    this.edges = new Set();
    this.dx = 0;
    this.dy = 0;
    this.anyMouseMoved = false;
  }

  set(action, down) {
    if (down) {
      if (!this.held.has(action)) this.edges.add(action);
      this.held.add(action);
    } else {
      this.held.delete(action);
    }
  }

  press(action) {
    this.edges.add(action);
  }

  isDown(action) {
    return this.held.has(action);
  }

  consume(action) {
    if (this.edges.has(action)) {
      this.edges.delete(action);
      return true;
    }
    return false;
  }

  addMouse(dx, dy) {
    this.dx += dx;
    this.dy += dy;
    if (dx || dy) this.anyMouseMoved = true;
  }

  consumeMouse() {
    const out = { dx: this.dx, dy: this.dy };
    this.dx = 0;
    this.dy = 0;
    this.anyMouseMoved = false;
    return out;
  }

  releaseHeld() {
    this.held.clear();
  }

  releaseAll() {
    this.held.clear();
    this.edges.clear();
    this.dx = 0;
    this.dy = 0;
    this.anyMouseMoved = false;
  }

  endFrame() {
    this.edges.clear();
    this.dx = 0;
    this.dy = 0;
    this.anyMouseMoved = false;
  }
}
