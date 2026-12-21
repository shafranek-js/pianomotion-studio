import { describe, expect, it } from "vitest";
import { attemptKey, credit } from "./progress";

describe("lesson progress", () => {
  it("preserves successful passes after a mistake and caps completion", () => {
    const first = credit(undefined, 3, true);
    const second = credit(first, 3, true);
    const missed = credit(second, 3, false);
    const done = credit(missed, 3, true);
    expect([first,second,missed,done].map(x => x.count)).toEqual([1,2,2,3]);
    expect(done.method).toBe("play");
    expect(credit(done, 3, true)).toEqual(done);
  });
  it("separates tempo variants and manual completion", () => {
    expect(attemptKey("swing",40)).not.toEqual(attemptKey("swing",60));
    expect(credit(undefined,3,true,true)).toEqual({count:3,method:"manual"});
  });
});
