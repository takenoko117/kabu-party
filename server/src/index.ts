/**
 * かぶくんパーティーのオンライン中継サーバー（Cloudflare Workers + Durable Objects）。
 *  - wss://<worker>/room/<部屋の名前> に WebSocket でつなぐと、名前ごとの部屋（Durable Object）に入る
 *  - GET /rooms でいまある部屋の一覧（JSON）。部屋は、ようすが変わるたびに一覧係（DirectoryObject）へ知らせる
 *  - 部屋のルールは ../../src/net/room.ts、一覧のルールは directory.ts、通信の形は ../../src/net/protocol.ts
 *  - GET / は動いているかの確認用
 */
import { DurableObject } from 'cloudflare:workers';
import { normalizeRoomName, parseClientMessage, type RoomSummary, type ServerMessage } from '../../src/net/protocol';
import { Directory, type DirectoryEntry } from './directory';
import { Room, type RoomOutput } from '../../src/net/room';

export interface Env {
  ROOMS: DurableObjectNamespace<RoomObject>;
  DIRECTORY: DurableObjectNamespace<DirectoryObject>;
  /** 接続を許す Origin（カンマ区切り）。空なら制限しない */
  ALLOWED_ORIGINS?: string;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/' || url.pathname === '/health') {
      return new Response('kabu-party server: ok', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    const allowed = (env.ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const origin = request.headers.get('Origin') ?? '';
    const originOk = allowed.length === 0 || allowed.includes(origin);
    if (url.pathname === '/rooms') {
      if (request.method !== 'GET') return new Response('method not allowed', { status: 405 });
      if (!originOk) return new Response('forbidden origin', { status: 403 });
      const res = await directory(env).fetch('https://directory/list');
      return new Response(res.body, {
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store',
          'access-control-allow-origin': allowed.length === 0 ? '*' : origin,
          vary: 'Origin',
        },
      });
    }
    const m = /^\/room\/([^/]+)$/.exec(url.pathname);
    if (!m) return new Response('not found', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
    if (!originOk) return new Response('forbidden origin', { status: 403 });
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

function directory(env: Env): DurableObjectStub<DirectoryObject> {
  return env.DIRECTORY.get(env.DIRECTORY.idFromName('directory'));
}

/** 同じようすでも、この間隔で知らせ直す（一覧から消えないように） */
const REPORT_REFRESH_MS = 60 * 1000;

/** 1 つの部屋。メッセージを中継する。誰からも 3 分間メッセージが来なければ閉じる */
export class RoomObject extends DurableObject<Env> {
  private room: Room | null = null;
  private roomName = '';
  private readonly sockets = new Map<number, WebSocket>();
  private alarmSet = false;
  private lastReport = '';
  private lastReportAt = 0;

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const name = decodeURIComponent(url.pathname.slice(1));
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();
    this.roomName = name;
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
    void this.report();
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
    if (msg.t !== 'pos' && msg.t !== 'snap' && msg.t !== 'act') void this.report();
  }

  private onClose(slot: number, ws: WebSocket): void {
    if (!this.room || this.sockets.get(slot) !== ws) return;
    this.sockets.delete(slot);
    this.deliver(this.room.leave(slot, Date.now()));
    void this.report();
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

  /** 一覧係へようすを知らせる（変わったとき・しばらくたったとき） */
  private async report(): Promise<void> {
    const summary: RoomSummary | null = this.room?.summary() ?? null;
    const text = JSON.stringify(summary);
    const now = Date.now();
    if (text === this.lastReport && now - this.lastReportAt < REPORT_REFRESH_MS) return;
    this.lastReport = text;
    this.lastReportAt = now;
    try {
      await directory(this.env).fetch('https://directory/update', {
        method: 'POST',
        body: JSON.stringify({ name: this.roomName, summary }),
      });
    } catch {
      // 一覧に載らなくても、部屋は遊べる
      this.lastReport = '';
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
    this.room = null;
    await this.report();
    this.room = room;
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

/** 部屋の一覧係（1 つだけ）。部屋のようすを保存しておき、一覧を返す */
export class DirectoryObject extends DurableObject<Env> {
  private readonly dir = new Directory();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.list<DirectoryEntry>({ prefix: 'r:' });
      for (const e of saved.values()) this.dir.entries.set(e.name, e);
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const now = Date.now();
    if (url.pathname === '/update' && request.method === 'POST') {
      let body: { name?: unknown; summary?: unknown };
      try {
        body = await request.json();
      } catch {
        return new Response('bad', { status: 400 });
      }
      const name = normalizeRoomName(body.name);
      if (!name) return new Response('bad', { status: 400 });
      const e = this.dir.update(name, body.summary ?? null, now);
      if (e) await this.ctx.storage.put(`r:${name}`, e);
      else await this.ctx.storage.delete(`r:${name}`);
      return new Response('ok');
    }
    if (url.pathname === '/list') {
      const gone = this.dir.prune(now);
      if (gone.length) await this.ctx.storage.delete(gone.map((n) => `r:${n}`));
      return new Response(JSON.stringify({ rooms: this.dir.list(now) }));
    }
    return new Response('not found', { status: 404 });
  }
}
