import { afterEach, describe, expect, it, vi } from 'vitest';

import { keepView, lastView } from '../src/prefs';

afterEach(() => vi.unstubAllGlobals());

const storage = (kept = new Map<string, string>()) => ({
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
});

describe('the view somebody chose', () => {
  it('is cards where nothing was chosen, and where nothing can be kept', () => {
    expect(lastView()).toBe('cards');
    expect(() => keepView('list')).not.toThrow();
    expect(lastView()).toBe('cards');
    vi.stubGlobal('window', { localStorage: storage() });
    expect(lastView()).toBe('cards');
  });

  it('is cards where the browser refuses', () => {
    const refuse = () => {
      throw new Error('denied');
    };
    vi.stubGlobal('window', { localStorage: { getItem: refuse, setItem: refuse } });
    expect(() => keepView('list')).not.toThrow();
    expect(lastView()).toBe('cards');
  });

  it('is there at the next visit', () => {
    vi.stubGlobal('window', { localStorage: storage() });
    keepView('list');
    expect(lastView()).toBe('list');
    keepView('cards');
    expect(lastView()).toBe('cards');
  });

  it('is cards for anything else that may be stored there', () => {
    vi.stubGlobal('window', { localStorage: storage(new Map([['namibridge32.view', 'table']])) });
    expect(lastView()).toBe('cards');
  });
});
