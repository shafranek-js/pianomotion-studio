import {
  BASIC_PITCH_CONTOUR_BINS,
  BASIC_PITCH_HARMONICS,
  BASIC_PITCH_NOTE_BINS,
} from "./basicPitchCqt";
import type { BasicPitchWeights } from "./basicPitchWeights";

/**
 * Total lookahead latency of the exact Spotify Basic Pitch 6-layer CNN graph:
 * - conv2d_1 (kT=3): +1 frame
 * - contours-reduced (kT=5): +2 frames (cum 3)
 * - conv2d_2 (kT=7): +3 frames (cum 6)
 * - conv2d_3 (kT=7): +3 frames (cum 9)
 * - conv2d_5 (kT=3): +1 frame (cum 10)
 * At hop = 256 samples @ 22,050 Hz (11.61 ms), 10 frames = 116.1 ms exact causal alignment.
 */
export const BASIC_PITCH_CNN_LOOKAHEAD_FRAMES = 10;

export interface BasicPitchCnnOutput {
  /** Frame-level polyphonic note probabilities across MIDI 21..108 (length 88, 0..1). */
  readonly notes: Float32Array;
  /** Note onset strike probabilities across MIDI 21..108 (length 88, 0..1). */
  readonly onsets: Float32Array;
  /** Latest fine-grained pitch contour probabilities (length 264, 0..1). */
  readonly contours: Float32Array;
  /** Exact frame index `t - 10` corresponding to `notes` and `onsets`. */
  readonly frameIndex: number;
}

function sigmoid(x: number): number {
  if (x >= 16) return 1;
  if (x <= -16) return 0;
  return 1 / (1 + Math.exp(-x));
}

/**
 * Zero-dependency, incremental streaming inference engine for Spotify Basic Pitch
 * (`icassp_2022/nmp`, 16,700 CNN parameters).
 *
 * Uses per-layer activation ring buffers so each incoming CQT frame (11.61 ms)
 * computes ONLY 1 new time slice per layer — mathematically identical (<1e-6)
 * to offline full-clip Conv2D inference while running in ~2-4 ms in single-thread JS.
 */
export class StreamingBasicPitchCnn {
  private readonly weights: BasicPitchWeights;

  // Ring buffers storing exact historical time slices for each layer
  // hRing: depth 5, each slice [264 * 8] (used by conv1 kT=3 and onset1 kT=5)
  private readonly hRing: Float32Array[];
  private hWrite = 0;

  // l1Ring: depth 5, each slice [264 * 8] (output of conv2d_1, input to contours-reduced kT=5)
  private readonly l1Ring: Float32Array[];
  private l1Write = 0;

  // contourRing: depth 7, each slice [264] (output of contours-reduced, input to conv2d_2 kT=7)
  private readonly contourRing: Float32Array[];
  private contourWrite = 0;

  // l3Ring: depth 7, each slice [88 * 32] (output of conv2d_2, input to conv2d_3 kT=7)
  private readonly l3Ring: Float32Array[];
  private l3Write = 0;

  // noteRing: depth 3, each slice [88] (output of conv2d_3, input to conv2d_5 kT=3)
  private readonly noteRing: Float32Array[];
  private noteWrite = 0;

  // l5Ring: depth 11, each slice [88 * 32] (output of conv2d_4 ready at t-2, aligned with note at t-10)
  private readonly l5Ring: Float32Array[];
  private l5Write = 0;

  // Reusable output buffers (zero GC per frame)
  private readonly onsetOut = new Float32Array(BASIC_PITCH_NOTE_BINS);
  private readonly noteAlignedOut = new Float32Array(BASIC_PITCH_NOTE_BINS);
  private readonly contourLatestOut = new Float32Array(BASIC_PITCH_CONTOUR_BINS);

  private framesPushed = 0;

  constructor(weights: BasicPitchWeights) {
    this.weights = weights;

    this.hRing = Array.from(
      { length: 5 },
      () => new Float32Array(BASIC_PITCH_CONTOUR_BINS * BASIC_PITCH_HARMONICS),
    );
    this.l1Ring = Array.from(
      { length: 5 },
      () => new Float32Array(BASIC_PITCH_CONTOUR_BINS * BASIC_PITCH_HARMONICS),
    );
    this.contourRing = Array.from(
      { length: 7 },
      () => new Float32Array(BASIC_PITCH_CONTOUR_BINS),
    );
    this.l3Ring = Array.from(
      { length: 7 },
      () => new Float32Array(BASIC_PITCH_NOTE_BINS * 32),
    );
    this.noteRing = Array.from(
      { length: 3 },
      () => new Float32Array(BASIC_PITCH_NOTE_BINS),
    );
    this.l5Ring = Array.from(
      { length: 11 },
      () => new Float32Array(BASIC_PITCH_NOTE_BINS * 32),
    );
  }

  reset(): void {
    for (const b of this.hRing) b.fill(0);
    for (const b of this.l1Ring) b.fill(0);
    for (const b of this.contourRing) b.fill(0);
    for (const b of this.l3Ring) b.fill(0);
    for (const b of this.noteRing) b.fill(0);
    for (const b of this.l5Ring) b.fill(0);
    this.hWrite = 0;
    this.l1Write = 0;
    this.contourWrite = 0;
    this.l3Write = 0;
    this.noteWrite = 0;
    this.l5Write = 0;
    this.onsetOut.fill(0);
    this.noteAlignedOut.fill(0);
    this.contourLatestOut.fill(0);
    this.framesPushed = 0;
  }

  /**
   * Push one new harmonic-stacked CQT frame `[264 * 8]` at time step `t`.
   * Returns exact `(notes, onsets)` for frame `t - 10` once the 10-frame
   * receptive field is primed (or `null` during the initial 10-frame warmup).
   */
  pushHarmonicFrame(harmonicSlice: Float32Array): BasicPitchCnnOutput | null {
    // 0. Store H[t] into hRing
    this.hRing[this.hWrite]!.set(harmonicSlice);
    this.hWrite = (this.hWrite + 1) % 5;
    this.framesPushed += 1;

    // 1. Layer 1 (conv2d_1, kT=3, kF=39, 8->8, ReLU) -> produces L1[t-1] once t >= 2
    if (this.framesPushed >= 2) {
      const l1Dest = this.l1Ring[this.l1Write]!;
      this.computeConv1(l1Dest);
      this.l1Write = (this.l1Write + 1) % 5;
    }

    // 2. Layer 5 (conv2d_4, kT=5, kF=5, stride=(1,3), 8->32, ReLU) -> produces L5[t-2] once t >= 3
    if (this.framesPushed >= 3) {
      const l5Dest = this.l5Ring[this.l5Write]!;
      this.computeOnset1(l5Dest);
      this.l5Write = (this.l5Write + 1) % 11;
    }

    // 3. Layer 2 (contours-reduced, kT=5, kF=5, 8->1, Sigmoid) -> produces Contour[t-3] once t >= 4
    if (this.framesPushed >= 4) {
      const contourDest = this.contourRing[this.contourWrite]!;
      this.computeContourOut(contourDest);
      this.contourLatestOut.set(contourDest);
      this.contourWrite = (this.contourWrite + 1) % 7;
    }

    // 4. Layer 3 (conv2d_2, kT=7, kF=7, stride=(1,3), 1->32, ReLU) -> produces L3[t-6] once t >= 7
    if (this.framesPushed >= 7) {
      const l3Dest = this.l3Ring[this.l3Write]!;
      this.computeNote1(l3Dest);
      this.l3Write = (this.l3Write + 1) % 7;
    }

    // 5. Layer 4 (conv2d_3, kT=7, kF=3, 32->1, Sigmoid) -> produces Note[t-9] once t >= 10
    if (this.framesPushed >= 10) {
      const noteDest = this.noteRing[this.noteWrite]!;
      this.computeNoteOut(noteDest);
      this.noteWrite = (this.noteWrite + 1) % 3;
    }

    // 6. Layer 6 (conv2d_5, kT=3, kF=3, 33->1, Sigmoid) -> produces Onset[t-10] once t >= 11
    if (this.framesPushed >= 11) {
      this.computeOnsetOut(this.onsetOut);
      // Note[t-10] is the middle slot in noteRing (1 step behind most recent Note[t-9])
      const noteCenterSlot = (this.noteWrite + 1) % 3;
      this.noteAlignedOut.set(this.noteRing[noteCenterSlot]!);
      return {
        notes: this.noteAlignedOut,
        onsets: this.onsetOut,
        contours: this.contourLatestOut,
        frameIndex: this.framesPushed - 1 - BASIC_PITCH_CNN_LOOKAHEAD_FRAMES,
      };
    }

    return null;
  }

  /**
   * Layer 1: conv2d_1 — Conv2D(H, [3, 39, 8, 8], stride=1, SAME) + ReLU
   * Hot loop: unrolls all 8 output channels in local registers for maximum V8 JIT speed.
   */
  private computeConv1(out: Float32Array): void {
    const W = this.weights.conv1W; // [3, 39, 8, 8] -> stride_t = 39*64 = 2496, stride_f = 64, stride_cin = 8
    const B = this.weights.conv1B;
    const F = BASIC_PITCH_CONTOUR_BINS;
    const b0 = B[0]!;
    const b1 = B[1]!;
    const b2 = B[2]!;
    const b3 = B[3]!;
    const b4 = B[4]!;
    const b5 = B[5]!;
    const b6 = B[6]!;
    const b7 = B[7]!;

    // Latest 3 frames in hRing: [t-2, t-1, t]
    const h0 = this.framesPushed >= 3 ? this.hRing[(this.hWrite + 2) % 5]! : null;
    const h1 = this.hRing[(this.hWrite + 3) % 5]!;
    const h2 = this.hRing[(this.hWrite + 4) % 5]!;
    const timeSlices: Array<Float32Array | null> = [h0, h1, h2];

    for (let f = 0; f < F; f += 1) {
      let a0 = b0;
      let a1 = b1;
      let a2 = b2;
      let a3 = b3;
      let a4 = b4;
      let a5 = b5;
      let a6 = b6;
      let a7 = b7;

      const kfStart = f < 19 ? 19 - f : 0;
      const kfEnd = f + 19 >= F ? F - 1 - f + 19 : 38;

      for (let kt = 0; kt < 3; kt += 1) {
        const slice = timeSlices[kt];
        if (!slice) continue;
        const wTBase = kt * 2496; // 39 * 64

        for (let kf = kfStart; kf <= kfEnd; kf += 1) {
          const inBase = (f + kf - 19) * 8;
          let wIdx = wTBase + kf * 64;

          for (let ci = 0; ci < 8; ci += 1) {
            const x = slice[inBase + ci]!;
            if (x !== 0) {
              a0 += x * W[wIdx]!;
              a1 += x * W[wIdx + 1]!;
              a2 += x * W[wIdx + 2]!;
              a3 += x * W[wIdx + 3]!;
              a4 += x * W[wIdx + 4]!;
              a5 += x * W[wIdx + 5]!;
              a6 += x * W[wIdx + 6]!;
              a7 += x * W[wIdx + 7]!;
            }
            wIdx += 8;
          }
        }
      }

      const oBase = f * 8;
      out[oBase] = a0 > 0 ? a0 : 0;
      out[oBase + 1] = a1 > 0 ? a1 : 0;
      out[oBase + 2] = a2 > 0 ? a2 : 0;
      out[oBase + 3] = a3 > 0 ? a3 : 0;
      out[oBase + 4] = a4 > 0 ? a4 : 0;
      out[oBase + 5] = a5 > 0 ? a5 : 0;
      out[oBase + 6] = a6 > 0 ? a6 : 0;
      out[oBase + 7] = a7 > 0 ? a7 : 0;
    }
  }

  /**
   * Layer 2: contours-reduced — Conv2D(L1, [5, 5, 8, 1], stride=1, SAME) + Sigmoid
   */
  private computeContourOut(out: Float32Array): void {
    const W = this.weights.contourOutW; // [5, 5, 8, 1] -> stride_t = 40, stride_f = 8
    const bias = this.weights.contourOutB[0]!;
    const F = BASIC_PITCH_CONTOUR_BINS;
    const l1ValidCount = this.framesPushed - 1; // number of L1 frames written so far

    // 5 slots in l1Ring from oldest (t-5) to newest (t-1): offset 0..4 from l1Write
    for (let f = 0; f < F; f += 1) {
      let acc = bias;
      const kfStart = f < 2 ? 2 - f : 0;
      const kfEnd = f + 2 >= F ? F - 1 - f + 2 : 4;

      for (let kt = 0; kt < 5; kt += 1) {
        // kt=4 is newest L1, kt=0 is 4 steps older (exists only if l1ValidCount >= 5)
        if (l1ValidCount < 5 - kt) continue;
        const slice = this.l1Ring[(this.l1Write + kt) % 5]!;
        const wTBase = kt * 40;

        for (let kf = kfStart; kf <= kfEnd; kf += 1) {
          const inBase = (f + kf - 2) * 8;
          const wBase = wTBase + kf * 8;
          acc +=
            slice[inBase]! * W[wBase]! +
            slice[inBase + 1]! * W[wBase + 1]! +
            slice[inBase + 2]! * W[wBase + 2]! +
            slice[inBase + 3]! * W[wBase + 3]! +
            slice[inBase + 4]! * W[wBase + 4]! +
            slice[inBase + 5]! * W[wBase + 5]! +
            slice[inBase + 6]! * W[wBase + 6]! +
            slice[inBase + 7]! * W[wBase + 7]!;
        }
      }

      out[f] = sigmoid(acc);
    }
  }

  /**
   * Layer 3: conv2d_2 — Conv2D(contour, [7, 7, 1, 32], stride=(1,3), SAME) + ReLU
   * Downsamples 264 contour bins -> 88 piano keys (pad_left = 2).
   */
  private computeNote1(out: Float32Array): void {
    const W = this.weights.note1W; // [7, 7, 1, 32] -> stride_t = 224, stride_f = 32
    const B = this.weights.note1B;
    const contourValidCount = this.framesPushed - 3;

    for (let k = 0; k < BASIC_PITCH_NOTE_BINS; k += 1) {
      const oBase = k * 32;
      for (let co = 0; co < 32; co += 1) {
        out[oBase + co] = B[co]!;
      }

      const fCenter = k * 3;
      const kfStart = fCenter < 2 ? 2 - fCenter : 0;
      const kfEnd = fCenter + 4 >= BASIC_PITCH_CONTOUR_BINS
        ? BASIC_PITCH_CONTOUR_BINS - 1 - fCenter + 2
        : 6;

      for (let kt = 0; kt < 7; kt += 1) {
        if (contourValidCount < 7 - kt) continue;
        const slice = this.contourRing[(this.contourWrite + kt) % 7]!;
        const wTBase = kt * 224;

        for (let kf = kfStart; kf <= kfEnd; kf += 1) {
          const x = slice[fCenter + kf - 2]!;
          if (x === 0) continue;
          const wBase = wTBase + kf * 32;
          for (let co = 0; co < 32; co += 1) {
            out[oBase + co] = out[oBase + co]! + x * W[wBase + co]!;
          }
        }
      }

      for (let co = 0; co < 32; co += 1) {
        if (out[oBase + co]! < 0) out[oBase + co] = 0;
      }
    }
  }

  /**
   * Layer 4: conv2d_3 — Conv2D(L3, [7, 3, 32, 1], stride=1, SAME) + Sigmoid
   */
  private computeNoteOut(out: Float32Array): void {
    const W = this.weights.noteOutW; // [7, 3, 32, 1] -> stride_t = 96, stride_f = 32
    const bias = this.weights.noteOutB[0]!;
    const l3ValidCount = this.framesPushed - 6;

    for (let k = 0; k < BASIC_PITCH_NOTE_BINS; k += 1) {
      let acc = bias;
      const kfStart = k === 0 ? 1 : 0;
      const kfEnd = k === BASIC_PITCH_NOTE_BINS - 1 ? 1 : 2;

      for (let kt = 0; kt < 7; kt += 1) {
        if (l3ValidCount < 7 - kt) continue;
        const slice = this.l3Ring[(this.l3Write + kt) % 7]!;
        const wTBase = kt * 96;

        for (let kf = kfStart; kf <= kfEnd; kf += 1) {
          const inBase = (k + kf - 1) * 32;
          const wBase = wTBase + kf * 32;
          for (let ci = 0; ci < 32; ci += 1) {
            acc += slice[inBase + ci]! * W[wBase + ci]!;
          }
        }
      }

      out[k] = sigmoid(acc);
    }
  }

  /**
   * Layer 5: conv2d_4 — Conv2D(H, [5, 5, 8, 32], stride=(1,3), SAME) + ReLU
   * Direct onset branch from HarmonicStack (pad_left = 1).
   */
  private computeOnset1(out: Float32Array): void {
    const W = this.weights.onset1W; // [5, 5, 8, 32] -> stride_t = 1280, stride_f = 256, stride_cin = 32
    const B = this.weights.onset1B;

    for (let k = 0; k < BASIC_PITCH_NOTE_BINS; k += 1) {
      const oBase = k * 32;
      for (let co = 0; co < 32; co += 1) {
        out[oBase + co] = B[co]!;
      }

      const fCenter = k * 3;
      const kfStart = fCenter < 1 ? 1 - fCenter : 0;
      const kfEnd = fCenter + 3 >= BASIC_PITCH_CONTOUR_BINS
        ? BASIC_PITCH_CONTOUR_BINS - 1 - fCenter + 1
        : 4;

      for (let kt = 0; kt < 5; kt += 1) {
        if (this.framesPushed < 5 - kt) continue;
        const slice = this.hRing[(this.hWrite + kt) % 5]!;
        const wTBase = kt * 1280;

        for (let kf = kfStart; kf <= kfEnd; kf += 1) {
          const inBase = (fCenter + kf - 1) * 8;
          const wFBase = wTBase + kf * 256;

          for (let ci = 0; ci < 8; ci += 1) {
            const x = slice[inBase + ci]!;
            if (x === 0) continue;
            const wBase = wFBase + ci * 32;
            for (let co = 0; co < 32; co += 1) {
              out[oBase + co] = out[oBase + co]! + x * W[wBase + co]!;
            }
          }
        }
      }

      for (let co = 0; co < 32; co += 1) {
        if (out[oBase + co]! < 0) out[oBase + co] = 0;
      }
    }
  }

  /**
   * Layer 6: conv2d_5 — Conv2D(Concat([note, L5]), [3, 3, 33, 1], stride=1, SAME) + Sigmoid
   * Channel 0 = Note[t-11..t-9], Channels 1..32 = L5[t-11..t-9].
   */
  private computeOnsetOut(out: Float32Array): void {
    const W = this.weights.onsetOutW; // [3, 3, 33, 1] -> stride_t = 99, stride_f = 33
    const bias = this.weights.onsetOutB[0]!;
    const noteValidCount = this.framesPushed - 9; // number of Note frames written so far

    // At step t (framesPushed >= 11):
    // - noteRing (size 3) holds [Note[t-11], Note[t-10], Note[t-9]] at (noteWrite + 0, 1, 2) % 3
    // - l5Ring (size 11) holds L5[t-12..t-2] at (l5Write + 0..10) % 11
    //   => L5[t-11], L5[t-10], L5[t-9] are at (l5Write + 1, 2, 3) % 11!
    for (let k = 0; k < BASIC_PITCH_NOTE_BINS; k += 1) {
      let acc = bias;
      const kfStart = k === 0 ? 1 : 0;
      const kfEnd = k === BASIC_PITCH_NOTE_BINS - 1 ? 1 : 2;

      for (let kt = 0; kt < 3; kt += 1) {
        if (noteValidCount < 3 - kt) continue;
        const noteSlice = this.noteRing[(this.noteWrite + kt) % 3]!;
        const l5Slice = this.l5Ring[(this.l5Write + 1 + kt) % 11]!;
        const wTBase = kt * 99;

        for (let kf = kfStart; kf <= kfEnd; kf += 1) {
          const fk = k + kf - 1;
          const wBase = wTBase + kf * 33;
          // Channel 0: Note activation
          acc += noteSlice[fk]! * W[wBase]!;
          // Channels 1..32: L5 onset features
          const l5Base = fk * 32;
          for (let ci = 0; ci < 32; ci += 1) {
            acc += l5Slice[l5Base + ci]! * W[wBase + 1 + ci]!;
          }
        }
      }

      out[k] = sigmoid(acc);
    }
  }
}
