// Whether somebody chose another white or a colour at the lamp itself, by a
// remote or another app. Adaptive lighting has to let go then.
//
// What a lamp says isn't compared with what it was told: some can't do every
// white, and one that just got power starts with its own. Only a change at a
// quiet moment is a person's.

/** After it was told something, or lit, a lamp may say other things for a while. */
const TOLD_MS = 10_000;
const LIT_MS = 60_000;
/** Lamps round. */
const SLACK_MIRED = 12;

export class WhiteWatch {
  private quietFrom = 0;
  private ct: number | undefined;
  private colour: boolean | undefined;
  private on: boolean | undefined;

  told(now = Date.now()): void {
    this.quietFrom = Math.max(this.quietFrom, now + TOLD_MS);
  }

  /** Takes in what the lamp says. `lit`: it was dark before. `chosen`: by a person. */
  take(
    { on, ct, mode }: { on: boolean | undefined; ct: number | undefined; mode: number | undefined },
    now = Date.now(),
  ): { lit: boolean; chosen: boolean } {
    const lit = on === true && this.on === false;
    if (on === true && this.on !== true) {
      this.quietFrom = Math.max(this.quietFrom, now + LIT_MS);
    }
    this.on = on;

    const colour = mode === undefined ? undefined : mode === 0 || mode === 1;
    const other =
      (ct !== undefined && this.ct !== undefined && Math.abs(ct - this.ct) > SLACK_MIRED) ||
      (colour === true && this.colour === false);
    this.ct = ct ?? this.ct;
    this.colour = colour ?? this.colour;
    return { lit, chosen: other && on === true && now >= this.quietFrom };
  }
}
