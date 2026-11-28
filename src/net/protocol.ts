/**
 * オンライン鬼ごっこの通信の形。ブラウザ（src/net/RoomClient.ts）と中継サーバー（server/src）の両方から読むので、
 * ブラウザにも Cloudflare にも依存させない。
 *
 * しくみ（参照元のゲームと同じ考え方）
 *  - 部屋の名前が同じ人どうしが 1 つの部屋に入る（パスワードはない）。最大 6 人。
 *    いまある部屋は GET /rooms で一覧できる（部屋のようすは部屋ごとに一覧係へ知らせている）。
 *  - 席の番号がいちばん小さい人がホスト。ホストはハヤト・レーザー・当たり・CPU・決着を計算して、
 *    1 秒に 15 回、その様子（snap）を送る。
 *  - みんなは自分のかぶくんだけを自分の画面で動かし、その位置（pos）を 1 秒に 20 回送る。
 *  - パンチ・ロケット（act）はホストだけに届き、ホストが判定した結果が様子に載って全員に届く。
 *  - サーバーは中継するだけ（ゲームの計算はしない）。
 */

/** 部屋の定員 */
export const ROOM_CAPACITY = 6;
/** 誰からもメッセージが来ないまま、この時間がたつと部屋を閉じる（ミリ秒） */
export const ROOM_IDLE_MS = 3 * 60 * 1000;
/** 名前の最大文字数 */
export const NAME_MAX = 10;
/** 部屋の名前の最大文字数 */
export const ROOM_NAME_MAX = 16;
/** 1 通のメッセージの最大の長さ（文字） */
export const MAX_MESSAGE = 48000;
/** ホストが様子を送る間隔（秒） */
export const SNAP_INTERVAL = 1 / 15;
/** 位置を送る間隔（秒） */
export const POS_INTERVAL = 1 / 20;
/** 部屋にいる人が「まだいるよ」と知らせる間隔（ミリ秒）。ロビーで待っている間に部屋が閉じないように */
export const PING_INTERVAL_MS = 30 * 1000;
/** 一覧係が、知らせの来なくなった部屋を一覧から消すまでの時間（ミリ秒） */
export const ROOM_LIST_TTL_MS = ROOM_IDLE_MS + 60 * 1000;

export type StageId = 'town' | 'station';
export const STAGE_IDS: readonly StageId[] = ['town', 'station'];

export interface RosterEntry {
  slot: number;
  name: string;
}

export type RoomPhase = 'lobby' | 'playing';

/** 部屋の設定（ホストが決める） */
export interface RoomOptions {
  stage: StageId;
  /** CPU の数（人と合わせて 6 人まで） */
  cpu: number;
  /** 足かせと鎖でみんなをつなぐか */
  chain: boolean;
}

/**
 * 自分のかぶくんの様子（pos）。
 * [x, y, z, 向き, vx, vz, vy, 状態のビット（1: 地面 / 2: ふっとび中 / 4: ダッシュ中）, 動けない残り秒]
 */
export type PosPacket = number[];
/** パンチ / ロケット（act）。ロケットを撃つ向き [x, y, z] */
export type ActPacket = [number, number, number];

/** 一覧に出す部屋のようす */
export interface RoomSummary {
  name: string;
  /** 人の数 */
  players: number;
  cpu: number;
  stage: StageId;
  /** 足かせと鎖でつなぐ部屋か */
  chain: boolean;
  phase: RoomPhase;
  /** ホストの名前 */
  host: string;
}

export type ClientMessage =
  | { t: 'hello'; name: string }
  /** まだいるよ（中継はしない） */
  | { t: 'ping' }
  | { t: 'opts'; o: RoomOptions }
  | { t: 'start' }
  | { t: 'pos'; p: PosPacket }
  /** 様子の中身はゲーム側（src/games/tag/net.ts）が決める。サーバーは中を見ずに中継する */
  | { t: 'snap'; s: unknown }
  | { t: 'act'; a: ActPacket }
  /** ホストが「決着したのでロビーに戻る」 */
  | { t: 'end' };

export type ErrorCode = 'full' | 'playing' | 'bad_message' | 'not_host';

export type ServerMessage =
  | { t: 'welcome'; slot: number }
  | { t: 'roster'; host: number; phase: RoomPhase; players: RosterEntry[]; o: RoomOptions }
  | { t: 'start'; seed: number; players: RosterEntry[]; o: RoomOptions }
  | { t: 'pos'; s: number; p: PosPacket }
  | { t: 'snap'; s: unknown }
  | { t: 'act'; s: number; a: ActPacket }
  | { t: 'left'; s: number }
  | { t: 'error'; code: ErrorCode }
  | { t: 'closed' };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** 名前を整える（空なら null）。制御文字・記号と前後の空白を落とし、長さを切る */
export function normalizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u001f\u007f<>&"'`\\]/g, '').trim().slice(0, NAME_MAX);
  return s.length > 0 ? s : null;
}

/** 合言葉を整える（空・使えない文字だけなら null）。大文字小文字は区別しない */
export function normalizeRoomName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const s = raw.normalize('NFKC').replace(/[\u0000-\u001f\u007f\s/\\?#%<>&"'`]/g, '').toLowerCase().slice(0, ROOM_NAME_MAX);
  return s.length > 0 ? s : null;
}

/** 部屋の設定を確かめる（おかしな値は直す） */
export function normalizeOptions(raw: unknown): RoomOptions | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const stage = STAGE_IDS.includes(o.stage as StageId) ? (o.stage as StageId) : null;
  if (!stage || !isNum(o.cpu)) return null;
  // 足かせは「あり」と送られたときだけ（古いサーバーは送らないので、なし）
  return { stage, cpu: Math.max(0, Math.min(ROOM_CAPACITY - 1, Math.round(o.cpu))), chain: o.chain === true };
}

function parseNums(raw: unknown, min: number, max: number): number[] | null {
  if (!Array.isArray(raw) || raw.length < min || raw.length > max || !raw.every(isNum)) return null;
  return raw as number[];
}

/** クライアント → サーバーのメッセージを確かめる */
export function parseClientMessage(text: string): ClientMessage | null {
  if (text.length > MAX_MESSAGE) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  switch (m.t) {
    case 'hello': {
      const name = normalizeName(m.name);
      return name ? { t: 'hello', name } : null;
    }
    case 'opts': {
      const o = normalizeOptions(m.o);
      return o ? { t: 'opts', o } : null;
    }
    case 'start':
      return { t: 'start' };
    case 'end':
      return { t: 'end' };
    case 'ping':
      return { t: 'ping' };
    case 'pos': {
      const p = parseNums(m.p, 9, 9);
      return p ? { t: 'pos', p } : null;
    }
    case 'snap':
      return m.s && typeof m.s === 'object' ? { t: 'snap', s: m.s } : null;
    case 'act': {
      const a = parseNums(m.a, 3, 3);
      return a ? { t: 'act', a: [a[0], a[1], a[2]] } : null;
    }
    default:
      return null;
  }
}

function parseRoster(raw: unknown): RosterEntry[] | null {
  if (!Array.isArray(raw) || raw.length > ROOM_CAPACITY) return null;
  const out: RosterEntry[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') return null;
    const e = r as Record<string, unknown>;
    const name = normalizeName(e.name);
    if (!isNum(e.slot) || !name) return null;
    out.push({ slot: e.slot, name });
  }
  return out;
}

/** サーバー → クライアントのメッセージを確かめる */
export function parseServerMessage(text: string): ServerMessage | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  switch (m.t) {
    case 'welcome':
      return isNum(m.slot) ? { t: 'welcome', slot: m.slot } : null;
    case 'roster': {
      const players = parseRoster(m.players);
      const o = normalizeOptions(m.o);
      if (!players || !o || !isNum(m.host) || (m.phase !== 'lobby' && m.phase !== 'playing')) return null;
      return { t: 'roster', host: m.host, phase: m.phase, players, o };
    }
    case 'start': {
      const players = parseRoster(m.players);
      const o = normalizeOptions(m.o);
      return players && o && isNum(m.seed) ? { t: 'start', seed: m.seed, players, o } : null;
    }
    case 'pos': {
      const p = parseNums(m.p, 9, 9);
      return p && isNum(m.s) ? { t: 'pos', s: m.s, p } : null;
    }
    case 'snap':
      return m.s && typeof m.s === 'object' ? { t: 'snap', s: m.s } : null;
    case 'act': {
      const a = parseNums(m.a, 3, 3);
      return a && isNum(m.s) ? { t: 'act', s: m.s, a: [a[0], a[1], a[2]] } : null;
    }
    case 'left':
      return isNum(m.s) ? { t: 'left', s: m.s } : null;
    case 'error':
      return m.code === 'full' || m.code === 'playing' || m.code === 'bad_message' || m.code === 'not_host' ? { t: 'error', code: m.code } : null;
    case 'closed':
      return { t: 'closed' };
    default:
      return null;
  }
}

/** 部屋のようすを確かめる（おかしければ null） */
export function normalizeSummary(raw: unknown): RoomSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const name = normalizeRoomName(r.name);
  const o = normalizeOptions({ stage: r.stage, cpu: r.cpu, chain: r.chain });
  if (!name || name !== r.name || !o || !isNum(r.players) || (r.phase !== 'lobby' && r.phase !== 'playing')) return null;
  const players = Math.max(0, Math.min(ROOM_CAPACITY, Math.round(r.players)));
  if (players === 0) return null;
  return { name, players, cpu: o.cpu, stage: o.stage, chain: o.chain, phase: r.phase, host: normalizeName(r.host) ?? '' };
}

/** GET /rooms の返事を確かめる */
export function parseRoomList(raw: unknown): RoomSummary[] {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { rooms?: unknown }).rooms)) return [];
  const out: RoomSummary[] = [];
  for (const r of (raw as { rooms: unknown[] }).rooms) {
    const s = normalizeSummary(r);
    if (s) out.push(s);
  }
  return out;
}
