# Blues course package

Build the public course archive from the supplied source folder:

```powershell
python tools/blues/package_blues.py
```

The default source is `H:\My Drive\ProjectMusic\Blues\Blues_Piano Complete`; the outputs are `apps/client/public/courses/blues.pmcourse` and `apps/client/src/learn/bluesHands.json`. Use `--source`, `--output`, and `--hands-output` to select paths. The script reads source assets and writes a deterministic ZIP with `course.json`, 125 exercise MIDI files, 69 MusicXML scores, and four backing tracks, plus a stable ID-to-hand JSON map for installed course v1 packages. It requires Python and the already available `mido` package.

## Package and content checks

- 15 modules and 69 exercises, in the supplied foundation-first sequence.
- Every exercise includes a `hand` value of `right`, `left`, or `both`; the separate compatibility map contains the same 69 stable IDs.
- Every exercise has three repeats, localized title and instructions in `en`, `cs`, `uk`, `de`, `es`, and `it`, plus `ru`; the guide is localized in the same seven languages.
- MIDI tempos are read from each file. Exercise variants use 40/60/80 BPM for foundation exercises, the supplied single tempos for the earlier studies, and 50/70/90 BPM for the three final versions. Backing tracks are 50/60/70/80 BPM.
- Every MIDI file is parsed, must contain a tempo and balanced nonempty notes, and is bundled byte-for-byte. Each MusicXML file is parsed, must contain pitched notes, and its MIDI pitch multiset is checked against the exercise MIDI at 60 BPM (or the sole supplied variant).
- Hand assignment uses named score parts first, then note staff numbers and clefs. MIDI RH/LH track names are used as independent checks; general guidance from the source PDF and Module 01–03 READMEs is included in the audit.
- The archive uses sorted member names, fixed timestamps, fixed compression settings, and stable JSON formatting. Rebuilds under the same Python/zlib runtime produced the same SHA-256: `6b65642b2534bfb566f1ce4304bf120c5ca3f54ba172f3c00983f2ff54a9ef27`.

## Musical review notes

Hand count: 37 right, 17 left and 15 both. Scale exercises and scale-pattern studies in Module 04 are right hand, matching their treble-clef source scores. The earlier G bass/chord voicing studies in Modules 09–10 are left hand. `m14-e05` is both: the source score names both hands, writes the left-hand bass, and leaves the named right-hand part open for improvisation.

The supplied Module 01 README assigns C4/right hand and C3/left hand, gives the counting for exercises 01–02, identifies triplets for 04, the delayed entry for 05, and the left-quarter/right-swing coordination for 06. Those cues are included in the localized exercise instructions. It also says the MusicXML is at 60 BPM while the MIDI variants provide exact 40/60/80 BPM playback.

Module 02's source README covers triads, dominant sevenths, arpeggios, shell tones (left-hand bass with right-hand third and seventh), close voicings, and the 12-bar changes. It warns that fingerings are suggestions and to avoid wrist tension; the exercise prompts include those details. Module 03 gives the 12-bar C7/F7/G7 progression and recommends alternating wide intervals if they cause discomfort; those are included in its localized prompts.

For `03_Swing_Eighths_40BPM.mid`, the first 16 note onsets alternate 320 and 160 ticks at 480 ticks per quarter, confirming a 2:1 swing ratio. The paired MusicXML uses equal eighth-note durations and contains the direction text `Swing 2:1`; playback should use the MIDI for the exact timing. The Module 03 README similarly says exercise 18's MIDI uses 2:1 swing while its XML is written in eighth notes.

Automated checks here cover parsability, note pairing, tempo extraction, score-to-MIDI pitch multisets, counts and package references. They do not establish that every chord voicing, fingering, engraving or performance is musically ideal. The source's root README says visual score review had not been completed.

## Rights status

No license or rights statement was found in the supplied source directory. The archive is prepared for the requested local course integration; this build does not establish redistribution permission or authorize external publication. Confirm rights before distributing it outside the intended application.
