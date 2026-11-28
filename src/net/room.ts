/**
 * 鬼ごっこの部屋のルール。Cloudflare の API には触らず、入力（入室・退室・メッセージ）から
 * 「誰に何を送るか」を返すだけにして、tests/room.test.ts から確かめられるようにしている。
 * 中継サーバー（server/src/index.ts）と、サーバーにつながらないときのひとり用の部屋（LocalRoomClient）の両方が使う。
 * 席の番号がいちばん小さい人がホスト。ホストが抜けたら次の人がホストになる（試合中なら試合は終わる）。
 */
import {
  ROOM_CAPACITY,
  ROOM_IDLE_MS,
  type ClientMessage,
  type ErrorCode,
  type RoomOptions,
  type RoomPhase,
  type RosterEntry,
  type ServerMessage,
  type RoomSummary,
} from './protocol';

/** 送り先（席番号・全員）。except の席には送らない。raw があればそのまま送る（中継を速くするため） */
export interface RoomOutput {
  to: number | 'all';
  except?: number;
  msg: ServerMessage;
  raw?: string;
}

const DEFAULT_OPTIONS: RoomOptions = { stage: 'town', cpu: 0, chain: false };

export class Room {
  phase: RoomPhase = 'lobby';
  /** 席ごとの名前（空席は null） */
  readonly slots: Array<string | null> = Array.from({ length: ROOM_CAPACITY }, () => null);
  lastActivity: number;
  options: RoomOptions = { ...DEFAULT_OPTIONS };

  constructor(
    readonly name: string,
    now: number,
    private readonly random: () => number = Math.random,
  ) {
    this.lastActivity = now;
  }

  get players(): number {
    return this.slots.filter((s) => s !== null).length;
  }

  get empty(): boolean {
    return this.players === 0;
  }

  /** ホスト（いちばん小さい席。誰もいなければ -1） */
  get host(): number {
    return this.slots.findIndex((s) => s !== null);
  }

  get idleDeadline(): number {
    return this.lastActivity + ROOM_IDLE_MS;
  }

  isIdle(now: number): boolean {
    return now >= this.idleDeadline;
  }

  roster(): RosterEntry[] {
    const out: RosterEntry[] = [];
    this.slots.forEach((name, slot) => {
      if (name !== null) out.push({ slot, name });
    });
    return out;
  }

  private rosterMsg(): RoomOutput {
    return { to: 'all', msg: { t: 'roster', host: this.host, phase: this.phase, players: this.roster(), o: this.options } };
  }

  /** 一覧に出すようす（誰もいなければ null） */
  summary(): RoomSummary | null {
    if (this.empty) return null;
    const o = this.options;
    return { name: this.name, players: this.players, cpu: o.cpu, stage: o.stage, chain: o.chain, phase: this.phase, host: this.slots[this.host] ?? '' };
  }

  /** 人と CPU を合わせて定員をこえないようにする */
  private fitCpu(): void {
    this.options.cpu = Math.max(0, Math.min(this.options.cpu, ROOM_CAPACITY - this.players));
  }

  /** 入室。試合中と満員は断る */
  join(now: number): { slot: number | null; out: RoomOutput[]; error?: ErrorCode } {
    if (this.phase === 'playing' && !this.empty) return { slot: null, out: [], error: 'playing' };
    const slot = this.slots.findIndex((s) => s === null);
    if (slot < 0) return { slot: null, out: [], error: 'full' };
    if (this.empty) {
      this.phase = 'lobby';
      this.options = { ...DEFAULT_OPTIONS };
    }
    this.lastActivity = now;
    this.slots[slot] = `かぶくん${slot + 1}`;
    this.fitCpu();
    return { slot, out: [{ to: slot, msg: { t: 'welcome', slot } }, this.rosterMsg()] };
  }

  leave(slot: number, now: number): RoomOutput[] {
    if (this.slots[slot] === null || this.slots[slot] === undefined) return [];
    const wasHost = slot === this.host;
    this.slots[slot] = null;
    this.lastActivity = now;
    if (this.empty) {
      this.phase = 'lobby';
      return [];
    }
    const out: RoomOutput[] = [];
    if (this.phase === 'playing') {
      out.push({ to: 'all', msg: { t: 'left', s: slot } });
      // ホストが抜けたら、計算する人がいないので試合はおしまい
      if (wasHost) this.phase = 'lobby';
    }
    out.push(this.rosterMsg());
    return out;
  }

  message(slot: number, msg: ClientMessage, now: number, raw?: string): RoomOutput[] {
    if (this.slots[slot] === null) return [];
    this.lastActivity = now;
    const isHost = slot === this.host;
    switch (msg.t) {
      case 'hello':
        this.slots[slot] = msg.name;
        return [this.rosterMsg()];
      case 'ping':
        return [];
      case 'opts':
        if (!isHost) return [{ to: slot, msg: { t: 'error', code: 'not_host' } }];
        if (this.phase !== 'lobby') return [];
        this.options = { ...msg.o };
        this.fitCpu();
        return [this.rosterMsg()];
      case 'start': {
        if (!isHost) return [{ to: slot, msg: { t: 'error', code: 'not_host' } }];
        if (this.phase !== 'lobby') return [];
        this.phase = 'playing';
        const seed = Math.floor(this.random() * 2 ** 31);
        return [{ to: 'all', msg: { t: 'start', seed, players: this.roster(), o: this.options } }, this.rosterMsg()];
      }
      case 'pos':
        if (this.phase !== 'playing') return [];
        return [{ to: 'all', except: slot, msg: { t: 'pos', s: slot, p: msg.p } }];
      case 'snap':
        if (!isHost || this.phase !== 'playing') return [];
        // 様子は形がホストからそのまま使えるので、受け取った文字列をそのまま送る
        return [{ to: 'all', except: slot, msg: { t: 'snap', s: msg.s }, raw }];
      case 'act':
        // ホストが判定するので、ホストにだけ届ける（ホスト自身は送らない）
        if (this.phase !== 'playing' || isHost) return [];
        return [{ to: this.host, msg: { t: 'act', s: slot, a: msg.a } }];
      case 'end':
        if (!isHost || this.phase !== 'playing') return [];
        this.phase = 'lobby';
        return [this.rosterMsg()];
      default:
        return [];
    }
  }
}
