// A bridge for the tests: the part of the HTTP API the plugin uses, with the
// limits of a real one. It counts what a real one would suffer from.
import http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';

import type { WireDevice, WireList, WirePress } from '../src/model/wire.js';

export interface FakeOptions {
  id?: string;
  password?: string;
  waits?: boolean;
  setup?: boolean;
}

export interface Command {
  dev: string;
  ep: number;
  cmd: string;
  v: number[];
}

export class FakeBridge {
  id: string;
  password: string;
  waits: boolean;
  version = '0.12.0';
  state = 'online';
  devices = new Map<string, WireDevice>();
  commands: Command[] = [];
  logins = 0;
  logouts = 0;
  polls: Array<{ since: number; wait: number; at: number }> = [];
  /** Answers with this instead of taking a command. */
  refuse: { status: number; error: string } | undefined;
  /** Carries out what it is told. */
  obeys = true;
  /** Says at once that it can't wait. */
  noSlots = false;
  /** Takes requests and never answers, as while it looks for an update. */
  silent = false;
  connections = new Set<Socket>();
  mostAtOnce = 0;

  private readonly server: http.Server;
  private readonly sessions = new Set<string>();
  private readonly changed = new Map<string, number>();
  private rev = 1000;
  private oldest = 1000;
  private presses: Array<WirePress & { rev: number }> = [];
  private waiting = new Set<() => void>();
  private busy = 0;
  private port = 0;

  constructor(
    readonly options: FakeOptions = {},
    devices: WireDevice[] = [],
  ) {
    this.id = options.id ?? 'A1B2';
    this.password = options.password ?? '';
    this.waits = options.waits ?? false;
    devices.forEach((d) => this.put(d));
    this.server = http.createServer((request, response) => void this.serve(request, response));
    this.server.on('connection', (socket) => {
      this.connections.add(socket);
      socket.on('close', () => this.connections.delete(socket));
    });
  }

  get host(): string {
    return `127.0.0.1:${this.port}`;
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(this.port, '127.0.0.1', resolve));
    this.port = (this.server.address() as AddressInfo).port;
    return this;
  }

  async stop(): Promise<void> {
    this.waiting.forEach((wake) => wake());
    this.connections.forEach((socket) => socket.destroy());
    await new Promise((resolve) => this.server.close(resolve));
  }

  /** As after a power cut: sessions gone, another rev, the same devices. */
  restart(): void {
    this.sessions.clear();
    this.rev = 5;
    this.oldest = 5;
    this.presses = [];
    this.changed.clear();
    this.devices.forEach((_, ieee) => this.touch(ieee));
  }

  put(device: WireDevice): void {
    this.devices.set(device.ieee, device);
    this.touch(device.ieee);
  }

  set(ieee: string, ep: number, values: Record<string, number>): void {
    const one = this.devices.get(ieee)?.eps.find((e) => e.id === ep);
    if (one) {
      one.values = { ...one.values, ...values };
      this.touch(ieee);
    }
  }

  change(ieee: string, what: Partial<WireDevice>): void {
    Object.assign(this.devices.get(ieee)!, what);
    this.touch(ieee);
  }

  remove(ieee: string): void {
    this.devices.delete(ieee);
    this.changed.delete(ieee);
    this.oldest = ++this.rev;
    this.wake();
  }

  press(dev: string, ep: number, press: string): void {
    this.presses.push({ dev, ep, press, rev: ++this.rev });
    this.presses = this.presses.slice(-12);
    this.wake();
  }

  logOutAll(): void {
    this.sessions.clear();
  }

  private touch(ieee: string): void {
    this.changed.set(ieee, ++this.rev);
    this.wake();
  }

  private wake(): void {
    const all = [...this.waiting];
    this.waiting.clear();
    all.forEach((wake) => wake());
  }

  private list(since: number): WireList {
    const all = since < this.oldest || since > this.rev;
    return {
      rev: this.rev,
      all,
      state: this.state,
      presses: since === 0 ? [] : this.presses.filter((p) => p.rev > since).map(({ dev, ep, press }) => ({ dev, ep, press })),
      devices: structuredClone([...this.devices.values()].filter((d) => all || this.changed.get(d.ieee)! > since)),
    };
  }

  private async serve(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    if (this.silent) {
      return;
    }
    const url = new URL(request.url!, 'http://bridge');
    const say = (status: number, body: object, headers: Record<string, string> = {}) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'X-Nami-Version': this.version, ...headers });
      response.end(JSON.stringify(body));
    };
    const parts: Buffer[] = [];
    for await (const part of request) {
      parts.push(part as Buffer);
    }
    const body = parts.length ? JSON.parse(Buffer.concat(parts).toString()) : {};
    const cookie = /nami=(\w+)/.exec(request.headers.cookie ?? '')?.[1] ?? '';
    const inside = !this.password || this.sessions.has(cookie);

    if (url.pathname === '/api/info') {
      say(200, {
        product: 'NamiBridge32',
        version: this.version,
        bridge_id: this.id,
        hostname: `nami-${this.id.toLowerCase()}.local`,
        mode: this.options.setup ? 'setup' : 'normal',
        admin: this.password ? 'set' : 'declined',
        session: inside,
        features: this.waits ? ['devices_wait'] : [],
      });
      return;
    }
    if (request.method === 'POST' && request.headers['x-nami'] !== '1') {
      say(403, { error: 'header' });
      return;
    }
    if (url.pathname === '/api/login') {
      this.logins++;
      if (body.password !== this.password) {
        say(403, { error: 'wrong_password' });
        return;
      }
      const session = Math.random().toString(16).slice(2);
      this.sessions.add(session);
      say(200, { ok: true }, { 'Set-Cookie': `nami=${session}; Path=/; HttpOnly` });
      return;
    }
    if (!inside) {
      say(401, { error: 'login' });
      return;
    }
    if (url.pathname === '/api/logout') {
      this.logouts++;
      this.sessions.delete(cookie);
      say(200, { ok: true });
      return;
    }
    if (url.pathname === '/api/devices') {
      const since = Number(url.searchParams.get('since') ?? 0);
      const wait = this.waits ? Number(url.searchParams.get('wait') ?? 0) : 0;
      this.polls.push({ since, wait, at: Date.now() });
      this.mostAtOnce = Math.max(this.mostAtOnce, ++this.busy);
      if (wait && this.noSlots) {
        this.busy--;
        say(200, { ...this.list(since), waited: false });
        return;
      }
      if (wait && since === this.rev) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, wait * 1000);
          this.waiting.add(() => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
      this.busy--;
      say(200, this.list(since));
      return;
    }
    const command = /^\/api\/devices\/([0-9A-F]{16})\/command$/.exec(url.pathname);
    if (command) {
      if (this.refuse) {
        say(this.refuse.status, { error: this.refuse.error });
        return;
      }
      const one: Command = { dev: command[1], ...body };
      this.commands.push(one);
      say(200, { ok: true });
      if (this.obeys) {
        this.obey(one);
      }
      return;
    }
    say(404, { error: 'not_found' });
  }

  private obey({ dev, ep, cmd, v }: Command): void {
    const values: Record<string, Record<string, number>> = {
      Power: { Power: v[0] },
      Dimmer: { Dimmer: v[0], Power: v[0] ? 1 : 0 },
      CT: { CT: v[0], ColorMode: 2 },
      HueSat: { Hue: v[0], Sat: v[1], ColorMode: 0 },
      ShutterOpen: { CurrentPositionLiftPercentage: 0 },
      ShutterClose: { CurrentPositionLiftPercentage: 100 },
      ShutterLift: { CurrentPositionLiftPercentage: v[0] },
    };
    this.set(dev, ep, values[cmd] ?? {});
  }
}

// ---- Devices, made up ----------------------------------------------------------

const now = () => Math.floor(Date.now() / 1000);

function device(ieee: string, name: string, eps: WireDevice['eps'], more: Partial<WireDevice> = {}): WireDevice {
  return { ieee, name, model: `TEST-${ieee.slice(-2)}`, manuf: 'Nobody', sleepy: false, ready: true, failed: false, seen: now(), eps, ...more };
}

export const SWITCH = '00000000000000A1';
export const PLUG = '00000000000000A2';
export const LAMP = '00000000000000A3';
export const COLOUR_LAMP = '00000000000000A4';
export const CURTAIN = '00000000000000A5';
export const REMOTE = '00000000000000A6';
export const CLIMATE = '00000000000000A7';
export const DOOR = '00000000000000A8';
export const LEAK = '00000000000000A9';
export const RADAR = '00000000000000AA';
export const MOTION = '00000000000000AB';

export const wallSwitch = () =>
  device(SWITCH, 'Hall switch', [
    { id: 1, device: 256, in: [0, 4, 5, 6], out: [], name: 'Hall', values: { Power: 1 } },
    { id: 2, device: 256, in: [0, 4, 5, 6], out: [], values: { Power: 0 } },
    { id: 242, device: 97, in: [], out: [33] },
  ]);
export const plug = () =>
  device(PLUG, 'Desk plug', [{ id: 1, device: 256, in: [0, 6, 1794, 2820], values: { Power: 1, ActivePower: 48 } }]);
export const lamp = (more: Partial<WireDevice> = {}) =>
  device(
    LAMP,
    'Bedroom lamp',
    [{ id: 1, device: 268, in: [0, 6, 8, 768], values: { Power: 1, Dimmer: 127, CT: 300, ColorMode: 2 } }],
    more,
  );
export const colourLamp = () =>
  device(COLOUR_LAMP, 'Shelf lamp', [
    { id: 11, device: 269, in: [0, 6, 8, 768], values: { Power: 1, Dimmer: 254, CT: 370, Hue: 127, Sat: 254, ColorMode: 0 } },
  ]);
export const curtain = () =>
  device(CURTAIN, 'Curtain', [{ id: 1, device: 514, in: [0, 258], values: { CurrentPositionLiftPercentage: 100 } }]);
export const remote = () =>
  device(
    REMOTE,
    'Bed remote',
    [
      { id: 1, device: 0, in: [0, 1, 6], out: [6], name: 'Left' },
      { id: 2, device: 0, in: [0, 1, 6], out: [6] },
    ],
    { sleepy: true, battery: 80 },
  );
export const climate = () =>
  device(CLIMATE, 'Bathroom', [{ id: 1, device: 770, in: [0, 1, 1026, 1029], values: { Temperature: 23.4, Humidity: 61 } }], {
    sleepy: true,
    battery: 12,
  });
export const door = () =>
  device(DOOR, 'Front door', [{ id: 1, device: 1026, in: [0, 1, 1280], values: { Contact: 0 } }], { sleepy: true, battery: 90 });
export const leak = () => device(LEAK, 'Sink', [{ id: 1, device: 1026, in: [0, 1280], values: { Water: 0 } }], { sleepy: true });
export const radar = (more: Partial<WireDevice> = {}) =>
  device(RADAR, 'Study', [{ id: 1, device: 263, in: [0, 1030], values: { Occupancy: 1, Illuminance: 0 } }], more);
export const motion = () =>
  device(MOTION, 'Stairs', [{ id: 1, device: 263, in: [0, 1, 1030], values: { Occupancy: 0 } }], { sleepy: true, battery: 55 });

export const everything = () => [
  wallSwitch(),
  plug(),
  lamp(),
  colourLamp(),
  curtain(),
  remote(),
  climate(),
  door(),
  leak(),
  radar(),
  motion(),
];
