/**
 * 操作の入力（キーボード・マウス・タッチ）。
 *  - パソコン: WASD / 矢印で移動、Shift ダッシュ、Space ジャンプ、左クリック / F でパンチ・ロケット、
 *    マウスで視点（画面をクリックするとマウスを固定）、Q / E で視点を回す。
 *    マウスを固定できないとき（ブラウザが断ったとき）は、ドラッグで見回し、クリックでパンチ・ロケット
 *  - スマホ: 画面の左をなぞるとアナログスティック（端まで倒すとダッシュ）、右をなぞると視点、
 *    右をタップでパンチ・ロケット、ボタンでジャンプ・ダッシュ・行動
 */

export interface MoveVec {
  /** 右が +x、前が +y。長さ 0〜1 */
  x: number;
  y: number;
}

export class Input {
  private readonly keys = new Set<string>();
  private lookDX = 0;
  private lookDY = 0;
  private jumpQ = false;
  private actionQ = false;
  private pauseQ = false;
  /** タッチのスティック */
  private stickId: number | null = null;
  private stickOrigin = { x: 0, y: 0 };
  private stickVec = { x: 0, y: 0 };
  private lookId: number | null = null;
  private lookLast = { x: 0, y: 0 };
  private lookStart = { x: 0, y: 0, t: 0 };
  private touchSprint = false;
  /** マウスの固定がうまくいかなかった（ドラッグで見回す） */
  private lockFailed = false;
  /** 最後に固定を断られた時刻（すぐに頼み直すと、また断られる） */
  private lockFailedAt = -1e9;
  /** 固定できないときのドラッグ（押した位置と、動かした量） */
  private drag: { x: number; y: number; moved: number; button: number } | null = null;
  private enabled = false;
  /** タッチで遊んでいるか（最後に使ったのがタッチか） */
  touchMode = matchMedia('(pointer: coarse)').matches;
  /** マウスの感度 */
  sensitivity = 1;
  onTouchModeChange: ((touch: boolean) => void) | null = null;
  private readonly stickEl: HTMLElement | null;
  private readonly knobEl: HTMLElement | null;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.stickEl = document.getElementById('stick');
    this.knobEl = document.getElementById('stickKnob');
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    // マウスは pointer イベントで受ける（Babylon が pointerdown で preventDefault するので、mousedown は来ない）
    canvas.addEventListener('pointerdown', this.onMouseDown);
    document.addEventListener('pointermove', this.onMouseMove);
    window.addEventListener('pointerup', this.onMouseUp);
    document.addEventListener('pointerlockerror', this.onLockError);
    canvas.addEventListener('touchstart', this.onTouchStart, { passive: false });
    canvas.addEventListener('touchmove', this.onTouchMove, { passive: false });
    canvas.addEventListener('touchend', this.onTouchEnd, { passive: false });
    canvas.addEventListener('touchcancel', this.onTouchEnd, { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** ゲーム中だけ入力を受け付ける */
  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      this.keys.clear();
      this.stickId = null;
      this.lookId = null;
      this.stickVec = { x: 0, y: 0 };
      this.touchSprint = false;
      this.jumpQ = this.actionQ = false;
      this.drag = null;
      this.showStick(false);
      if (document.pointerLockElement) document.exitPointerLock();
    }
  }

  /** タッチのボタン（HUD が作る）をつなぐ */
  bindButton(el: HTMLElement, kind: 'jump' | 'action' | 'sprint' | 'pause'): void {
    const down = (e: Event): void => {
      e.preventDefault();
      e.stopPropagation();
      this.setTouch(true);
      if (kind === 'jump') this.jumpQ = true;
      else if (kind === 'action') this.actionQ = true;
      else if (kind === 'pause') this.pauseQ = true;
      else this.touchSprint = !this.touchSprint;
      el.classList.add('pressed');
    };
    const up = (e: Event): void => {
      e.preventDefault();
      el.classList.remove('pressed');
    };
    el.addEventListener('touchstart', down, { passive: false });
    el.addEventListener('touchend', up, { passive: false });
    el.addEventListener('mousedown', down);
    el.addEventListener('mouseup', up);
  }

  get sprintToggled(): boolean {
    return this.touchSprint;
  }

  private setTouch(t: boolean): void {
    if (this.touchMode === t) return;
    this.touchMode = t;
    this.onTouchModeChange?.(t);
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Escape' || e.code === 'KeyP') {
      this.pauseQ = true;
      return;
    }
    if (!this.enabled) return;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    this.setTouch(false);
    this.keys.add(e.code);
    if (e.code === 'Space') this.jumpQ = true;
    if (e.code === 'KeyF' || e.code === 'KeyJ') this.actionQ = true;
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly onBlur = (): void => {
    this.keys.clear();
  };

  private readonly onMouseDown = (e: PointerEvent): void => {
    if (!this.enabled || e.pointerType === 'touch') return;
    this.setTouch(false);
    if (document.pointerLockElement !== this.canvas) {
      // まず固定を頼む（固定できたら、このクリックは固定だけ。誤ってロケットを撃たないように）。
      // はなすまでに固定できなければ、ドラッグで見回す・クリックで行動にする
      if (performance.now() - this.lockFailedAt > 2500) this.requestLock();
      this.drag = { x: e.clientX, y: e.clientY, moved: 0, button: e.button };
      return;
    }
    if (e.button === 0) this.actionQ = true;
    if (e.button === 2) this.jumpQ = true;
  };

  private requestLock(): void {
    try {
      const r = this.canvas.requestPointerLock() as unknown;
      // 新しいブラウザは Promise を返す（断られたら reject）
      if (r && typeof (r as Promise<void>).catch === 'function') (r as Promise<void>).catch(() => this.onLockError());
    } catch {
      this.onLockError();
    }
  }

  private readonly onLockError = (): void => {
    this.lockFailed = true;
    this.lockFailedAt = performance.now();
  };

  private readonly onMouseUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    const d = this.drag;
    this.drag = null;
    if (!d || !this.enabled || e.button !== d.button) return;
    // 固定できた → このクリックは固定のためだけ
    if (document.pointerLockElement === this.canvas) {
      this.lockFailed = false;
      return;
    }
    this.lockFailed = true;
    if (d.moved < 8) {
      if (d.button === 0) this.actionQ = true;
      if (d.button === 2) this.jumpQ = true;
    }
  };

  private readonly onMouseMove = (e: PointerEvent): void => {
    if (!this.enabled || e.pointerType === 'touch') return;
    if (document.pointerLockElement === this.canvas) {
      this.lookDX += e.movementX * 0.0025 * this.sensitivity;
      this.lookDY += e.movementY * 0.0025 * this.sensitivity;
      return;
    }
    const d = this.drag;
    if (!d) return;
    // ドラッグで見回す（固定したときより少し大きく回す）
    d.moved += Math.abs(e.movementX) + Math.abs(e.movementY);
    if (d.moved < 8) return;
    this.lookDX += e.movementX * 0.005 * this.sensitivity;
    this.lookDY += e.movementY * 0.005 * this.sensitivity;
  };

  private readonly onTouchStart = (e: TouchEvent): void => {
    if (!this.enabled) return;
    e.preventDefault();
    this.setTouch(true);
    const w = window.innerWidth;
    for (const t of Array.from(e.changedTouches)) {
      if (t.clientX < w * 0.45 && this.stickId === null) {
        this.stickId = t.identifier;
        this.stickOrigin = { x: t.clientX, y: t.clientY };
        this.stickVec = { x: 0, y: 0 };
        this.showStick(true);
      } else if (this.lookId === null) {
        this.lookId = t.identifier;
        this.lookLast = { x: t.clientX, y: t.clientY };
        this.lookStart = { x: t.clientX, y: t.clientY, t: performance.now() };
      }
    }
  };

  private readonly onTouchMove = (e: TouchEvent): void => {
    if (!this.enabled) return;
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === this.stickId) {
        const max = 56;
        let dx = t.clientX - this.stickOrigin.x;
        let dy = t.clientY - this.stickOrigin.y;
        const l = Math.hypot(dx, dy);
        if (l > max) {
          // スティックの中心を指についてこさせる
          this.stickOrigin.x += (dx / l) * (l - max);
          this.stickOrigin.y += (dy / l) * (l - max);
          dx = (dx / l) * max;
          dy = (dy / l) * max;
        }
        this.stickVec = { x: dx / max, y: -dy / max };
        this.showStick(true);
      } else if (t.identifier === this.lookId) {
        this.lookDX += (t.clientX - this.lookLast.x) * 0.006;
        this.lookDY += (t.clientY - this.lookLast.y) * 0.006;
        this.lookLast = { x: t.clientX, y: t.clientY };
      }
    }
  };

  private readonly onTouchEnd = (e: TouchEvent): void => {
    e.preventDefault();
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === this.stickId) {
        this.stickId = null;
        this.stickVec = { x: 0, y: 0 };
        this.showStick(false);
      } else if (t.identifier === this.lookId) {
        this.lookId = null;
        // 右側を短くタップ → パンチ / ロケット
        const moved = Math.hypot(t.clientX - this.lookStart.x, t.clientY - this.lookStart.y);
        if (this.enabled && moved < 12 && performance.now() - this.lookStart.t < 250) this.actionQ = true;
      }
    }
  };

  private showStick(on: boolean): void {
    if (!this.stickEl || !this.knobEl) return;
    this.stickEl.hidden = !on;
    if (!on) return;
    this.stickEl.style.transform = `translate(${this.stickOrigin.x}px, ${this.stickOrigin.y}px)`;
    this.knobEl.style.transform = `translate(${this.stickVec.x * 56}px, ${-this.stickVec.y * 56}px)`;
  }

  /** 移動の向き（カメラから見て） */
  move(): MoveVec {
    let x = 0;
    let y = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    const l = Math.hypot(x, y);
    if (l > 0) return { x: x / l, y: y / l };
    // スティック（小さな揺れは無視）
    const sl = Math.hypot(this.stickVec.x, this.stickVec.y);
    if (sl < 0.15) return { x: 0, y: 0 };
    const k = Math.min(1, (sl - 0.15) / 0.75) / sl;
    return { x: this.stickVec.x * k, y: this.stickVec.y * k };
  }

  /** ダッシュ（Shift か、スティックを端まで倒す・ダッシュのボタン） */
  sprint(): boolean {
    if (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) return true;
    return this.touchSprint || Math.hypot(this.stickVec.x, this.stickVec.y) > 0.92;
  }

  /** Q / E で回す量（1 秒あたり） */
  turnKeys(): number {
    return (this.keys.has('KeyE') ? 1 : 0) - (this.keys.has('KeyQ') ? 1 : 0);
  }

  consumeLook(): { dx: number; dy: number } {
    const r = { dx: this.lookDX, dy: this.lookDY };
    this.lookDX = this.lookDY = 0;
    return r;
  }

  consumeJump(): boolean {
    const j = this.jumpQ;
    this.jumpQ = false;
    return j;
  }

  consumeAction(): boolean {
    const a = this.actionQ;
    this.actionQ = false;
    return a;
  }

  consumePause(): boolean {
    const p = this.pauseQ;
    this.pauseQ = false;
    return p;
  }

  /** マウスを固定できない（ドラッグで見回している） */
  get lockUnavailable(): boolean {
    return this.lockFailed;
  }

  get pointerLocked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('pointermove', this.onMouseMove);
    window.removeEventListener('pointerup', this.onMouseUp);
    document.removeEventListener('pointerlockerror', this.onLockError);
  }
}
