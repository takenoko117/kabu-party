/**
 * かぶくんパーティーのオンライン中継サーバー（Cloudflare Workers + Durable Objects）。
 *  - wss://<worker>/room/<合言葉> に WebSocket でつなぐと、合言葉ごとの部屋（Durable Object）に入る
 *  - 部屋のルールは room.ts、通信の形は ../../src/net/protocol.ts
 *  - GET / は動いているかの確認用
 */
import { DurableObject } from 'cloudflare:workers';
import { normalizeRoomName, parseClientMessage, type ServerMessage } from '../../src/net/protocol';
import { Room, type RoomOutput } from './room';

export interface Env {
  ROOMS: DurableObjectNamespace<RoomObject>;
  /** 接続を許す Origin（カンマ区切り）。空なら制限しない */
  ALLOWED_ORIGINS?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/' || url.pathname === '/health') {
      return new Response('kabu-party server: ok', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    const m = /^\/room\/([^/]+)$/.exec(url.pathname);
    if (!m) return new Response('not found', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    const allowed = (env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const origin = request.headers.get('Origin') ?? '';
    if (allowed.length > 0 && !allowed.includes(origin)) return new Response('forbidden origin', { status: 403 });
    let raw: string;
    try {
      raw = decodeURIComponent(m[1]);
    } catch {
      return new Response('bad room name', { status: 400 });
    }
    const name = normalizeRoomName(raw);
    if (!name) return new Response('bad room name', { status: 400 });
    const stub = env.ROOMS.get(env.ROOMS.idFromName(name));
    return stub.fetch(new Request(`https://room/${encodeURIComponent(name)}`, request));
  },
};

/** 1 つの部屋。メッセージを中継する。誰からも 3 分間メッセージが来なければ閉じる */
export class RoomObject extends DurableObject<Env> {
  private room: Room | null = null;
  private readonly sockets = new Map<number, WebSocket>();
  private alarmSet = false;

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const name = decodeURIComponent(url.pathname.slice(1));
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();
    this.room ??= new Room(name, Date.now());
    const { slot, out, error } = this.room.join(Date.now());
    if (slot === null) {
      const code = error ?? 'full';
      server.send(JSON.stringify({ t: 'error', code } satisfies ServerMessage));
      server.close(code === 'playing' ? 4006 : 4001, code);
      return new Response(null, { status: 101, webSocket: client });
    }
    this.sockets.set(slot, server);
    server.addEventListener('message', (e) => this.onMessage(slot, server, e.data));
    server.addEventListener('close', () => this.onClose(slot, server));
    server.addEventListener('error', () => this.onClose(slot, server));
    this.deliver(out);
    await this.ensureAlarm();
    return new Response(null, { status: 101, webSocket: client });
  }

  private onMessage(slot: number, ws: WebSocket, data: unknown): void {
    if (!this.room || this.sockets.get(slot) !== ws) return;
    const text = typeof data === 'string' ? data : null;
    const msg = text ? parseClientMessage(text) : null;
    if (!msg) {
      ws.send(JSON.stringify({ t: 'error', code: 'bad_message' } satisfies ServerMessage));
      return;
    }
    this.deliver(this.room.message(slot, msg, Date.now(), msg.t === 'snap' ? text! : undefined));
    void this.ensureAlarm();
  }

  private onClose(slot: number, ws: WebSocket): void {
    if (!this.room || this.sockets.get(slot) !== ws) return;
    this.sockets.delete(slot);
    this.deliver(this.room.leave(slot, Date.now()));
    if (this.room.empty) void this.destroy();
  }

  private deliver(out: readonly RoomOutput[]): void {
    for (const { to, except, msg, raw } of out) {
      const text = raw ?? JSON.stringify(msg);
      const targets = to === 'all' ? [...this.sockets.entries()].filter(([s]) => s !== except).map(([, ws]) => ws) : [this.sockets.get(to)];
      for (const ws of targets) {
        try {
          ws?.send(text);
        } catch {
          // 切れかけの接続への送信の失敗は無視する（close で片付く）
        }
      }
    }
  }

  private async ensureAlarm(): Promise<void> {
    if (this.alarmSet || !this.room) return;
    this.alarmSet = true;
    await this.ctx.storage.setAlarm(this.room.idleDeadline);
  }

  async alarm(): Promise<void> {
    this.alarmSet = false;
    const room = this.room;
    if (!room) {
      await this.ctx.storage.deleteAll();
      return;
    }
    if (!room.isIdle(Date.now())) {
      await this.ensureAlarm();
      return;
    }
    const closed = JSON.stringify({ t: 'closed' } satisfies ServerMessage);
    for (const ws of this.sockets.values()) {
      try {
        ws.send(closed);
        ws.close(4000, 'idle');
      } catch {
        // すでに切れていれば何もしない
      }
    }
    await this.destroy();
  }

  private async destroy(): Promise<void> {
    this.sockets.clear();
    this.room = null;
    this.alarmSet = false;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
}
