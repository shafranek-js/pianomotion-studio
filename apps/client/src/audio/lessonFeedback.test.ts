import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeAudioContext, setAudioContextForTesting } from "./audioContext.ts";
import { playLessonFeedback } from "./lessonFeedback.ts";

class MockAudioParam {
  public value = 0;
  public readonly values: number[] = [];

  setValueAtTime(value: number): void {
    this.value = value;
    this.values.push(value);
  }

  linearRampToValueAtTime(value: number): void {
    this.value = value;
    this.values.push(value);
  }

  exponentialRampToValueAtTime(value: number): void {
    this.value = value;
    this.values.push(value);
  }
}

class MockAudioNode {
  public connectedTo: MockAudioNode | null = null;
  public disconnected = false;

  connect(destination: MockAudioNode): MockAudioNode {
    this.connectedTo = destination;
    return destination;
  }

  disconnect(): void {
    this.connectedTo = null;
    this.disconnected = true;
  }
}

class MockGainNode extends MockAudioNode {
  public gain = new MockAudioParam();
}

class MockOscillatorNode extends MockAudioNode {
  public type: OscillatorType = "sine";
  public frequency = new MockAudioParam();
  public onended: (() => void) | null = null;
  public startedAt: number | null = null;
  public stoppedAt: number | null = null;

  start(time: number): void {
    this.startedAt = time;
  }

  stop(time: number): void {
    this.stoppedAt = time;
  }
}

class MockAudioContext {
  public currentTime = 3;
  public state: AudioContextState = "suspended";
  public destination = new MockGainNode();
  public oscillators: MockOscillatorNode[] = [];
  public gains: MockGainNode[] = [];

  createGain(): MockGainNode {
    const gain = new MockGainNode();
    this.gains.push(gain);
    return gain;
  }

  createOscillator(): MockOscillatorNode {
    const oscillator = new MockOscillatorNode();
    this.oscillators.push(oscillator);
    return oscillator;
  }

  async resume(): Promise<void> {
    this.state = "running";
  }

  async close(): Promise<void> {
    this.state = "closed";
  }
}

describe("playLessonFeedback", () => {
  let context: MockAudioContext;

  beforeEach(() => {
    context = new MockAudioContext();
    setAudioContextForTesting(context as unknown as AudioContext);
  });

  afterEach(async () => {
    await closeAudioContext();
  });

  it("plays a soft ascending success cue through the managed master gain", () => {
    playLessonFeedback(true, 0.5);

    expect(context.oscillators.map((oscillator) => oscillator.frequency.values[0])).toEqual([
      523.25,
      783.99,
    ]);
    expect(context.oscillators.every((oscillator) => oscillator.type === "sine")).toBe(true);
    expect(context.oscillators.every((oscillator) => oscillator.startedAt !== null)).toBe(true);
    expect(context.oscillators.every((oscillator) => oscillator.stoppedAt !== null)).toBe(true);
    expect(context.gains[1].connectedTo).toBeInstanceOf(MockGainNode);
    expect(context.gains[1].gain.values[1]).toBeCloseTo(0.0375);
  });

  it("plays a distinct descending retry cue and follows the requested volume", () => {
    playLessonFeedback(false, 0.2);

    expect(context.oscillators.map((oscillator) => oscillator.frequency.values[0])).toEqual([
      440,
      329.63,
    ]);
    expect(context.gains[1].gain.values[1]).toBeCloseTo(0.015);
  });

  it("does not create nodes when muted or given an invalid volume", () => {
    playLessonFeedback(true, 0);
    playLessonFeedback(false, Number.NaN);

    expect(context.oscillators).toHaveLength(0);
  });

  it("disconnects each note after playback ends", () => {
    playLessonFeedback(true, 1);
    const [oscillator] = context.oscillators;
    const envelope = context.gains[1];

    oscillator.onended?.();

    expect(oscillator.disconnected).toBe(true);
    expect(envelope.disconnected).toBe(true);
  });

  it("does not throw when Web Audio is unavailable", () => {
    setAudioContextForTesting(null);

    expect(() => playLessonFeedback(true, 1)).not.toThrow();
  });
});
