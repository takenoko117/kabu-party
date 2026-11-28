/**
 * 鬼ごっこの画面の上の表示（DOM）。時間・残りの人数・HP・ロケット・ダッシュのゲージ・地図・
 * 知らせ（見つかった！など）・大きな告知・カウントダウン・名札・タッチのボタン。
 * 地図にはハヤトを映さない（曲がり角の先で出くわすどきどきを残すため）。
 */
import { ICONS } from '../../app/icons';
import * as C from './config';
import type { TagSim } from './sim';
import type { TownLayout } from './town';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

export interface Label {
  x: number;
  y: number;
  visible: boolean;
  name: string;
  color: string;
  hp: number;
  alive: boolean;
  stunned: boolean;
}

export class TagHud {
  private readonly root = $('tagHud');
  private readonly timeVal = $('timeVal');
  private readonly aliveVal = $('aliveVal');
  private readonly hpBox = $('hpBox');
  private readonly rocketVal = $('rocketVal');
  private readonly rocketChip = $('rocketChip');
  private readonly stamina = $('stamina');
  private readonly cells: HTMLElement[] = [];
  private readonly hintEl = $('hint');
  private readonly alertEl = $('alert');
  private readonly announceEl = $('announce');
  private readonly countdownEl = $('countdown');
  private readonly feedEl = $('feed');
  private readonly crosshair = $('crosshair');
  private readonly labelsEl = $('labels');
  private readonly hurtFx = $('hurtFx');
  private readonly dangerFx = $('dangerFx');
  private readonly spectateEl = $('spectate');
  private readonly mapCanvas = $<HTMLCanvasElement>('minimap');
  private readonly map = this.mapCanvas.getContext('2d')!;
  private mapBase: HTMLCanvasElement | null = null;
  private labelEls: HTMLElement[] = [];
  private lastHp = -1;
  private lastRockets = -1;
  private lastTime = '';
  private alertTimer = 0;
  private announceTimer = 0;
  private hintText = '';

  constructor() {
    const cellBox = this.stamina.querySelector('.cells')!;
    cellBox.innerHTML = '';
    for (let i = 0; i < 14; i++) {
      const c = document.createElement('i');
      cellBox.appendChild(c);
      this.cells.push(c);
    }
  }

  show(on: boolean): void {
    this.root.hidden = !on;
    if (!on) {
      this.labelsEl.innerHTML = '';
      this.labelEls = [];
      this.feedEl.innerHTML = '';
      this.alertEl.className = '';
      this.announceEl.className = '';
      this.countdownEl.className = '';
      this.spectateEl.hidden = true;
    }
  }

  /** タッチのボタンを出すか */
  setTouch(on: boolean): void {
    this.root.classList.toggle('touch', on);
  }

  /** 町の地図の下絵を作る */
  setTown(town: TownLayout): void {
    const s = this.mapCanvas.width;
    const k = s / town.size;
    const base = document.createElement('canvas');
    base.width = base.height = s;
    const g = base.getContext('2d')!;
    g.fillStyle = '#e8eaf4';
    g.fillRect(0, 0, s, s);
    const colors: Record<string, string> = { buildings: '#f3ead9', park: '#b2f2bb', arcade: '#ffe8cc', playground: '#fff3bf' };
    for (const b of town.blocks) {
      g.fillStyle = colors[b.type];
      g.fillRect(b.x0 * k, b.z0 * k, b.size * k, b.size * k);
    }
    for (const p of town.parts) {
      if (!p.sight && p.kind !== 'hedge') continue;
      if (p.kind === 'roof' || p.kind === 'tier') continue;
      g.fillStyle = p.kind === 'canopy' ? '#69db7c' : p.kind === 'awning' ? 'rgba(255,146,43,0.55)' : p.kind === 'hedge' ? '#8ce99a' : p.h > 9 ? '#8f96b3' : '#b4bad0';
      const w = (p.shape === 'cyl' ? p.w : p.w) * k;
      const d = (p.shape === 'cyl' ? p.w : p.d) * k;
      g.fillRect(p.x * k - w / 2, p.z * k - d / 2, w, d);
    }
    g.fillStyle = '#74c0fc';
    g.beginPath();
    g.arc(town.center.x * k, town.center.z * k, 2.2 * k, 0, Math.PI * 2);
    g.fill();
    this.mapBase = base;
  }

  update(dt: number): void {
    if (this.alertTimer > 0) {
      this.alertTimer -= dt;
      if (this.alertTimer <= 0) this.alertEl.classList.remove('show');
    }
    if (this.announceTimer > 0) {
      this.announceTimer -= dt;
      if (this.announceTimer <= 0) this.announceEl.classList.remove('show');
    }
  }

  setTime(t: number): void {
    const s = Math.floor(t);
    const str = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (str !== this.lastTime) {
      this.timeVal.textContent = str;
      this.lastTime = str;
    }
  }

  setAlive(n: number, total: number, solo: boolean): void {
    this.aliveVal.textContent = solo ? 'ひとり' : `${n}/${total}`;
  }

  setHp(hp: number): void {
    if (hp === this.lastHp) return;
    const dropped = hp < this.lastHp;
    this.lastHp = hp;
    let html = '';
    for (let i = 0; i < C.MAX_HP; i++) html += `<i class="${i < hp ? 'on' : 'off'}">${i < hp ? ICONS.heart : ICONS.heartEmpty}</i>`;
    this.hpBox.innerHTML = html;
    if (dropped) {
      this.hpBox.classList.remove('bump');
      void this.hpBox.offsetWidth;
      this.hpBox.classList.add('bump');
    }
  }

  setRockets(n: number): void {
    if (n === this.lastRockets) return;
    this.lastRockets = n;
    this.rocketVal.textContent = `${n}`;
    this.rocketChip.classList.toggle('empty', n === 0);
    this.rocketChip.classList.remove('bump');
    void this.rocketChip.offsetWidth;
    this.rocketChip.classList.add('bump');
  }

  setStamina(v: number, exhausted: boolean, sprinting: boolean): void {
    const n = this.cells.length;
    const filled = Math.ceil((v / C.STAMINA_MAX) * n);
    const mark = Math.round((C.STAMINA_RECOVER / C.STAMINA_MAX) * n);
    for (let i = 0; i < n; i++) {
      const c = this.cells[i];
      c.className = (i < filled ? 'on' : '') + (i === mark - 1 ? ' mark' : '');
    }
    this.stamina.classList.toggle('exhausted', exhausted);
    this.stamina.classList.toggle('full', v >= C.STAMINA_MAX - 0.01);
    this.stamina.classList.toggle('run', sprinting);
  }

  hint(text: string): void {
    if (text === this.hintText) return;
    this.hintText = text;
    this.hintEl.innerHTML = text;
    this.hintEl.classList.toggle('show', text.length > 0);
  }

  /** 画面の上の知らせ（見つかった！など） */
  alert(text: string, kind: 'danger' | 'warn' | 'info' = 'danger', time = 1.8): void {
    this.alertEl.textContent = text;
    this.alertEl.className = `${kind} show`;
    void this.alertEl.offsetWidth;
    this.alertTimer = time;
  }

  /** 画面の真ん中の大きな告知 */
  announce(big: string, sub = '', color = '#ffd43b', time = 2.4): void {
    this.announceEl.innerHTML = `<span class="big outline" style="color:${color}">${big}</span>${sub ? `<span class="sub outline">${sub}</span>` : ''}`;
    this.announceEl.classList.remove('show');
    void this.announceEl.offsetWidth;
    this.announceEl.classList.add('show');
    this.announceTimer = time;
  }

  countdown(text: string | null): void {
    if (text === null) {
      this.countdownEl.className = '';
      return;
    }
    // 空白のところで行を変える（「鎖でつながった！」「にげろ！」）
    this.countdownEl.innerHTML = text
      .split(/\s+/)
      .map((t) => `<span class="outline">${t}</span>`)
      .join('<br>');
    this.countdownEl.className = '';
    void this.countdownEl.offsetWidth;
    // 数字より長いことば（「にげろ！」など）は小さめにして、せまい画面でもはみ出さない
    this.countdownEl.className = text.length > 2 ? 'show word' : 'show';
  }

  feed(html: string): void {
    const li = document.createElement('li');
    li.innerHTML = html;
    this.feedEl.prepend(li);
    setTimeout(() => li.classList.add('gone'), 4200);
    setTimeout(() => li.remove(), 4800);
    while (this.feedEl.children.length > 5) this.feedEl.lastElementChild?.remove();
  }

  setCrosshair(on: boolean): void {
    this.crosshair.classList.toggle('show', on);
  }

  hurt(): void {
    this.hurtFx.classList.remove('show');
    void this.hurtFx.offsetWidth;
    this.hurtFx.classList.add('show');
  }

  danger(level: number): void {
    this.dangerFx.style.opacity = `${Math.max(0, Math.min(1, level))}`;
  }

  spectate(name: string | null, color = '#fff'): void {
    this.spectateEl.hidden = name === null;
    if (name !== null) {
      const n = this.spectateEl.querySelector('.who') as HTMLElement;
      n.textContent = name;
      n.style.color = color;
    }
  }

  /** ほかの人の名札と HP */
  labels(list: Label[]): void {
    while (this.labelEls.length < list.length) {
      const el = document.createElement('div');
      el.className = 'label';
      this.labelsEl.appendChild(el);
      this.labelEls.push(el);
    }
    list.forEach((l, i) => {
      const el = this.labelEls[i];
      if (!l.visible) {
        el.style.display = 'none';
        return;
      }
      el.style.display = '';
      el.style.transform = `translate(${l.x}px, ${l.y}px) translate(-50%, -100%)`;
      const key = `${l.name}|${l.hp}|${l.alive}|${l.stunned}`;
      if (el.dataset.key !== key) {
        el.dataset.key = key;
        let pips = '';
        for (let k = 0; k < C.MAX_HP; k++) pips += `<i class="${k < l.hp ? 'on' : ''}"></i>`;
        el.innerHTML = `<b style="--c:${l.color}">${l.name}${l.stunned ? ' <em>ふらふら</em>' : ''}</b><span class="pips">${l.alive ? pips : 'アウト'}</span>`;
        el.classList.toggle('out', !l.alive);
      }
    });
  }

  /** 地図（北が上）。自分は矢印、ほかの人は色の丸。ハヤトは映さない */
  drawMap(sim: TagSim, selfId: number, camYaw: number, t: number): void {
    const g = this.map;
    const s = this.mapCanvas.width;
    const k = s / sim.town.size;
    if (this.mapBase) g.drawImage(this.mapBase, 0, 0);
    // ミサイルの壁の外
    if (sim.zoneActive) {
      const c = sim.town.center;
      const h = sim.zoneHalf;
      g.fillStyle = 'rgba(255,40,60,0.35)';
      g.beginPath();
      g.rect(0, 0, s, s);
      g.rect((c.x - h) * k, (c.z - h) * k, h * 2 * k, h * 2 * k);
      g.fill('evenodd');
      g.strokeStyle = '#ff2d3d';
      g.lineWidth = 3;
      g.strokeRect((c.x - h) * k, (c.z - h) * k, h * 2 * k, h * 2 * k);
    }
    // ロケット・ハート
    for (const p of sim.pickups) {
      if (!p.active) continue;
      g.fillStyle = '#ffd43b';
      g.strokeStyle = '#1d2546';
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(p.pos.x * k, p.pos.z * k, 3.2, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
    for (const h of sim.hearts) {
      g.fillStyle = '#ff5a7a';
      g.beginPath();
      g.arc(h.pos.x * k, h.pos.z * k, 4, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
    // 隕石の印（点滅）
    if (Math.floor(t * 6) % 2 === 0) {
      for (const h of sim.hayatos) {
        if (h.kind !== 'meteor' || h.state !== 'warn' || !h.warnPos) continue;
        g.strokeStyle = '#ff2d2d';
        g.lineWidth = 3;
        const r = C.METEOR_HIT_RADIUS * k;
        g.strokeRect(h.warnPos.x * k - r, h.warnPos.z * k - r, r * 2, r * 2);
      }
    }
    // 足かせの鎖（張っていると赤）
    for (const [a, b] of sim.chainLinks()) {
      const taut = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z) >= C.CHAIN_LENGTH - 0.3;
      g.strokeStyle = taut ? '#e03e45' : '#59617f';
      g.lineWidth = 2.5;
      g.setLineDash([3, 2]);
      g.beginPath();
      g.moveTo(a.pos.x * k, a.pos.z * k);
      g.lineTo(b.pos.x * k, b.pos.z * k);
      g.stroke();
      g.setLineDash([]);
    }
    // 人
    for (const p of sim.players) {
      if (!p.alive || p.id === selfId) continue;
      g.fillStyle = p.setup.color;
      g.strokeStyle = '#1d2546';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(p.pos.x * k, p.pos.z * k, 5, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
    const me = sim.players[selfId];
    if (me && me.alive) {
      const x = me.pos.x * k;
      const y = me.pos.z * k;
      // カメラの向きの扇
      g.fillStyle = 'rgba(255,255,255,0.45)';
      g.beginPath();
      g.moveTo(x, y);
      g.arc(x, y, 26, Math.PI / 2 - camYaw - 0.55, Math.PI / 2 - camYaw + 0.55);
      g.closePath();
      g.fill();
      g.save();
      g.translate(x, y);
      g.rotate(-me.yaw + Math.PI);
      g.fillStyle = me.setup.color;
      g.strokeStyle = '#1d2546';
      g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(0, -9);
      g.lineTo(7, 7);
      g.lineTo(0, 3);
      g.lineTo(-7, 7);
      g.closePath();
      g.fill();
      g.stroke();
      g.restore();
    }
  }
}
