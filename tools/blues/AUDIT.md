# Blues course MIDI and score audit

Archive: `apps/client/public/courses/blues.pmcourse`
SHA-256: `6b65642b2534bfb566f1ce4304bf120c5ca3f54ba172f3c00983f2ff54a9ef27`
Method: Python `mido` for MIDI events; direct MusicXML event parsing for pitches, attacks, durations, meter, measures and staff numbers. MIDI times are compared in quarter-note units, so tempo changes do not affect score alignment.

## Coverage and result

- Manifest: 15 modules, 69 exercises.
- Unique MusicXML scores audited: 69; MIDI exercise variants audited: 125; backing tracks audited: 4.
- Pitch/count divergences: 0 of 125 variants. Raw straight-score comparisons show attack deltas in 18 variants and duration deltas in 19; bar-length divergences 0, explicit meter divergences 0, dangling note events 0.
- All 125 variants match their score pitch multisets and note counts.
- Timing deltas classified as swing interpretation: 18 variants across 10 exercises. Shortened MIDI gate durations: 1 variant(s). Unclassified divergences: 0 variant(s).
- Hand checks: 7 variants had labeled RH/LH tracks and both XML staves; confirmed hand mismatches 0. 10 scores include explicit MusicXML staff numbers; 5 contain notes on both staff 1 and staff 2 (1402 staff-2 notes). Other variants lack enough MIDI hand labels for independent checking.
- Intended hand labels: 37 right, 17 left, 15 both. Score part/clef inference agrees with the manifest for 69 of 69 inferred exercises; labeled MIDI roles agree in 64 of 64 variants.
- `apps/client/src/learn/bluesHands.json` mapping: 69 IDs; mismatched IDs 0, unexpected IDs 0.

## Timing differences and other divergences

- **Expected swing:** `m01-e03` Swing Eighths (40, 60, 80 BPM): observed long:short eighth durations 2.00:1. The MusicXML uses straight subdivisions; these measured attack and note-off differences match the swung MIDI realization.
- **Expected swing:** `m01-e05` Blues Syncopation (40, 60, 80 BPM): syncopated score offbeats move from 1/2 to 2/3 beat in 96 of 96 cases; paired ratio is not available for this pattern. The MusicXML uses straight subdivisions; these measured attack and note-off differences match the swung MIDI realization.
- **Expected swing:** `m01-e06` Rhythm Coordination (40, 60, 80 BPM): observed long:short eighth durations 2.00:1. The MusicXML uses straight subdivisions; these measured attack and note-off differences match the swung MIDI realization.
- **Expected swing:** `m03-e06` Boogie Bass (40, 60, 80 BPM): observed long:short eighth durations 2.00:1. The MusicXML uses straight subdivisions; these measured attack and note-off differences match the swung MIDI realization.
- **Expected swing:** `m05-e01` Blues in G Beginner Study (50 BPM): observed long:short eighth durations 2.00:1. The MusicXML uses straight subdivisions; these measured attack and note-off differences match the swung MIDI realization.
- **Expected swing:** `m08-e03` Swing in G (50 BPM): observed long:short eighth durations 2.00:1. The MusicXML uses straight subdivisions; these measured attack and note-off differences match the swung MIDI realization.
- **Expected swing:** `m09-e03` Boogie Woogie Bass (50 BPM): observed long:short eighth durations 2.00:1. The MusicXML uses straight subdivisions; these measured attack and note-off differences match the swung MIDI realization.
- **Expected swing:** `m12-e08` Shuffle Lick (50 BPM): observed long:short eighth durations 2.00:1. The MusicXML uses straight subdivisions; these measured attack and note-off differences match the swung MIDI realization.
- **Expected swing:** `m15-e02` My First Blues in G Intermediate (70 BPM): observed long:short eighth durations 2.00:1. The MusicXML uses straight subdivisions; these measured attack and note-off differences match the swung MIDI realization.
- **Expected swing:** `m15-e03` My First Blues in G Performance (90 BPM): observed long:short eighth durations 2.00:1. The MusicXML uses straight subdivisions; these measured attack and note-off differences match the swung MIDI realization.
- **MIDI gate length:** `m15-e01` My First Blues in G Beginner (50 BPM): note-offs are 90% of the written durations; attacks and pitches match.

## Intended hand by exercise

| ID | Exercise | Hand | MusicXML evidence | MIDI role labels |
|---|---|---|---|---|
| `m01-e01` | Quarter Notes | right | staff 1 G-clef -> right | right |
| `m01-e02` | Straight Eighths | right | staff 1 G-clef -> right | right |
| `m01-e03` | Swing Eighths | right | staff 1 G-clef -> right | right |
| `m01-e04` | Triplets | right | staff 1 G-clef -> right | right |
| `m01-e05` | Blues Syncopation | right | staff 1 G-clef -> right | right |
| `m01-e06` | Rhythm Coordination | both | staff 2 F-clef -> left; staff 1 G-clef -> right | left, right |
| `m02-e01` | Major Triads | right | score part 'Right hand' -> right; staff 1 G-clef -> right | right |
| `m02-e02` | Dominant Seventh Chords | right | score part 'Right hand' -> right; staff 1 G-clef -> right | right |
| `m02-e03` | Broken Seventh Chords | right | score part 'Right hand' -> right; staff 1 G-clef -> right | right |
| `m02-e04` | Shell Voicings | both | score part 'Right hand' -> right; staff 1 G-clef -> right; score part 'Left hand' -> left; staff 1 F-clef -> left | left, right |
| `m02-e05` | Smooth Chord Changes | both | score part 'Right hand' -> right; staff 1 G-clef -> right; score part 'Left hand' -> left; staff 1 F-clef -> left | left, right |
| `m02-e06` | 12 Bar Blues Chords | both | score part 'Right hand' -> right; staff 1 G-clef -> right; score part 'Left hand' -> left; staff 1 F-clef -> left | left, right |
| `m03-e01` | Single Bass | left | score part 'Piano LH' -> left; staff 1 F-clef -> left | left |
| `m03-e02` | Root and Fifth | left | score part 'Piano LH' -> left; staff 1 F-clef -> left | left |
| `m03-e03` | Blues Shuffle | left | score part 'Piano LH' -> left; staff 1 F-clef -> left | left |
| `m03-e04` | Seventh Shuffle | left | score part 'Piano LH' -> left; staff 1 F-clef -> left | left |
| `m03-e05` | Walking Bass | left | score part 'Piano LH' -> left; staff 1 F-clef -> left | left |
| `m03-e06` | Boogie Bass | left | score part 'Piano LH' -> left; staff 1 F-clef -> left | left |
| `m03-e07` | Shell Voicings | left | score part 'Piano LH' -> left; staff 1 F-clef -> left | left |
| `m03-e08` | Slow Blues | left | score part 'Piano LH' -> left; staff 1 F-clef -> left | left |
| `m04-e01` | C Minor Blues Scale | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m04-e02` | C Major Blues Scale | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m04-e03` | G Minor Blues Scale | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m04-e04` | G Major Blues Scale | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m04-e05` | C Blues Scale Patterns | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m04-e06` | G Blues Scale Patterns | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m04-e07` | C Major and Minor Blues | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m04-e08` | G Major and Minor Blues | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m05-e01` | Blues in G Beginner Study | both | staff 2 F-clef -> left; staff 1 G-clef -> right | left, right |
| `m06-e01` | G Minor Blues Scale | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m07-e01` | G Major Blues Scale | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m08-e01` | Shuffle in G | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m08-e02` | Straight in G | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m08-e03` | Swing in G | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m09-e01` | Root and Fifth | left | score part 'Piano LH' -> left; staff 1 F-clef -> left | unlabeled |
| `m09-e02` | Basic Blues Shuffle | left | score part 'Piano LH' -> left; staff 1 F-clef -> left | unlabeled |
| `m09-e03` | Boogie Woogie Bass | left | score part 'Piano LH' -> left; staff 1 F-clef -> left | unlabeled |
| `m09-e04` | Walking Bass | left | score part 'Piano LH' -> left; staff 1 F-clef -> left | unlabeled |
| `m10-e01` | Root Position | left | score part 'Left hand' -> left; staff 1 F-clef -> left | unlabeled |
| `m10-e02` | All Inversions | left | score part 'Left hand' -> left; staff 1 F-clef -> left | unlabeled |
| `m10-e03` | Minimal Movement | left | score part 'Left hand' -> left; staff 1 F-clef -> left | unlabeled |
| `m11-e01` | Echo | right | score part 'Right hand' -> right; staff 1 G-clef -> right | unlabeled |
| `m11-e02` | Question and Answer | right | score part 'Right hand' -> right; staff 1 G-clef -> right | unlabeled |
| `m11-e03` | Hand Dialogue | both | score part 'Right hand' -> right; staff 1 G-clef -> right; score part 'Left hand' -> left; staff 1 F-clef -> left | unlabeled |
| `m11-e04` | Guided Improvisation | right | score part 'Right hand' -> right; staff 1 G-clef -> right | unlabeled |
| `m12-e01` | Classic Minor Lick | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m12-e02` | Major Lick | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m12-e03` | Blue Note Lick | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m12-e04` | Repeated Note Lick | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m12-e05` | Chromatic Approach Lick | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m12-e06` | Descending Lick | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m12-e07` | Major Minor Lick | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m12-e08` | Shuffle Lick | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m12-e09` | Double Stop Lick | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m12-e10` | Ending Lick | right | score part 'Piano RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m13-e01` | Basic Turnaround | right | score part 'RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m13-e02` | Chromatic Turnaround | right | score part 'RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m13-e03` | Blues Ending | right | score part 'RH' -> right; staff 1 G-clef -> right | unlabeled |
| `m13-e04` | Bass Turnaround | left | score part 'LH' -> left; staff 1 F-clef -> left | unlabeled |
| `m13-e05` | Chromatic Bass | left | score part 'LH' -> left; staff 1 F-clef -> left | unlabeled |
| `m13-e06` | Two Hand Turnaround | both | score part 'RH' -> right; staff 1 G-clef -> right; score part 'LH' -> left; staff 1 F-clef -> left | unlabeled |
| `m14-e01` | One Note | both | score part 'Right hand' -> right; staff 1 G-clef -> right; score part 'Left hand' -> left; staff 1 F-clef -> left | unlabeled |
| `m14-e02` | Three Notes | both | score part 'Right hand' -> right; staff 1 G-clef -> right; score part 'Left hand' -> left; staff 1 F-clef -> left | unlabeled |
| `m14-e03` | Minor Blues | both | score part 'Right hand' -> right; staff 1 G-clef -> right; score part 'Left hand' -> left; staff 1 F-clef -> left | unlabeled |
| `m14-e04` | Major Minor | both | score part 'Right hand' -> right; staff 1 G-clef -> right; score part 'Left hand' -> left; staff 1 F-clef -> left | unlabeled |
| `m14-e05` | Free Blues | both | score part 'Right hand' -> right; score part 'Left hand' -> left; staff 1 F-clef -> left | unlabeled |
| `m15-e01` | My First Blues in G Beginner | both | staff 2 F-clef -> left; staff 1 G-clef -> right | left, right |
| `m15-e02` | My First Blues in G Intermediate | both | staff 2 F-clef -> left; staff 1 G-clef -> right | left, right |
| `m15-e03` | My First Blues in G Performance | both | staff 2 F-clef -> left; staff 1 G-clef -> right | left, right |

## Backing tracks

| MIDI | Declared BPM | Embedded BPM | Notes | Pitch range | Meter | Bars | Unpaired notes |
|---|---:|---:|---:|---:|---:|---:|---:|
| `assets/backing/BT01_50BPM.mid` | 50 | 50 | 192 | 43–57 | 4/4 | 48.00 | 0 |
| `assets/backing/BT02_60BPM.mid` | 60 | 60 | 384 | 43–59 | 4/4 | 48.00 | 0 |
| `assets/backing/BT03_70BPM.mid` | 70 | 70 | 384 | 43–60 | 4/4 | 48.00 | 0 |
| `assets/backing/BT04_80BPM.mid` | 80 | 80 | 192 | 43–59 | 4/4 | 48.00 | 0 |

## Hand assignment method

Hand labels come from named MusicXML parts first, then note staff numbers and treble (right) or bass (left) clefs. MIDI tracks explicitly named RH/LH/Right/Left are independent cross-checks; unnamed MIDI tracks do not override the score. The supplied Module 01–03 READMEs corroborate the stated hand use and technique. The four-page Russian PDF is an older RC1 guide: it supports the broader study plan and blues progression but has no hand label for every exercise. Exercise `m14-e05` is `both`: its source score names both right- and left-hand parts, with a notated left-hand pattern and an empty right-hand part reserved for manual improvisation.

## Limits

The audit compares symbolic note events and timing; it does not assess sound, musical phrasing, or whether the harmony is stylistically correct. Some MIDI files have no hand labels, so the score remains the primary evidence for those exercises. Swing is reported separately because the score uses even eighth-note notation while the MIDI encodes a performed 2:1 subdivision.
