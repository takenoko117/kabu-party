/**
 * 中継サーバーの部屋へつなぐ（ブラウザの WebSocket）。届いたメッセージを確かめてから知らせる。
 * 部屋の顔ぶれ（roster）と自分の席・ホストの席を覚えておく。
 */
import {
  normalizeRoomName,
  parseServerMessage,
  type ClientMessage,
  type RoomOptions,
  type RoomPhase,
  type RosterEntry,
  type ServerMessage,
} from './protocol';

/** 中継サーバーの場所（ビルドのときに VITE_TAG_SERVER で決める。開発中は手元のサーバー） */
export const SERVER_URL: string =
  (import.meta.env.VITE_TAG_SERVER as string | undefined) || (import.meta.env.DEV ? 'ws://localhost:8787' : '');

export function onlineAvailable(): boolean {
  return SERVER_URL.length > 0;
}

export type RoomListener = (m: ServerMessage) => void;

export class RoomClient {
  slot = -1;
  host = -1;
  phase: RoomPhase = 'lobby';
  roster: RosterEntry[] = [];
  options: RoomOptions = { stage: 'town', cpu: 0 };
  /** 切れたか */
  closed = false;
  private readonly listeners = new Set<RoomListener>();
  onClose: ((reason: string) => void) | null = null;

  private constructor(
    private readonly ws: WebSocket,
    readonly room: string,
  ) {}

  /** 部屋に入る。席が決まったら返す（断られたらエラー） */
  static connect(roomRaw: string, name: string): Promise<RoomClient> {
    const room = normalizeRoomName(roomRaw);
    if (!room) return Promise.reject(new Error('合言葉を入れてね'));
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
        c.absorb(m);
        if (!settled) {
          if (m.t === 'error') {
            settled = true;
            clearTimeout(timer);
            reject(new Error(m.code === 'full' ? 'この部屋は満員です' : m.code === 'playing' ? 'この部屋は遊んでいる最中です。終わってから入ってね' : '入れませんでした'));
            return;
          }
          if (m.t === 'roster' && c.slot >= 0) {
            settled = true;
            clearTimeout(timer);
            resolve(c);
          }
        }
        for (const l of c.listeners) l(m);
      });
      ws.addEventListener('close', (e) => {
        c.closed = true;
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

  /** 部屋の様子を覚える */
  private absorb(m: ServerMessage): void {
    if (m.t === 'welcome') this.slot = m.slot;
    if (m.t === 'roster') {
      this.host = m.host;
      this.phase = m.phase;
      this.roster = m.players;
      this.options = m.o;
    }
    if (m.t === 'start') this.phase = 'playing';
  }

  get isHost(): boolean {
    return this.slot >= 0 && this.slot === this.host;
  }

  listen(l: RoomListener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  send(m: ClientMessage): void {
    if (this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(m));
  }

  close(): void {
    this.onClose = null;
    this.closed = true;
    try {
      this.ws.close(1000, 'bye');
    } catch {
      // すでに閉じていれば何もしない
    }
  }
}
