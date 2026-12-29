// An address as somebody types or pastes it, made into what a bridge is
// reached at: `192.0.2.7`, `nami-hall.local`, with a port if there was one.

/** The address, or undefined when it can't be one. */
export function hostOf(text: string): string | undefined {
  let host = text.trim().toLowerCase();
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  host = host.replace(/[/?#].*$/, '');
  host = host.replace(/^[^@]*@/, '');
  host = host.replace(/\.$/, '');
  if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/.test(host) || host.includes('..')) {
    return undefined;
  }
  const [name, port] = host.split(':');
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) {
    return undefined;
  }
  // four numbers have to be an IPv4 address
  if (/^[\d.]+$/.test(name)) {
    const parts = name.split('.');
    if (parts.length !== 4 || parts.some((part) => part === '' || Number(part) > 255)) {
      return undefined;
    }
  }
  return host;
}
