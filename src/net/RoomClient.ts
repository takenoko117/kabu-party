/**
 * 部屋へのつながり。
 *  - RoomClient: 中継サーバーの部屋へ WebSocket でつなぐ。届いたメッセージを確かめてから知らせる
 *  - LocalRoomClient: サーバーにつながらないときの、この端末だけの部屋（CPU と遊ぶ）。部屋のルールは同じ Room を使う
 * どちらも部屋の顔ぶれ（roster）と自分の席・ホストの席を覚えておく。
 */
import {
  PING_INTERVAL_MS,
  normalizeRoomName,
  parseRoomList,
  parseServerMessage,
  type ClientMessage,
  type RoomOptions,
  type RoomPhase,
  type RoomSummary,
  type RosterEntry,
  type ServerMessage,
} from './protocol';
import { Room, type RoomOutput } from './room';

/** 中継サーバーの場所（ビルドのときに VITE_TAG_SERVER で決める。開発中は手元のサーバー） */
export const SERVER_URL: string =
  (import.meta.env.VITE_TAG_SERVER as string | undefined) || (import.meta.env.DEV ? 'ws://localhost:8787' : '');

export function onlineAvailable(): boolean {
  return SERVER_URL.length > 0;
}

/** いまある部屋の一覧（つながらなければエラー） */
export async function fetchRooms(signal?: AbortSignal): Promise<RoomSummary[]> {
  if (!onlineAvailable()) throw new Error('no server');
  const http = SERVER_URL.replace(/^ws/, 'http').replace(/\/$/, '');
  const res = await fetch(`${http}/rooms`, { signal, cache: 'no-store' });
  if (!res.ok) throw new Error(`rooms ${res.status}`);
  return parseRoomList(await res.json());
}

export type RoomListener = (m: ServerMessage) => void;

/** 部屋へのつながり（サーバーでも、この端末だけでも同じ形） */
export interface RoomLink {
  readonly room: string;
  /** この端末だけの部屋か */
  readonly local: boolean;
  slot: number;
  host: number;
  phase: RoomPhase;
  roster: RosterEntry[];
  options: RoomOptions;
  closed: boolean;
  readonly isHost: boolean;
  onClose: ((reason: string) => void) | null;
  listen(l: RoomListener): () => void;
  send(m: ClientMessage): void;
  close(): void;
}

/** 部屋の様子を覚える（共通） */
abstract class LinkBase {
  slot = -1;
  host = -1;
  phase: RoomPhase = 'lobby';
  roster: RosterEntry[] = [];
  options: RoomOptions = { stage: 'town', cpu: 0, chain: false };
  closed = false;
  onClose: ((reason: string) => void) | null = null;
  protected readonly listeners = new Set<RoomListener>();

  protected absorb(m: ServerMessage): void {
    if (m.t === 'welcome') this.slot = m.slot;
    if (m.t === 'roster') {
      this.host = m.host;
      this.phase = m.phase;
      this.roster = m.players;
      this.options = m.o;
    }
    if (m.t === 'start') this.phase = 'playing';
  }

  protected emit(m: ServerMessage): void {
    this.absorb(m);
    for (const l of this.listeners) l(m);
  }

  get isHost(): boolean {
    return this.slot >= 0 && this.slot === this.host;
  }

  listen(l: RoomListener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

export class RoomClient extends LinkBase implements RoomLink {
  readonly local = false;
  private ping: ReturnType<typeof setInterval> | null = null;

  private constructor(
    private readonly ws: WebSocket,
    readonly room: string,
  ) {
    super();
  }

  /** 部屋に入る（無ければできる）。席が決まったら返す（断られたらエラー） */
  static connect(roomRaw: string, name: string): Promise<RoomClient> {
    const room = normalizeRoomName(roomRaw);
    if (!room) return Promise.reject(new Error('部屋の名前を入れてね'));
    if (!onlineAvailable()) return Promise.reject(new Error('オンラインのサーバーが準備されていません'));
    return new Promise((resolve, reject) => {
      let ws: WebSocket;
      try {
        ws = new WebSocket(`${SERVER_URL.replace(/\/$/, '')}/room/${encodeURIComponent(room)}`);
      } catch {
        reject(new Error('サーバーにつなげませんでした'));
        return;
      }
      const c = new RoomClient(ws, room);
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        ws.close();
        reject(new Error('サーバーから返事がありません'));
      }, 8000);
      ws.addEventListener('open', () => c.send({ t: 'hello', name }));
      ws.addEventListener('message', (e) => {
        if (typeof e.data !== 'string') return;
        const m = parseServerMessage(e.data);
        if (!m) return;
        if (!settled) {
          if (m.t === 'error') {
            settled = true;
            clearTimeout(timer);
            reject(new Error(m.code === 'full' ? 'この部屋は満員です' : m.code === 'playing' ? 'この部屋は遊んでいる最中です。終わってから入ってね' : '入れませんでした'));
            return;
          }
        }
        c.emit(m);
        if (!settled && m.t === 'roster' && c.slot >= 0) {
          settled = true;
          clearTimeout(timer);
          // ロビーで待っている間も部屋が閉じないよう、ときどき知らせる
          c.ping = setInterval(() => c.send({ t: 'ping' }), PING_INTERVAL_MS);
          resolve(c);
        }
      });
      ws.addEventListener('close', (e) => {
        c.closed = true;
        c.stopPing();
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error('サーバーにつなげませんでした'));
          return;
        }
        c.onClose?.(e.code === 4000 ? 'しばらく何もしなかったので部屋が閉じました' : '通信が切れました');
      });
    });
  }

  private stopPing(): void {
    if (this.ping) clearInterval(this.ping);
    this.ping = null;
  }

  send(m: ClientMessage): void {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(m));
  }

  close(): void {
    this.onClose = null;
    this.closed = true;
    this.stopPing();
    try {
      this.ws.close(1000, 'bye');
    } catch {
      // すでに閉じていれば何もしない
    }
  }
}

/** サーバーにつながらないときの、この端末だけの部屋（自分ひとり + CPU） */
export class LocalRoomClient extends LinkBase implements RoomLink {
  readonly local = true;
  readonly room = 'ひとりの部屋';
  private readonly rules = new Room(this.room, Date.now());

  constructor(name: string) {
    super();
    const { slot, out } = this.rules.join(Date.now());
    this.slot = slot ?? 0;
    this.deliver(out, true);
    this.send({ t: 'hello', name });
  }

  send(m: ClientMessage): void {
    if (this.closed) return;
    // 様子・位置は届ける相手がいないので、部屋のルールに渡すだけ
    this.deliver(this.rules.message(this.slot, m, Date.now()));
  }

  private deliver(out: readonly RoomOutput[], now = false): void {
    for (const o of out) {
      const mine = o.to === this.slot || (o.to === 'all' && o.except !== this.slot);
      if (!mine) continue;
      // サーバーと同じく、送ったあとで届く（受け取る側が準備できてから）
      if (now) this.emit(o.msg);
      else queueMicrotask(() => this.emit(o.msg));
    }
  }

  close(): void {
    this.onClose = null;
    this.closed = true;
  }
}
