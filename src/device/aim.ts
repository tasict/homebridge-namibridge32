// Where a curtain is going. It says where it is only once it has arrived.
import { openOf } from '../model/values.js';
import type { Ref } from '../model/things.js';
import type { Step } from './plan.js';
import type { Orders } from './orders.js';

const CURTAIN_MS = 90_000;

export class Aim {
  private aim: { value: number; until: number } | undefined;

  constructor(
    private readonly cover: Ref,
    private readonly orders: Orders,
    private readonly refresh: () => void,
  ) {}

  /** In percent, 100 is open. */
  position(): number | undefined {
    const closed = this.orders.value(this.cover, 'CurrentPositionLiftPercentage');
    return closed === undefined ? undefined : openOf(closed);
  }

  target(): number | undefined {
    const position = this.position();
    if (this.aim && (Date.now() > this.aim.until || this.aim.value === position)) {
      this.aim = undefined;
    }
    return this.aim?.value ?? position;
  }

  async go(open: number): Promise<void> {
    const ref = this.cover;
    const step: Step =
      open >= 100
        ? { ref, cmd: 'ShutterOpen', v: [], expect: {} }
        : open <= 0
          ? { ref, cmd: 'ShutterClose', v: [], expect: {} }
          : { ref, cmd: 'ShutterLift', v: [100 - open], expect: {} };
    await this.orders.carryOut([step]);
    this.aim = { value: open, until: Date.now() + CURTAIN_MS };
    this.orders.later(CURTAIN_MS + 50, this.refresh);
    this.refresh();
  }

  async stop(): Promise<void> {
    await this.orders.carryOut([{ ref: this.cover, cmd: 'ShutterStop', v: [], expect: {} }]);
    this.aim = undefined;
    this.refresh();
  }
}
