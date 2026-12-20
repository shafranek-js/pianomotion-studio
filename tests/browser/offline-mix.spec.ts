import { expect, test } from "@playwright/test";
import { demuxMedia, installOpfsSavePicker, readOpfsOutput } from "./media-export-helpers";

test("Lune, GM backing and room share one normalized WAV and frame-aligned video mix", async ({ page }) => {
  test.setTimeout(240_000);
  await installOpfsSavePicker(page);
  await page.route("**/offline-mix-test", route => route.fulfill({ contentType: "text/html", body: "<html></html>" }));
  await page.goto("/offline-mix-test");
  const results = await page.evaluate(async () => {
    const load = (path: string) => import("/src/" + path + ".ts");
    const { analyzeSourceCandidate } = await load("player/controller");
    const { createM1AnalysisWorker } = await load("m1WorkerClient");
    const { DEFAULT_PROFILE } = await load("profiles/defaultProfiles");
    const { DEFAULT_SETTINGS } = await load("settings/types");
    const { VideoExporter, queryVideoCodecCapabilities } = await load("export/videoExporter");
    const { extractAccompanimentPlan } = await load("audio/accompaniment");
    const { engineVersion } = await fetch("/python-core/source_manifest.json").then(r => r.json());
    // Isolated C4 probes, piano first then GM violin, 100 ticks per second.
    const track = (events: number[]) => [77, 84, 114, 107, 0, 0, 0, events.length + 4, ...events, 0, 255, 47, 0];
    const bytes = new Uint8Array([
      77, 84, 104, 100, 0, 0, 0, 6, 0, 1, 0, 2, 0, 50,
      ...track([0, 192, 0, 5, 144, 60, 85, 40, 128, 60, 0]),
      ...track([0, 193, 40, 65, 145, 60, 85, 90, 129, 60, 0]),
    ]).buffer;
    const sourceContext = { fixtureId: "offline-mix", keyStyle: "realistic" };
    const worker = createM1AnalysisWorker("typescript");
    let analyzed;
    try {
      analyzed = await analyzeSourceCandidate({
        midiBytes: bytes, projectId: "offline-mix", revision: 0, engineVersion,
        sourceContext, profile: DEFAULT_PROFILE, worker, signal: new AbortController().signal,
        onProgress: () => {},
      });
    } finally { worker.terminate(); }
    const source = {
      document: analyzed.document, performancePlan: analyzed.performancePlan, motionPlan: analyzed.motionPlan,
      keyStyle: "realistic", profile: analyzed.profile,
      accompanimentPlan: extractAccompanimentPlan(bytes),
      settings: {
        ...DEFAULT_SETTINGS, calculationEngine: "typescript", leadInSeconds: -0.1, soundOutput: "lune",
        luneQuality: "auto", masterVolume: 0.8, hallEnabled: true, pianoHall: 0.8, backingHall: 0.8,
      },
      sceneView: { dimension: "2d", cameraPreset: "concert" },
      sourceIdentity: {
        projectId: analyzed.projectId, revision: analyzed.revision, engineVersion, originalMidiBytes: bytes,
        fingeringPlan: analyzed.fingeringPlan, rawBaseline: analyzed.rawBaseline, resource: analyzed.resource,
        sourceContext, activeOutputId: "lune", activeLuneQuality: "compact", soundFontAssetId: null,
      },
    };
    const options = {
      preset: "window", width: 320, height: 180, fps: 30, speed: 1, includeAudio: true, audioSource: "lune",
    };
    const exporter = new VideoExporter();
    async function measure(hallEnabled: boolean, accompanimentVolume: number, accompanimentEnabled = true) {
      const result = await exporter.exportAudio({
        ...source, accompanimentEnabled, accompanimentVolume,
        settings: { ...source.settings, hallEnabled },
      }, options);
      const data = await result.boundedBlob.arrayBuffer();
      const pcm = new Int16Array(data, 44);
      const rms = (start: number, end: number) => {
        const samples = pcm.subarray(Math.round(start * 88200), Math.round(end * 88200));
        return Math.sqrt(samples.reduce((sum, value) => sum + (value / 32768) ** 2, 0) / samples.length);
      };
      return {
        seconds: pcm.length / 88200, piano: rms(0.18, 0.45), backing: rms(0.87, 1.43), tail: rms(1.95, 2.1),
        peak: pcm.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0) / 32768,
      };
    }
    const muted = await measure(false, 0.65, false);
    const dry = await measure(false, 0.65);
    const wet = await measure(true, 0.65);
    const quiet = await measure(true, 0.1);
    const available = await queryVideoCodecCapabilities(options);
    const formats = ["mp4", "webm"].filter(format => available[format].supported);
    for (const format of formats) {
      await exporter.exportVideo({ ...source, accompanimentEnabled: true, accompanimentVolume: 0.65 },
        { ...options, format, outputMode: "file" });
    }
    return { muted, dry, wet, quiet, formats, program: source.accompanimentPlan.notes[0]?.program };
  });
  console.log("Verified export formats", results.formats, "dry/wet seconds", results.dry.seconds, results.wet.seconds);
  expect(results.program).toBe(40);
  expect(results.muted.piano).toBeGreaterThan(0.01);
  expect(results.muted.backing).toBe(0);
  expect(results.dry.backing).toBeGreaterThan(0.01);
  expect(results.dry.seconds).toBeCloseTo(3.15, 5);
  expect(results.wet.peak).toBeCloseTo(0.89 * 0.8, 4);
  expect(results.wet.backing).toBeGreaterThan(results.quiet.backing);
  expect(results.wet.tail).toBeGreaterThan(results.dry.tail);
  expect(results.wet.seconds).toBeGreaterThan(results.dry.seconds);
  expect(results.wet.seconds).toBeLessThanOrEqual(11.65);
  expect(results.formats.length).toBeGreaterThan(0);
  for (const [index, format] of results.formats.entries()) {
    const output = await readOpfsOutput(page, index);
    const media = await demuxMedia(output.bytes);
    expect(media.mimeType).toContain("video/" + format);
    expect(media.audioPackets.length).toBeGreaterThan(10);
    expect(media.videoPackets.length).toBe(Math.ceil(results.wet.seconds * 30));
    expect(Math.abs(media.videoDurationSeconds - media.audioDurationSeconds)).toBeLessThan(0.05);
  }
});
