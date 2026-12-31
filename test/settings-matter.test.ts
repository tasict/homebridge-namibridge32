import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, expect, it } from 'vitest';

import { matter } from '../src/settings-server.js';

let storage: string;
const put = (file: string, what: unknown) => {
  const at = path.join(storage, file);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, typeof what === 'string' ? what : JSON.stringify(what));
};
const ask = () => matter(storage, path.join(storage, 'config.json'));

beforeEach(() => {
  storage = fs.mkdtempSync(path.join(os.tmpdir(), 'namibridge32-test-'));
});
afterEach(() => fs.rmSync(storage, { recursive: true, force: true }));

it('knows the main bridge from one of its own', async () => {
  put('config.json', { bridge: { username: '0E:00:00:00:00:01' }, platforms: [{ platform: 'NamiBridge32' }] });
  expect(await ask()).toEqual({ own: false, on: false, over: [] });
  put('config.json', { bridge: { username: '0E:00:00:00:00:01', matter: { enabled: false } }, platforms: [] });
  expect(await ask()).toEqual({ own: false, on: false, over: [] });
  put('config.json', { bridge: {}, platforms: [{ platform: 'NamiBridge32', _bridge: { username: '0E:00:00:00:00:02', matter: {} } }] });
  expect(await ask()).toEqual({ own: true, on: true, over: [] });
});

it('tells what is over Matter, and how to pair', async () => {
  put('config.json', { bridge: { username: '0e:00:00:00:00:01', matter: true }, platforms: [{ platform: 'NamiBridge32' }] });
  put('matter/0E0000000001/accessories.json', [
    { plugin: 'homebridge-namibridge32', platform: 'NamiBridge32', displayName: 'Hall', uuid: 'x', context: { thing: { id: '00000000000000A1/1' }, bridge: 'A1B2' } },
    { plugin: 'homebridge-namibridge32' },
    { plugin: 'homebridge-other', context: { thing: { id: 'no' } } },
  ]);
  put('matter/0E0000000001/commissioning.json', { qrCode: 'MT:Y.K9042C00KA0648G00', manualPairingCode: '3497-011-2332', fabricCount: 2 });
  const { over, pairing } = await ask();
  expect(over).toEqual([{ platform: 'NamiBridge32', displayName: 'Hall', context: { thing: { id: '00000000000000A1/1' }, bridge: 'A1B2' } }]);
  expect(pairing).toMatchObject({ code: '3497-011-2332', homes: 2 });
  expect(pairing?.qr).toMatch(/^<svg [^>]*viewBox/);
});

it('takes files that say nothing for nothing', async () => {
  put('config.json', '{');
  expect(await ask()).toEqual({ own: false, on: false, over: [] });
  put('config.json', { bridge: { username: '0E:00:00:00:00:01', matter: {} } });
  put('matter/0E0000000001/accessories.json', { no: 'list' });
  put('matter/0E0000000001/commissioning.json', '');
  expect(await ask()).toEqual({ own: false, on: true, over: [] });
});
