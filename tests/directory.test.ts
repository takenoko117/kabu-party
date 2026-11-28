import { describe, expect, it } from 'vitest';
import { Directory } from '../server/src/directory';
import { ROOM_CAPACITY, ROOM_LIST_TTL_MS, parseRoomList } from '../src/net/protocol';
import { Room } from '../src/net/room';

describe('部屋の一覧', () => {
  it('部屋のようすが一覧に載り、誰もいなくなると消える', () => {
    const d = new Directory();
    const r = new Room('かぶ部屋', 0);
    r.join(0);
    r.message(0, { t: 'hello', name: 'たろう' }, 0);
    d.update('かぶ部屋', r.summary(), 0);
    expect(d.list(0)).toEqual([{ name: 'かぶ部屋', players: 1, cpu: 0, stage: 'town', chain: false, phase: 'lobby', host: 'たろう' }]);
    r.leave(0, 1);
    expect(r.summary()).toBeNull();
    d.update('かぶ部屋', r.summary(), 1);
    expect(d.list(1)).toEqual([]);
  });

  it('入れる部屋が先、遊んでいる部屋や満員はあと。古い知らせは消える', () => {
    const d = new Directory();
    d.update('playing', { name: 'playing', players: 3, cpu: 0, stage: 'town', phase: 'playing', host: 'a' }, 0);
    d.update('full', { name: 'full', players: ROOM_CAPACITY, cpu: 0, stage: 'town', phase: 'lobby', host: 'b' }, 0);
    d.update('open', { name: 'open', players: 1, cpu: 2, stage: 'station', chain: true, phase: 'lobby', host: 'c' }, 10);
    expect(d.list(10).map((r) => r.name)).toEqual(['open', 'full', 'playing']);
    expect(d.list(ROOM_LIST_TTL_MS + 5).map((r) => r.name)).toEqual(['open']);
  });

  it('名前の合わない知らせ・おかしな知らせは載せない', () => {
    const d = new Directory();
    d.update('a', { name: 'b', players: 1, cpu: 0, stage: 'town', phase: 'lobby', host: '' }, 0);
    d.update('c', { name: 'c', players: 1, cpu: 0, stage: 'moon', phase: 'lobby', host: '' }, 0);
    expect(d.list(0)).toEqual([]);
    expect(parseRoomList({ rooms: [{ name: 'x', players: 2, cpu: 1, stage: 'town', chain: true, phase: 'lobby', host: '<b>' }, 'bad'] })).toEqual([
      { name: 'x', players: 2, cpu: 1, stage: 'town', chain: true, phase: 'lobby', host: 'b' },
    ]);
    expect(parseRoomList(null)).toEqual([]);
  });

  it('ping は中継せず、部屋を起こしておくだけ', () => {
    const r = new Room('p', 0);
    r.join(0);
    expect(r.message(0, { t: 'ping' }, 1000)).toEqual([]);
    expect(r.lastActivity).toBe(1000);
  });
});
