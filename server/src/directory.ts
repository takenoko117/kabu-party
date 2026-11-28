/**
 * 部屋の一覧係のルール。部屋（RoomObject）がようすが変わるたびに知らせ、一覧（GET /rooms）はここから作る。
 * Cloudflare の API には触らない（tests/directory.test.ts から確かめる）。保存は index.ts の DirectoryObject がする。
 */
import { ROOM_CAPACITY, ROOM_LIST_TTL_MS, normalizeSummary, type RoomSummary } from '../../src/net/protocol';

export interface DirectoryEntry extends RoomSummary {
  /** 最後に知らせが来た時刻 */
  at: number;
}

/** 一覧に出す部屋の数の上限（いたずらで増えすぎないように） */
export const LIST_MAX = 60;

export class Directory {
  readonly entries = new Map<string, DirectoryEntry>();

  /** 部屋のようすを受け取る。null（誰もいない）なら消す。変わったものを返す（保存用） */
  update(name: string, raw: unknown, now: number): DirectoryEntry | null {
    const s = raw === null ? null : normalizeSummary(raw);
    if (!s || s.name !== name) {
      this.entries.delete(name);
      return null;
    }
    const e: DirectoryEntry = { ...s, at: now };
    this.entries.set(name, e);
    return e;
  }

  /** 古くなった部屋を消し、消した名前を返す */
  prune(now: number): string[] {
    const gone: string[] = [];
    for (const [name, e] of this.entries) {
      if (now - e.at > ROOM_LIST_TTL_MS) {
        this.entries.delete(name);
        gone.push(name);
      }
    }
    return gone;
  }

  /** 一覧。入れる部屋（待っていて空きがある）を先に、人の多い順 */
  list(now: number): RoomSummary[] {
    this.prune(now);
    const open = (e: RoomSummary): number => (e.phase === 'lobby' && e.players < ROOM_CAPACITY ? 0 : 1);
    return [...this.entries.values()]
      .sort((a, b) => open(a) - open(b) || b.players - a.players || a.name.localeCompare(b.name))
      .slice(0, LIST_MAX)
      .map(({ name, players, cpu, stage, chain, phase, host }) => ({ name, players, cpu, stage, chain, phase, host }));
  }
}
