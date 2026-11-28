import { beforeAll, describe, expect, it } from 'vitest';
import * as C from '../src/games/tag/config';
import { TagNet } from '../src/games/tag/net';
import { initRapier, TagPhysics } from '../src/games/tag/physics';
import { NO_INPUT, TagSim, type PlayerSetup, type SimRole } from '../src/games/tag/sim';
import { generateTown } from '../src/games/tag/town';
import type { RoomClient } from '../src/net/RoomClient';
import type { ClientMessage, ServerMessage } from '../src/net/protocol';

/** 中継サーバーのかわり（送ったものを、すぐ相手に届ける） */
class FakeRelay {
  readonly clients: FakeClient[] = [];
  deliver(from: FakeClient, m: ClientMessage): void {
    for (const c of this.clients) {
      if (c === from) continue;
      if (m.t === 'pos') c.emit({ t: 'pos', s: from.slot, p: m.p });
      if (m.t === 'snap') c.emit({ t: 'snap', s: m.s });
      if (m.t === 'act' && c.slot === 0) c.emit({ t: 'act', s: from.slot, a: m.a });
    }
  }
}

class FakeClient {
  private readonly listeners = new Set<(m: ServerMessage) => void>();
  constructor(
    readonly slot: number,
    private readonly relay: FakeRelay,
  ) {
    relay.clients.push(this);
  }
  listen(l: (m: ServerMessage) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  send(m: ClientMessage): void {
    // 本物と同じく JSON を通す（送れない値が混ざっていないか確かめる）
    this.relay.deliver(this, JSON.parse(JSON.stringify(m)) as ClientMessage);
  }
  emit(m: ServerMessage): void {
    for (const l of this.listeners) l(m);
  }
}

const SETUPS: PlayerSetup[] = [
  { name: 'ホスト', color: '#fff', cpu: false },
  { name: 'ゲスト', color: '#f00', cpu: false },
  { name: 'CPU', color: '#00f', cpu: true },
];

function makeSide(role: SimRole, selfId: number, relay: FakeRelay): { sim: TagSim; net: TagNet } {
  const sim = new TagSim(new TagPhysics(generateTown(5)), SETUPS, 5, role);
  for (const p of sim.players) if (p.id !== selfId && (!p.setup.cpu || role === 'guest')) p.remote = true;
  const client = new FakeClient(selfId, relay) as unknown as RoomClient;
  const net = new TagNet(sim, client, selfId, new Map([[0, 0], [1, 1]]), 0);
  return { sim, net };
}

beforeAll(async () => {
  await initRapier();
});

describe('オンラインの同期', () => {
  it('ゲストの動きはホストへ、ハヤトと CPU の様子はゲストへ届く', () => {
    const relay = new FakeRelay();
    const host = makeSide('host', 0, relay);
    const guest = makeSide('guest', 1, relay);
    expect(guest.sim.hayatos.length).toBe(0);
    guest.sim.players[1].input = { ...NO_INPUT, mx: 1 };
    host.sim.players[2].input = { ...NO_INPUT, mz: 1 };
    for (let i = 0; i < 120; i++) {
      host.sim.step(C.SIM_DT);
      host.net.collect(host.sim.events);
      host.sim.events.length = 0;
      host.net.update(C.SIM_DT, true);
      guest.sim.step(C.SIM_DT);
      guest.sim.events.length = 0;
      guest.net.update(C.SIM_DT, true);
    }
    // ハヤトはホストと同じ数・ほぼ同じ場所
    expect(guest.sim.hayatos.length).toBe(host.sim.hayatos.length);
    const hh = host.sim.hayatos[0];
    const gh = guest.sim.hayatos.find((h) => h.id === hh.id)!;
    expect(Math.hypot(gh.pos.x - hh.pos.x, gh.pos.z - hh.pos.z)).toBeLessThan(1.5);
    // CPU はホストの画面と同じあたり
    const hc = host.sim.players[2];
    const gc = guest.sim.players[2];
    expect(Math.hypot(gc.pos.x - hc.pos.x, gc.pos.z - hc.pos.z)).toBeLessThan(1.5);
    // ゲストが歩いた分は、ホストの画面にも出る
    const gp = guest.sim.players[1];
    const hp = host.sim.players[1];
    expect(Math.hypot(gp.pos.x - hp.pos.x, gp.pos.z - hp.pos.z)).toBeLessThan(1.5);
  });

  it('ホストで当たったふっとびと HP は、ゲストに届く', () => {
    const relay = new FakeRelay();
    const host = makeSide('host', 0, relay);
    const guest = makeSide('guest', 1, relay);
    for (let i = 0; i < 10; i++) {
      host.sim.step(C.SIM_DT);
      host.net.update(C.SIM_DT, true);
      guest.sim.step(C.SIM_DT);
      guest.net.update(C.SIM_DT, true);
    }
    const target = host.sim.players[1];
    expect(host.sim.hurt(target, 1, 0, 'laser')).toBe(true);
    for (let i = 0; i < 10; i++) {
      host.sim.step(C.SIM_DT);
      host.net.collect(host.sim.events);
      host.sim.events.length = 0;
      host.net.update(C.SIM_DT, true);
      guest.sim.step(C.SIM_DT);
      guest.net.update(C.SIM_DT, true);
    }
    const me = guest.sim.players[1];
    expect(me.hp).toBe(C.MAX_HP - 1);
    expect(me.flinging).toBe(true);
    expect(guest.net.drainEvents().some((e) => e.t === 'hit' && e.p === 1)).toBe(true);
  });

  it('ゲストのパンチはホストで判定される', () => {
    const relay = new FakeRelay();
    const host = makeSide('host', 0, relay);
    const guest = makeSide('guest', 1, relay);
    guest.sim.players[1].input = { ...NO_INPUT, action: true };
    guest.sim.step(C.SIM_DT);
    guest.net.update(C.SIM_DT, true);
    expect(host.sim.players[1].pendingAction).not.toBeNull();
    // ロケットを持っていなければ、返事を待たずに自分の画面でこん棒を振る
    expect(guest.sim.players[1].swingAnim).toBeGreaterThan(0.9);
  });

  it('ホストがこん棒を振ると、ゲストの画面でも振る', () => {
    const relay = new FakeRelay();
    const host = makeSide('host', 0, relay);
    const guest = makeSide('guest', 1, relay);
    host.sim.players[0].input = { ...NO_INPUT, action: true };
    for (let i = 0; i < 8; i++) {
      host.sim.step(C.SIM_DT);
      host.sim.players[0].input = NO_INPUT;
      host.net.collect(host.sim.events);
      host.sim.events.length = 0;
      host.net.update(C.SIM_DT, true);
      guest.sim.step(C.SIM_DT);
      guest.net.update(C.SIM_DT, true);
    }
    expect(guest.sim.players[0].swingAnim).toBeGreaterThan(0.5);
  });

  it('足かせありなら、ゲストが走っても鎖の長さほどしか離れず、ホストの画面でもつながっている', () => {
    const relay = new FakeRelay();
    const host = makeSide('host', 0, relay);
    const guest = makeSide('guest', 1, relay);
    host.sim.chained = true;
    guest.sim.chained = true;
    // CPU は止めておく
    host.sim.players[2].input = NO_INPUT;
    guest.sim.players[1].input = { ...NO_INPUT, mx: 1 };
    for (let i = 0; i < 60 * 5; i++) {
      host.sim.step(C.SIM_DT);
      host.sim.events.length = 0;
      host.sim.hayatos.length = 0;
      host.net.update(C.SIM_DT, true);
      guest.sim.step(C.SIM_DT);
      guest.sim.events.length = 0;
      guest.net.update(C.SIM_DT, true);
    }
    for (const sim of [host.sim, guest.sim]) {
      const [a, b] = sim.players;
      expect(Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z)).toBeLessThan(C.CHAIN_LENGTH + 1.5);
    }
  });
});
