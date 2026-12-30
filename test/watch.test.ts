import { describe, it, vi } from 'vitest';

import { BridgeWatch, WrongBridge, type WatchOptions } from '../src/bridge/watch.js';
import type { WirePress } from '../src/model/wire.js';
import { everything, FakeBridge, LAMP, REMOTE, type FakeOptions } from './fake-bridge.js';
import { pause, until } from './fake-homebridge.js';

type Ending = (end: () => unknown) => void;

async function bridge(ending: Ending, options: FakeOptions = {}): Promise<FakeBridge> {
  const one = await new FakeBridge(options, everything()).start();
  ending(() => one.stop());
  return one;
}

function watch(ending: Ending, options: Partial<WatchOptions> & { hosts: string[] }) {
  const one = new BridgeWatch({ id: 'A1B2', ...options });
  const heard = { lists: [] as Array<{ devices: string[]; all: boolean }>, presses: [] as WirePress[], trouble: [] as string[] };
  one.on('devices', (devices, all) => heard.lists.push({ devices: devices.map((d) => d.ieee), all }));
  one.on('press', (press) => heard.presses.push(press));
  one.on('trouble', (error) => heard.trouble.push(error instanceof WrongBridge ? 'wrong' : error.code));
  ending(() => one.stop());
  one.start();
  return { one, heard };
}

// Side by side, since most of their time is waiting
describe.concurrent('BridgeWatch', () => {
  it('waits for news where the bridge can', async ({ expect, onTestFinished }) => {
    const b = await bridge(onTestFinished, { waits: true });
    const { heard } = watch(onTestFinished, { hosts: [b.host] });
    await until(() => heard.lists.length === 1);
    expect(heard.lists[0]).toMatchObject({ all: true });
    await until(() => b.polls.length === 2);
    b.set(LAMP, 1, { Power: 0 });
    await until(() => heard.lists.length === 2);
    // told by the request that was waiting, not by one that came later
    expect(b.polls.length).toBeLessThanOrEqual(3);
    expect(b.polls[1].wait).toBe(25);
    expect(heard.lists[1]).toEqual({ devices: [LAMP], all: false });
    b.press(REMOTE, 1, 'single');
    await until(() => heard.presses.length === 1);
    expect(b.mostAtOnce).toBe(1);
  });

  it('asks once a second where it can not', async ({ expect, onTestFinished }) => {
    const b = await bridge(onTestFinished);
    const { heard } = watch(onTestFinished, { hosts: [b.host] });
    await until(() => heard.lists.length >= 3);
    // over all of them: one that arrives late shortens the gap to the next
    expect(b.polls.at(-1)!.at - b.polls[0].at).toBeGreaterThan((b.polls.length - 1) * 1000 - 400);
    b.press(REMOTE, 2, 'double');
    await until(() => heard.presses.length === 1);
    expect(heard.presses).toEqual([{ dev: REMOTE, ep: 2, press: 'double' }]);
  });

  it('does not hurry a bridge that has no place to wait', async ({ expect, onTestFinished }) => {
    const b = await bridge(onTestFinished, { waits: true });
    b.noSlots = true;
    watch(onTestFinished, { hosts: [b.host] });
    await pause(2300);
    expect(b.polls.length).toBeLessThanOrEqual(4);
    expect(b.polls.at(-1)!.wait).toBe(25); // and still asks for one
  });

  it('gets over a restart of the bridge', async ({ expect, onTestFinished }) => {
    const b = await bridge(onTestFinished, { waits: true, password: 'secret' });
    const { one, heard } = watch(onTestFinished, { hosts: [b.host], password: 'secret' });
    await until(() => heard.lists.length === 1);
    await b.stop();
    await until(() => heard.trouble.length === 1);
    expect(one.way).toBeUndefined();
    b.restart();
    await b.start();
    await until(() => heard.lists.length === 2, 8000);
    expect(heard.lists[1].all).toBe(true);
    expect(heard.trouble).toEqual(['no_answer']);
    expect(b.logins).toBe(2);
  });

  for (const waits of [true, false]) {
    it(`loses no press when its connection is closed, ${waits ? 'waiting' : 'polling'}`, async ({ expect, onTestFinished }) => {
      const b = await bridge(onTestFinished, { waits });
      const { heard } = watch(onTestFinished, { hosts: [b.host] });
      await until(() => b.polls.length === 2);
      b.connections.forEach((socket) => socket.destroy());
      b.press(REMOTE, 1, 'single');
      await until(() => heard.presses.length === 1);
      expect(b.polls.filter((p) => p.since === 0)).toHaveLength(1);
      expect(heard.trouble).toEqual([]);
    });
  }

  it('looks for a bridge that has another address now', async ({ expect, onTestFinished }) => {
    const other = await bridge(onTestFinished, { id: 'FFFF', waits: true });
    const b = await bridge(onTestFinished, { waits: true });
    const { heard } = watch(onTestFinished, { hosts: [other.host], seek: async () => b.host });
    await until(() => heard.lists.length === 1, 9000);
    expect(heard.trouble).toEqual(['wrong']);
    expect(other.polls).toHaveLength(0);
  });
});

describe('BridgeWatch, with another clock', () => {
  it('forgets presses that may be old', async ({ expect, onTestFinished }) => {
    const b = await bridge(onTestFinished, { waits: true });
    const { heard } = watch(onTestFinished, { hosts: [b.host] });
    await until(() => b.polls.length === 2);
    const real = Date.now;
    let ahead = 7000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => real() + ahead);
    onTestFinished(() => clock.mockRestore());
    b.press(REMOTE, 1, 'single'); // the request had been waiting, so this one is new
    await until(() => heard.presses.length === 1);

    b.waits = false; // from now on nothing says when a press was
    b.version = '0.12.1';
    b.set(LAMP, 1, { Power: 0 });
    await until(() => heard.lists.filter((l) => l.all).length === 2);
    b.press(REMOTE, 1, 'single');
    ahead = 20_000;
    await until(() => heard.lists.filter((l) => !l.all).length >= 4);
    expect(heard.presses).toHaveLength(1);
  });
});
