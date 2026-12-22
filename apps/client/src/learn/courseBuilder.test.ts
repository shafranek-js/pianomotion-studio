import { describe, expect, it } from "vitest";
import { buildCoursePackage, detectMidiBpm, exportCourseArchive } from "./courseBuilder";
import { parseCourse } from "./data";

function makeMinimalMidi(bpm: number): Uint8Array {
  const mpqn = Math.round(60_000_000 / bpm);
  const track = [
    0x00, 0xff, 0x51, 0x03, (mpqn >> 16) & 0xff, (mpqn >> 8) & 0xff, mpqn & 0xff,
    0x00, 0x90, 60, 90,
    0x60, 0x80, 60, 0,
    0x00, 0xff, 0x2f, 0x00,
  ];
  return new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96,
    0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, track.length,
    ...track,
  ]);
}

describe("courseBuilder", () => {
  it("detects BPM from MIDI Set Tempo meta-event", () => {
    expect(detectMidiBpm(makeMinimalMidi(80))).toBe(80);
    expect(detectMidiBpm(makeMinimalMidi(144))).toBe(144);
    expect(detectMidiBpm(new Uint8Array([1, 2, 3]))).toBe(120);
  });

  it("builds a valid .pmcourse ZIP archive that round-trips through parseCourse", async () => {
    const pkg = buildCoursePackage({
      title: "My Hanon Drills",
      guide: "Practice slowly first.",
      language: "en",
      modules: [
        {
          id: "m1",
          title: "Warmups",
          exercises: [
            {
              id: "e1",
              title: "Five Finger Pattern",
              instructions: "Keep wrists relaxed.",
              hand: "right",
              repeats: 3,
              variants: [
                { id: "v1", bpm: 60, filename: "ex1_60.mid", bytes: makeMinimalMidi(60) },
                { id: "v2", bpm: 90, filename: "ex1_90.mid", bytes: makeMinimalMidi(90) },
              ],
            },
          ],
        },
      ],
    });

    const archive = exportCourseArchive(pkg);
    const parsed = await parseCourse([new File([new Uint8Array(archive)], `${pkg.course.id}.pmcourse`)]);

    expect(parsed.course.id).toBe("my-hanon-drills");
    expect(parsed.course.modules).toHaveLength(1);
    expect(parsed.course.modules[0]?.exercises[0]?.variants.map((v) => v.bpm)).toEqual([60, 90]);
    expect(parsed.course.modules[0]?.exercises[0]?.hand).toBe("right");
  });

  it("rejects duplicate BPMs inside the same exercise", () => {
    expect(() =>
      buildCoursePackage({
        title: "Dup Test",
        guide: "",
        language: "en",
        modules: [
          {
            id: "m1",
            title: "Mod",
            exercises: [
              {
                id: "e1",
                title: "Ex",
                instructions: "",
                hand: "both",
                repeats: 2,
                variants: [
                  { id: "v1", bpm: 60, filename: "a.mid", bytes: makeMinimalMidi(60) },
                  { id: "v2", bpm: 60, filename: "b.mid", bytes: makeMinimalMidi(60) },
                ],
              },
            ],
          },
        ],
      }),
    ).toThrow(/duplicate 60 BPM/i);
  });
});
