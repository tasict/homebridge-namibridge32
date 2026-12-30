import dns from 'node:dns';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { BridgeClient } from '../src/bridge/client.js';
import { CommandLine } from '../src/bridge/commands.js';
import { findBridges } from '../src/bridge/discovery.js';
import { BridgeHome, GONE_MS } from '../src/bridge/home.js';
import { closeAll, news, read, type News } from '../src/settings-server.js';
import { writeSnapshot } from '../src/store.js';
import type { WireDevice } from '../src/model/wire.js';
import { climate, CLIMATE, everything, FakeBridge, lamp, LAMP, REMOTE, remote, SWITCH, wallSwitch, type FakeOptions } from './fake-bridge.js';

const ending: Array<() => unknown> = [];
afterEach(async () => {
  for (const end of ending.splice(0).reverse()) {
    await end();
  }
});

async function bridge(options: FakeOptions = {}, devices: WireDevice[] = everything()): Promise<FakeBridge> {
  const one = await new FakeBridge(options, devices).start();
  ending.push(() => one.stop());
  return one;
}

describe('BridgeClient', () => {
  it('signs in once, however much is asked, and out at the end', async () => {
    const b = await bridge({ password: 'secret' });
    const client = new BridgeClient(b.host, 'secret');
    const all = await Promise.all([client.devices(0), client.command(SWITCH, 1, 'Power', [0], 3000), client.devices(0)]);
    expect((all[0] as { devices: unknown[] }).devices).toHaveLength(11);
    expect(b.logins).toBe(1);
    b.logOutAll(); // as a restart does
    await client.devices(0);
    expect(b.logins).toBe(2);
    await client.close();
    expect(b.logouts).toBe(1);
  });

  it('tries a wrong password once and not again', async () => {
    const b = await bridge({ password: 'secret' });
    const client = new BridgeClient(b.host, 'wrong');
    for (let i = 0; i < 4; i++) {
      await expect(client.devices(0)).rejects.toMatchObject({ code: 'password_wrong' });
    }
    expect(b.logins).toBe(1);
    client.abort();
    const none = new BridgeClient(b.host);
    await expect(none.devices(0)).rejects.toMatchObject({ code: 'password_needed' });
    none.abort();
  });

  it('never has more than two connections', async () => {
    const b = await bridge({ waits: true });
    const client = new BridgeClient(b.host);
    const { rev } = await client.devices(0);
    const waiting = client.devices(rev, 25);
    for (let i = 0; i < 5; i++) {
      await client.command(SWITCH, 2, 'Power', [0], 3000);
    }
    await waiting;
    expect(b.connections.size).toBe(2);
    await client.close();
  });

  it('looks a name up for IPv4 only', async () => {
    const lookup = vi.spyOn(dns, 'lookup');
    ending.push(() => lookup.mockRestore());
    const { host } = await bridge();
    const client = new BridgeClient(host.replace('127.0.0.1', 'localhost'));
    ending.push(() => client.close());
    expect((await client.info()).bridge_id).toBe('A1B2');
    const asked = lookup.mock.calls.filter(([name]) => name === 'localhost').map(([, options]) => options);
    expect(asked).toEqual([expect.objectContaining({ family: 4 })]);
  });

  it('gives up after the time it was given', async () => {
    const b = await bridge();
    b.silent = true;
    const client = new BridgeClient(b.host, '', 200);
    const before = Date.now();
    await expect(client.info()).rejects.toMatchObject({ code: 'no_answer', reason: 'timed out' });
    await expect(client.command(SWITCH, 1, 'Power', [0], 100)).rejects.toMatchObject({ code: 'no_answer' });
    expect(Date.now() - before).toBeLessThan(5000); // and not the usual 15 seconds
    client.abort();
  });
});

describe('CommandLine', () => {
  it('sends the newest of those that wait', async () => {
    const b = await bridge();
    const client = new BridgeClient(b.host);
    ending.push(() => client.close());
    const line = new CommandLine(() => client);
    const ref = { dev: LAMP, ep: 1 };
    await Promise.all([10, 20, 30, 40, 50].map((v) => line.send(ref, 'Dimmer', [v])));
    expect(b.commands.map((c) => c.v[0])).toEqual([10, 50]);
  });

  it('tries again while the bridge is busy, and gives up what it refuses', async () => {
    const b = await bridge();
    const client = new BridgeClient(b.host);
    ending.push(() => client.close());
    const line = new CommandLine(() => client);
    b.refuse = { status: 409, error: 'busy' };
    setTimeout(() => (b.refuse = undefined), 500);
    await line.send({ dev: LAMP, ep: 1 }, 'Power', [1]);
    expect(b.commands).toHaveLength(1);
    b.refuse = { status: 409, error: 'offline' };
    await expect(line.send({ dev: LAMP, ep: 1 }, 'Power', [1])).rejects.toMatchObject({ reason: 'offline' });
    await expect(new CommandLine(() => undefined).send({ dev: LAMP, ep: 1 }, 'Power', [1])).rejects.toMatchObject({
      code: 'no_answer',
    });
  });
});

describe('BridgeHome', () => {
  it('keeps what a device is while the bridge does not know yet', () => {
    const home = new BridgeHome('A1B2');
    expect(home.take([climate(), lamp()], true, 'online').shape).toBe(true);
    const bare = climate();
    bare.eps[0].values = {};
    delete bare.battery;
    expect(home.take([bare, lamp()], true, 'online').shape).toBe(false);
    expect(home.devices()[0].eps[0].values).toMatchObject({ Temperature: 23.4 });
    expect(home.devices()[0].battery).toBe(12);
    home.online = true;
    expect(home.value({ dev: climate().ieee, ep: 1 }, 'Temperature')).toBeUndefined();
    expect(home.take([{ ...lamp(), ready: false, eps: [] }], false, 'online').shape).toBe(false);
    expect(home.devices()).toHaveLength(2);
  });

  it('gives a removed device a week', () => {
    const home = new BridgeHome('A1B2');
    const t = Date.now();
    home.take([lamp(), wallSwitch()], true, 'online', t);
    home.take([], true, 'online', t); // says nothing
    home.take([wallSwitch()], true, 'starting', t); // neither does this
    expect(home.gone.size).toBe(0);
    home.take([wallSwitch()], true, 'online', t);
    expect(home.devices(t + GONE_MS - 1)).toHaveLength(2);
    expect(home.devices(t + GONE_MS)).toHaveLength(1);
    home.take([lamp()], false, 'online', t);
    expect(home.gone.size).toBe(0);
  });

  it('knows who can not be reached', () => {
    const home = new BridgeHome('A1B2');
    const t = Date.now();
    home.take([lamp(), { ...remote(), seen: t / 1000 - 27 * 3600 }], true, 'online', t);
    expect(home.reachable(LAMP, t)).toBe(false);
    home.online = true;
    expect(home.reachable(LAMP, t)).toBe(true);
    expect(home.reachable(REMOTE, t)).toBe(false);
    expect(home.reachable(SWITCH, t)).toBe(false);
    home.take([lamp({ failed: true })], false, 'online', t);
    expect(home.reachable(LAMP, t)).toBe(false);
    home.take([lamp({ failed: true, power: 'off', held: { Dimmer: 200 } })], false, 'online', t);
    expect(home.reachable(LAMP, t)).toBe(true);
    expect(home.value({ dev: LAMP, ep: 1 }, 'Power')).toBe(0);
    expect(home.value({ dev: LAMP, ep: 1 }, 'Dimmer')).toBe(200);
    home.take([], false, 'disabled', t);
    expect(home.reachable(LAMP, t + 1000)).toBe(true);
    expect(home.reachable(LAMP, t + 121_000)).toBe(false);
  });
});

describe('finding', () => {
  it('asks those that are called like a bridge, and believes only their answer', async () => {
    const [a, b] = [await bridge(), await bridge({ id: 'C3D4', password: 'x', setup: true })];
    const port = (one: FakeBridge) => Number(one.host.split(':')[1]);
    const found = await findBridges({
      ms: 300,
      listen: (heard) => {
        heard('NamiBridge32 C3D4', ['fe80::1', '127.0.0.1'], port(b));
        heard('NamiBridge32 A1B2', ['127.0.0.1'], port(a));
        heard('NamiBridge32 A1B2', ['127.0.0.1'], port(a));
        heard('Printer', ['127.0.0.1'], port(a));
        heard('NamiBridge32 9999', ['127.0.0.1'], 1);
        return () => undefined;
      },
    });
    expect(found.map((f) => f.info.bridge_id)).toEqual(['A1B2', 'C3D4']);
  });

  it('shows the settings page what the plugin remembers of a device', async () => {
    const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'namibridge32-test-'));
    ending.push(() => fs.rmSync(storage, { recursive: true, force: true }));
    const home = new BridgeHome('A1B2');
    home.take([climate(), lamp()], true, 'online');
    writeSnapshot(storage, home.snapshot());
    const silent: WireDevice = { ...climate(), name: 'Bath', eps: [], ready: false };
    const { host } = await bridge({}, [silent, remote()]);

    // The lamp isn't on the bridge any more
    const known = await read(storage, { host, id: 'A1B2' });
    expect(known).toMatchObject({ ok: true, all: true, devices: [{ name: 'Bath', eps: [] }, { name: remote().name }] });
    expect(known).toMatchObject({ before: [{ name: climate().name, eps: climate().eps }] });
    expect((known as { before: unknown[] }).before).toHaveLength(1);
    expect(await read(undefined, { host })).toMatchObject({ ok: true, devices: [{ name: 'Bath' }, {}], before: [] });
  });

  it('tells the settings page what changes, with one login', async () => {
    const one = await bridge({ password: 'x' }, [wallSwitch(), climate()]);
    const at = { host: one.host, password: 'x' };
    const all = (await read(undefined, at)) as News;
    expect(await news({ ...at, since: all.rev })).toEqual({ ok: true, rev: all.rev, all: false, state: 'online', devices: [] });
    one.set(SWITCH, 2, { Power: 1 });
    const next = (await news({ ...at, since: all.rev })) as News;
    expect(next).toMatchObject({ all: false, devices: [{ ieee: SWITCH, eps: [{}, { values: { Power: 1 } }, {}] }] });
    one.remove(CLIMATE);
    expect(await news({ ...at, since: next.rev })).toMatchObject({ all: true, devices: [{ ieee: SWITCH }] });
    expect(one.logins).toBe(1);
    expect(one.logouts).toBe(0);

    // Its session was needed for somebody else: once more, without a word to the page
    one.logOutAll();
    expect(await news({ ...at, since: next.rev })).toMatchObject({ ok: true });
    expect(one.logins).toBe(2);
    // A bridge that was away is asked for everything
    await one.stop();
    expect(await news({ ...at, since: next.rev })).toEqual({ ok: false, error: 'no_answer' });
    one.restart();
    await one.start();
    expect(await news({ ...at, since: 5 })).toMatchObject({ ok: true, all: true, devices: [{ ieee: SWITCH }] });
    expect(one.polls.at(-1)!.since).toBe(0);
    await closeAll();
    expect(one.logouts).toBe(1);

    expect(await news({ host: one.host, since: 1 })).toEqual({ ok: false, error: 'password_needed' });
    expect(await news({ host: '127.0.0.1:1', since: 1 })).toEqual({ ok: false, error: 'no_answer' });
    expect(await news(undefined)).toEqual({ ok: false, error: 'no_answer' });
  });

  it('tells the settings page what is wrong', async () => {
    const [open, locked, fresh] = [await bridge(), await bridge({ password: 'x' }), await bridge({ setup: true })];
    expect(await read(undefined, { host: open.host })).toMatchObject({ ok: true, bridge: { id: 'A1B2', name: 'nami-a1b2', locked: false } });
    expect(await read(undefined, { host: open.host, id: 'C3D4' })).toMatchObject({ ok: false, error: 'other_bridge', bridge: { id: 'A1B2' } });
    expect(await read(undefined, { host: locked.host })).toMatchObject({ ok: false, error: 'password_needed', bridge: { name: 'nami-a1b2' } });
    expect(await read(undefined, { host: locked.host, password: 'y' })).toMatchObject({ ok: false, error: 'password_wrong' });
    expect(await read(undefined, { host: locked.host, password: 'x' })).toMatchObject({ ok: true });
    await closeAll();
    expect(locked.logouts).toBe(1);
    expect(await read(undefined, { host: fresh.host })).toMatchObject({ ok: false, error: 'setup' });
    expect(await read(undefined, { host: '127.0.0.1:1' })).toEqual({ ok: false, error: 'no_answer' });
    expect(await read(undefined, undefined)).toEqual({ ok: false, error: 'no_answer' });
  });
});
