// One bridge over HTTP: requests, signing in, errors.
//
// A bridge answers one request at a time and has seven sockets for everybody,
// so a client keeps one connection for asking and one for commands, both kept
// open, and never sends a second request on one before the first is answered.
import http from 'node:http';

import type { WireInfo, WireList } from '../model/wire.js';

export type ClientErrorCode =
  | 'no_answer'
  | 'not_a_bridge'
  | 'password_needed'
  | 'password_wrong'
  | 'too_many_attempts'
  /** the bridge said no; `reason` has its word for it */
  | 'refused';

/** The other side closed the connection. */
export const CUT_OFF: ReadonlySet<string> = new Set(['ECONNRESET', 'EPIPE']);

export class ClientError extends Error {
  constructor(
    readonly code: ClientErrorCode,
    readonly reason = '',
    readonly status = 0,
    readonly retryS = 0,
  ) {
    super(reason ? `${code} (${reason})` : code);
  }
}

interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: unknown;
}

/** While it looks for updates or takes a file, a bridge says nothing for long. */
const ANSWER_MS = 20_000;
/** What a bridge may take longer than the time it was asked to wait. */
const WAIT_SPARE_MS = 15_000;
/** A bridge that restarts doesn't close its connections; this finds out in some 15 seconds. */
const ALIVE_MS = 5000;
const MAX_BODY = 4 * 1024 * 1024;

export class BridgeClient {
  private readonly hostname: string;
  private readonly port: number;
  private readonly asking = new http.Agent({ keepAlive: true, maxSockets: 1 });
  private readonly telling = new http.Agent({ keepAlive: true, maxSockets: 1 });
  private cookie = '';
  private login: Promise<void> | undefined;
  /** Until when no password is sent: five wrong ones lock everybody out who shares our address. */
  private quietUntil = 0;
  private quietError: ClientError | undefined;
  /** The firmware's version, from the header of its last answer. */
  version = '';

  constructor(
    host: string,
    private readonly password = '',
    /** How long an answer may take; a person who waits for it wants to know sooner. */
    private readonly answerMs = ANSWER_MS,
  ) {
    const [, name, port] = /^(.*?)(?::(\d+))?$/.exec(host.trim()) ?? [];
    this.hostname = name || host;
    this.port = port ? Number(port) : 80;
  }

  async info(): Promise<WireInfo> {
    const { status, body } = await this.send(this.asking, 'GET', '/api/info');
    const info = body as WireInfo | undefined;
    if (status !== 200 || info?.product !== 'NamiBridge32' || typeof info.bridge_id !== 'string') {
      throw new ClientError('not_a_bridge');
    }
    return info;
  }

  /** What changed since `rev`; everything for 0. `waitS`: how long to wait for a change. */
  async devices(rev: number, waitS = 0): Promise<WireList> {
    const query = `since=${rev}${waitS ? `&wait=${waitS}` : ''}`;
    const list = (await this.ask('GET', `/api/devices?${query}`, undefined, {
      agent: this.asking,
      timeoutMs: waitS ? waitS * 1000 + WAIT_SPARE_MS : this.answerMs,
    })) as WireList;
    if (typeof list?.rev !== 'number' || !Array.isArray(list.devices)) {
      throw new ClientError('not_a_bridge');
    }
    return list;
  }

  /** Resolves once the bridge took the command. Whether the device obeys, the list of devices tells. */
  async command(dev: string, ep: number, cmd: string, v: number[], timeoutMs: number): Promise<void> {
    await this.ask('POST', `/api/devices/${dev}/command`, { ep, cmd, v }, { agent: this.telling, timeoutMs });
  }

  /** Gives the session back: a bridge has only four. */
  async close(): Promise<void> {
    this.asking.destroy(); // a request that waits for news ends here
    if (this.cookie) {
      await this.send(this.telling, 'POST', '/api/logout', {}, 2000).catch(() => undefined);
      this.cookie = '';
    }
    this.telling.destroy();
  }

  /** Drops what is under way, without a word to the bridge. */
  abort(): void {
    this.asking.destroy();
    this.telling.destroy();
  }

  private async ask(
    method: string,
    path: string,
    body: object | undefined,
    how: { agent: http.Agent; timeoutMs: number },
  ): Promise<unknown> {
    const used = this.cookie;
    let answer = await this.send(how.agent, method, path, body, how.timeoutMs);
    if (answer.status === 401) {
      if (!this.password) {
        throw new ClientError('password_needed', '', 401);
      }
      if (this.cookie === used) {
        await this.signIn(); // else somebody else just did
      }
      answer = await this.send(how.agent, method, path, body, how.timeoutMs);
    }
    if (answer.status >= 200 && answer.status < 300) {
      return answer.body;
    }
    if (answer.status === 401) {
      throw new ClientError('password_needed', '', 401);
    }
    const reason = (answer.body as { error?: unknown } | undefined)?.error;
    throw new ClientError('refused', typeof reason === 'string' ? reason : `HTTP ${answer.status}`, answer.status);
  }

  private signIn(): Promise<void> {
    this.login ??= this.postLogin().finally(() => {
      this.login = undefined;
    });
    return this.login;
  }

  private async postLogin(): Promise<void> {
    if (this.quietError && Date.now() < this.quietUntil) {
      throw this.quietError;
    }
    const { status, headers, body } = await this.send(this.telling, 'POST', '/api/login', { password: this.password });
    if (status === 200) {
      this.cookie = (headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).join('; ');
      this.quietError = undefined;
      return;
    }
    const answer = body as { error?: string; retry_s?: number } | undefined;
    const retryS = answer?.retry_s ?? 0;
    const error =
      status === 429
        ? new ClientError('too_many_attempts', '', status, retryS)
        : new ClientError('password_wrong', '', status);
    this.quietError = error;
    this.quietUntil = Date.now() + Math.max(retryS * 1000, status === 429 ? 60_000 : 15 * 60_000);
    throw error;
  }

  private send(
    agent: http.Agent,
    method: string,
    path: string,
    body?: object,
    timeoutMs = this.answerMs,
    again = true,
  ): Promise<Answer> {
    return new Promise((resolve, reject) => {
      const fail = (why: string) => reject(new ClientError('no_answer', why));
      const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
      const request = http.request(
        {
          agent,
          host: this.hostname,
          port: this.port,
          // The bridges have IPv4 only. Asked for both, a Mac waits 5 seconds
          // for the other address of a `.local` name, at every new connection.
          family: 4,
          method,
          path,
          headers: {
            Accept: 'application/json',
            'X-Nami': '1',
            ...(this.cookie ? { Cookie: this.cookie } : {}),
            ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}),
          },
        },
        (response) => {
          const parts: Buffer[] = [];
          let size = 0;
          response.on('data', (part: Buffer) => {
            size += part.length;
            if (size > MAX_BODY) {
              request.destroy(new Error('too much'));
            }
            parts.push(part);
          });
          response.on('error', (error) => fail(error.message));
          response.on('aborted', () => fail('cut off'));
          response.on('end', () => {
            clearTimeout(timer);
            const version = response.headers['x-nami-version'];
            if (typeof version === 'string') {
              this.version = version;
            }
            let parsed: unknown;
            try {
              parsed = JSON.parse(Buffer.concat(parts).toString('utf8'));
            } catch {
              parsed = undefined; // some other web server, or a page
            }
            resolve({ status: response.statusCode ?? 0, headers: response.headers, body: parsed });
          });
        },
      );
      request.on('socket', (socket) => socket.setKeepAlive(true, ALIVE_MS));
      const timer = setTimeout(() => request.destroy(new Error('timed out')), timeoutMs);
      request.on('error', (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        // The bridge closes connections that rest when others need them. It
        // hadn't read this request then, and nothing we send does harm twice.
        // One that restarted counts from another random `rev`, and answers an
        // old one with everything.
        if (again && request.reusedSocket && CUT_OFF.has(error.code ?? '')) {
          this.send(agent, method, path, body, timeoutMs, false).then(resolve, reject);
          return;
        }
        fail(error.code ?? error.message);
      });
      request.end(payload);
    });
  }
}
