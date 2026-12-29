// Finds the bridges on the home's network.
//
// They announce their web page as "NamiBridge32 XXXX", among printers and
// everything else that has one. The name only says whom to ask: whether it is
// a bridge, and which, it says itself.
import { Bonjour, type Service } from 'bonjour-service';

import type { WireInfo } from '../model/wire.js';
import { BridgeClient } from './client.js';

export interface Found {
  host: string;
  info: WireInfo;
}

export interface FindOptions {
  ms?: number;
  /** Stops as soon as this one is there. */
  id?: string;
  onFound?: (found: Found) => void;
  /** For tests: hears what is announced; returns how to stop. */
  listen?: Listen;
}

export type Listen = (heard: (name: string, addresses: string[], port: number) => void) => () => void;

const NAME = /^NamiBridge32\b/i;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

const listenMdns: Listen = (heard) => {
  // Without the callback a network that can't do multicast ends the process
  const bonjour = new Bonjour({}, () => undefined);
  const browser = bonjour.find({ type: 'http' }, (service: Service) => {
    heard(service.name, [...(service.addresses ?? []), service.referer?.address ?? ''], service.port);
  });
  // Asked again, since one question is easily lost on Wi-Fi
  const again = setInterval(() => browser.update(), 1000);
  return () => {
    clearInterval(again);
    browser.stop();
    bonjour.destroy();
  };
};

export async function identify(host: string): Promise<Found> {
  const client = new BridgeClient(host, '', 5000);
  try {
    return { host, info: await client.info() };
  } finally {
    client.abort();
  }
}

export function findBridges({ ms = 4000, id, onFound, listen = listenMdns }: FindOptions = {}): Promise<Found[]> {
  return new Promise((resolve) => {
    const found = new Map<string, Found>();
    const asked = new Set<string>();
    const asking = new Set<Promise<void>>();
    let done = false;

    const finish = () => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        stop();
        resolve([...found.values()].sort((a, b) => a.info.bridge_id.localeCompare(b.info.bridge_id)));
      }
    };

    const ask = async (host: string) => {
      const one = await identify(host).catch(() => undefined);
      if (!one || done || found.has(one.info.bridge_id)) {
        return;
      }
      found.set(one.info.bridge_id, one);
      onFound?.(one);
      if (id && one.info.bridge_id.toUpperCase() === id.toUpperCase()) {
        finish();
      }
    };

    const timer = setTimeout(() => {
      // those that are being asked get a moment more
      void Promise.race([Promise.all(asking), new Promise((r) => setTimeout(r, 1500))]).then(finish);
    }, ms);

    const stop = listen((name, addresses, port) => {
      const address = addresses.find((a) => IPV4.test(a));
      if (done || !NAME.test(name) || !address) {
        return;
      }
      const host = port === 80 ? address : `${address}:${port}`;
      if (!asked.has(host)) {
        asked.add(host);
        const one = ask(host).finally(() => asking.delete(one));
        asking.add(one);
      }
    });
  });
}
