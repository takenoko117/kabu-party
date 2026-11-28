import { describe, expect, it } from 'vitest';
import { Room } from '../src/net/room';
import { LocalRoomClient } from '../src/net/RoomClient';
import { normalizeRoomName, parseClientMessage, parseServerMessage, ROOM_CAPACITY } from '../src/net/protocol';

describe('オンラインの部屋', () => {
  it('入った順に席が決まり、いちばん小さい席がホスト', () => {
    const r = new Room('test', 0);
    const a = r.join(0);
    const b = r.join(0);
    expect(a.slot).toBe(0);
    expect(b.slot).toBe(1);
    expect(r.host).toBe(0);
    r.leave(0, 1);
    expect(r.host).toBe(1);
  });

  it('定員をこえると断り、試合中は入れない', () => {
    const r = new Room('test', 0);
    for (let i = 0; i < ROOM_CAPACITY; i++) expect(r.join(0).slot).toBe(i);
    expect(r.join(0).error).toBe('full');
    const r2 = new Room('t2', 0);
    r2.join(0);
    r2.message(0, { t: 'start' }, 0);
    expect(r2.join(0).error).toBe('playing');
  });

  it('ホストだけが設定を変えて始められ、CPU は定員の残りまで', () => {
    const r = new Room('test', 0, () => 0.5);
    r.join(0);
    r.join(0);
    expect(r.message(1, { t: 'start' }, 0)[0].msg).toEqual({ t: 'error', code: 'not_host' });
    r.message(0, { t: 'opts', o: { stage: 'station', cpu: 9, chain: true } }, 0);
    expect(r.options).toEqual({ stage: 'station', cpu: ROOM_CAPACITY - 2, chain: true });
    const out = r.message(0, { t: 'start' }, 0);
    expect(out[0].msg.t).toBe('start');
    expect(r.phase).toBe('playing');
  });

  it('位置は本人以外へ、パンチはホストへ、様子はホストからだけ中継する', () => {
    const r = new Room('test', 0);
    r.join(0);
    r.join(0);
    r.message(0, { t: 'start' }, 0);
    const pos = r.message(1, { t: 'pos', p: [1, 2, 3, 0, 0, 0, 0, 1, 0] }, 0);
    expect(pos[0]).toMatchObject({ to: 'all', except: 1 });
    const act = r.message(1, { t: 'act', a: [0, 0, 1] }, 0);
    expect(act[0]).toMatchObject({ to: 0, msg: { t: 'act', s: 1 } });
    expect(r.message(1, { t: 'snap', s: {} }, 0)).toEqual([]);
    const snap = r.message(0, { t: 'snap', s: { a: 1 } }, 0, '{"t":"snap","s":{"a":1}}');
    expect(snap[0]).toMatchObject({ to: 'all', except: 0, raw: '{"t":"snap","s":{"a":1}}' });
  });

  it('試合中にホストが抜けるとロビーに戻る', () => {
    const r = new Room('test', 0);
    r.join(0);
    r.join(0);
    r.message(0, { t: 'start' }, 0);
    const out = r.leave(0, 1);
    expect(out[0].msg).toEqual({ t: 'left', s: 0 });
    expect(r.phase).toBe('lobby');
  });

  it('メッセージの形を確かめる', () => {
    expect(parseClientMessage('{"t":"hello","name":"  かぶ<b>  "}')).toEqual({ t: 'hello', name: 'かぶb' });
    expect(parseClientMessage('{"t":"pos","p":[1,2]}')).toBeNull();
    expect(parseClientMessage('not json')).toBeNull();
    expect(parseServerMessage('{"t":"welcome","slot":2}')).toEqual({ t: 'welcome', slot: 2 });
    expect(normalizeRoomName(' ＫＡＢＵ 123 ')).toBe('kabu123');
    expect(normalizeRoomName('   ')).toBeNull();
  });

  it('サーバーにつながらないときの部屋でも、CPU を入れてはじめられる', async () => {
    const c = new LocalRoomClient('たろう');
    const got: string[] = [];
    c.listen((m) => got.push(m.t));
    await Promise.resolve();
    expect(c.isHost).toBe(true);
    expect(c.roster).toEqual([{ slot: 0, name: 'たろう' }]);
    c.send({ t: 'opts', o: { stage: 'station', cpu: 3, chain: true } });
    c.send({ t: 'start' });
    c.send({ t: 'pos', p: [0, 0, 0, 0, 0, 0, 0, 1, 0] });
    await Promise.resolve();
    expect(c.options).toEqual({ stage: 'station', cpu: 3, chain: true });
    expect(got).toContain('start');
    expect(got).not.toContain('pos');
    expect(c.phase).toBe('playing');
  });
});
