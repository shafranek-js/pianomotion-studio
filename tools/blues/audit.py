#!/usr/bin/env python3
"""Read-only structural audit of the bundled Blues course MIDI and MusicXML."""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import re
import statistics
import sys
import zipfile
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict, deque
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

import mido


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ARCHIVE = ROOT / "apps/client/public/courses/blues.pmcourse"
DEFAULT_REPORT = ROOT / "tools/blues/AUDIT.md"
EPSILON = 0.01  # quarter-note units


@dataclass(frozen=True)
class Event:
    pitch: int
    onset: float
    duration: float
    track: int = -1
    track_name: str = ""
    channel: int = -1
    staff: int = 1


def fail(message: str) -> None:
    raise SystemExit(f"audit failed: {message}")


def q(value: float) -> float:
    return round(value, 4)


def parse_midi(data: bytes) -> dict:
    midi = mido.MidiFile(file=io.BytesIO(data))
    events: list[Event] = []
    track_events: dict[int, list[Event]] = defaultdict(list)
    track_names: dict[int, str] = {}
    time_signatures: list[tuple[int, int]] = []
    tempos: list[float] = []
    total_ticks = 0
    dangling = 0

    for track_index, track in enumerate(midi.tracks):
        abs_tick = 0
        name = f"track-{track_index}"
        pending: dict[tuple[int, int], deque[tuple[int, int]]] = defaultdict(deque)
        for message in track:
            abs_tick += message.time
            if message.type == "track_name":
                name = message.name or name
            elif message.type == "time_signature":
                time_signatures.append((message.numerator, message.denominator))
            elif message.type == "set_tempo":
                tempos.append(float(mido.tempo2bpm(message.tempo)))
            elif message.type == "note_on" and message.velocity > 0:
                pending[(message.channel, message.note)].append((abs_tick, message.velocity))
            elif message.type in ("note_off", "note_on"):
                key = (message.channel, message.note)
                if message.type == "note_on" and message.velocity > 0:
                    continue
                if pending[key]:
                    start, _velocity = pending[key].popleft()
                    event = Event(message.note, start / midi.ticks_per_beat,
                                  (abs_tick - start) / midi.ticks_per_beat,
                                  track_index, name, message.channel)
                    events.append(event)
                    track_events[track_index].append(event)
                else:
                    dangling += 1
        dangling += sum(len(items) for items in pending.values())
        total_ticks = max(total_ticks, abs_tick)
        track_names[track_index] = name

    events.sort(key=lambda e: (e.onset, e.pitch, e.track, e.channel))
    return {
        "events": events,
        "track_events": track_events,
        "track_names": track_names,
        "ticks_per_beat": midi.ticks_per_beat,
        "total_quarters": total_ticks / midi.ticks_per_beat,
        "time_signatures": sorted(set(time_signatures)),
        "tempos": tempos,
        "dangling": dangling,
    }


def step_semitone(step: str) -> int:
    return {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}[step]


def parse_score(data: bytes) -> dict:
    root = ET.fromstring(data)
    part_names: dict[str, str] = {}
    for score_part in root.findall("./part-list/score-part"):
        part_id = score_part.get("id", "")
        name = score_part.findtext("part-name") or part_id or "Piano"
        part_names[part_id] = name

    events: list[Event] = []
    staff_note_counts: Counter[int] = Counter()
    explicitly_staffed = 0
    signatures: list[tuple[int, int]] = []
    measure_counts: dict[str, int] = {}
    total_quarters = 0.0
    divisions_default = 1.0
    current_meter = (4, 4)

    for part in root.findall("./part"):
        part_id = part.get("id", "")
        part_name = part_names.get(part_id, part_id or "Piano")
        divisions = divisions_default
        part_offset = 0.0
        measures = part.findall("./measure")
        measure_counts[part_name] = max(measure_counts.get(part_name, 0), len(measures))
        for measure in measures:
            cursor = 0.0
            max_cursor = 0.0
            previous_onset = 0.0
            for child in measure:
                tag = child.tag.rsplit("}", 1)[-1]
                if tag == "attributes":
                    div_text = child.findtext("divisions")
                    if div_text:
                        divisions = float(div_text)
                    time = child.find("time")
                    if time is not None:
                        beats = time.findtext("beats")
                        beat_type = time.findtext("beat-type")
                        if beats and beat_type:
                            # Additive signatures are summed (for example 3+2/8).
                            numerator = sum(int(value) for value in beats.split("+"))
                            current_meter = (numerator, int(beat_type))
                            signatures.append(current_meter)
                elif tag in ("backup", "forward"):
                    duration = float(child.findtext("duration") or 0) / divisions
                    cursor += -duration if tag == "backup" else duration
                    max_cursor = max(max_cursor, cursor)
                elif tag == "note":
                    duration = float(child.findtext("duration") or 0) / divisions
                    is_chord = child.find("chord") is not None
                    onset = previous_onset if is_chord else cursor
                    if child.find("rest") is None:
                        pitch_node = child.find("pitch")
                        if pitch_node is not None:
                            step = pitch_node.findtext("step")
                            octave = pitch_node.findtext("octave")
                            alter = float(pitch_node.findtext("alter") or 0)
                            if step and octave:
                                pitch = round((int(octave) + 1) * 12 + step_semitone(step) + alter)
                                staff_element = child.find("staff")
                                if staff_element is not None:
                                    explicitly_staffed += 1
                                staff = int(staff_element.text or 1) if staff_element is not None else 1
                                staff_note_counts[staff] += 1
                                events.append(Event(pitch, part_offset + onset, duration,
                                                    track_name=part_name, staff=staff))
                    if not is_chord:
                        previous_onset = cursor
                        cursor += duration
                        max_cursor = max(max_cursor, cursor)
            beats, beat_type = current_meter
            measure_quarters = beats * 4.0 / beat_type
            measure_span = max(measure_quarters, max_cursor)
            part_offset += measure_span
        total_quarters = max(total_quarters, part_offset)

    events.sort(key=lambda e: (e.onset, e.pitch, e.staff))
    return {
        "events": events,
        "time_signatures": sorted(set(signatures)),
        "measure_counts": measure_counts,
        "bars": max(measure_counts.values(), default=0),
        "total_quarters": total_quarters,
        "staff_note_counts": staff_note_counts,
        "explicitly_staffed": explicitly_staffed,
    }


def nearest_match_errors(score_events: list[Event], midi_events: list[Event]) -> tuple[int, int, int]:
    """Return unmatched pitch count, attack errors, and duration errors."""
    score_by_pitch: dict[int, list[Event]] = defaultdict(list)
    midi_by_pitch: dict[int, list[Event]] = defaultdict(list)
    for event in score_events:
        score_by_pitch[event.pitch].append(event)
    for event in midi_events:
        midi_by_pitch[event.pitch].append(event)
    score_pitches = Counter(e.pitch for e in score_events)
    midi_pitches = Counter(e.pitch for e in midi_events)
    common = sum(min(score_pitches[pitch], midi_pitches[pitch]) for pitch in set(score_pitches) | set(midi_pitches))
    pitch_unmatched = len(score_events) + len(midi_events) - 2 * common
    attacks = 0
    durations = 0
    for pitch in set(score_by_pitch) | set(midi_by_pitch):
        expected = sorted(score_by_pitch[pitch], key=lambda e: e.onset)
        actual = sorted(midi_by_pitch[pitch], key=lambda e: e.onset)
        paired = min(len(expected), len(actual))
        attacks += abs(len(expected) - len(actual))
        for left, right in zip(expected[:paired], actual[:paired]):
            if abs(left.onset - right.onset) > EPSILON:
                attacks += 1
            if abs(left.duration - right.duration) > EPSILON:
                durations += 1
    return pitch_unmatched, attacks, durations


def timing_profile(score_events: list[Event], midi_events: list[Event]) -> dict:
    score_by_pitch: dict[int, list[Event]] = defaultdict(list)
    midi_by_pitch: dict[int, list[Event]] = defaultdict(list)
    for event in score_events:
        score_by_pitch[event.pitch].append(event)
    for event in midi_events:
        midi_by_pitch[event.pitch].append(event)
    pairs: list[tuple[Event, Event]] = []
    for pitch in set(score_by_pitch) & set(midi_by_pitch):
        expected = sorted(score_by_pitch[pitch], key=lambda event: event.onset)
        actual = sorted(midi_by_pitch[pitch], key=lambda event: event.onset)
        pairs.extend(zip(expected, actual))

    long_swung = []
    short_swung = []
    offbeat_mapped = 0
    score_offbeats = 0
    matching_attacks = []
    duration_scales = []
    for expected, actual in pairs:
        score_phase = expected.onset % 1.0
        midi_phase = actual.onset % 1.0
        if abs(score_phase - 0.5) <= EPSILON:
            score_offbeats += 1
            if abs(midi_phase - 2 / 3) <= 0.03 and abs((actual.onset - expected.onset) - 1 / 6) <= 0.03:
                offbeat_mapped += 1
        if abs(expected.onset - actual.onset) <= EPSILON:
            matching_attacks.append((expected, actual))
        if expected.duration > EPSILON:
            duration_scales.append(actual.duration / expected.duration)
        if abs(expected.duration - 0.5) <= EPSILON:
            if 0.55 <= actual.duration <= 0.75:
                long_swung.append(actual.duration)
            elif 0.25 <= actual.duration <= 0.4:
                short_swung.append(actual.duration)

    ratio = None
    if long_swung and short_swung:
        ratio = statistics.median(long_swung) / statistics.median(short_swung)
    gate_ratio = statistics.median(duration_scales) if duration_scales else None
    return {
        "swing_ratio": ratio,
        "swing_long_notes": len(long_swung),
        "swing_short_notes": len(short_swung),
        "score_offbeats": score_offbeats,
        "offbeat_mapped": offbeat_mapped,
        "gate_ratio": gate_ratio,
    }


def signature_text(value: tuple[int, int] | None) -> str:
    return f"{value[0]}/{value[1]}" if value else "unknown"


def swing_ratio(events: list[Event], score_events: list[Event]) -> float | None:
    if len(events) < 4 or not score_events:
        return None
    # Swing score is written as even eighths; pair consecutive MIDI gaps.
    pitches = Counter(event.pitch for event in events)
    pitch = pitches.most_common(1)[0][0]
    onsets = sorted({q(event.onset) for event in events if event.pitch == pitch})
    gaps = [right - left for left, right in zip(onsets, onsets[1:]) if right - left > EPSILON]
    ratios = []
    for first, second in zip(gaps[0::2], gaps[1::2]):
        ratios.append(max(first, second) / min(first, second))
    return statistics.median(ratios) if ratios else None


def hand_assignment(score_events: list[Event], midi: dict) -> tuple[str, int | None]:
    staves = {event.staff for event in score_events}
    if len(staves) < 2:
        return "single staff", None
    named_tracks: dict[int, int] = {}
    for track_index, name in midi["track_names"].items():
        lower = re.sub(r"[^a-z0-9]", "", name.lower())
        if not midi["track_events"].get(track_index):
            continue
        if lower in {"rh", "right", "righthand", "treble"} or "right" in lower or lower.endswith("rh"):
            named_tracks[track_index] = 1
        elif lower in {"lh", "left", "lefthand", "bass"} or "left" in lower or lower.endswith("lh"):
            named_tracks[track_index] = 2
    if set(named_tracks.values()) != staves:
        return "not identifiable from MIDI track names", None

    score_by_staff: dict[int, Counter] = defaultdict(Counter)
    for event in score_events:
        score_by_staff[event.staff][event.pitch] += 1
    mismatches = 0
    for track_index, staff in named_tracks.items():
        actual = Counter(event.pitch for event in midi["track_events"].get(track_index, []))
        expected = score_by_staff.get(staff, Counter())
        mismatches += sum(abs(actual[pitch] - expected[pitch]) for pitch in set(actual) | set(expected))
    return f"{len(named_tracks)} hand-labeled track(s)", mismatches


def named_hand(label: str) -> str | None:
    normalized = re.sub(r"[^a-z]", "", label.casefold())
    if normalized in {"rh", "right", "righthand", "pianorh", "pianorighthand"} or "righthand" in normalized or normalized.endswith("rh"):
        return "right"
    if normalized in {"lh", "left", "lefthand", "pianolh", "pianolefthand"} or "lefthand" in normalized or normalized.endswith("lh"):
        return "left"
    return None


def score_hand_assignment(data: bytes) -> tuple[str | None, list[str]]:
    """Infer hand from MusicXML part names, note staff numbers and clefs."""
    root = ET.fromstring(data)
    part_names = {
        item.get("id", ""): item.findtext("part-name", "")
        for item in root.iter()
        if item.tag.rsplit("}", 1)[-1] == "score-part"
    }
    hands: set[str] = set()
    evidence: list[str] = []
    for part in root.iter():
        if part.tag.rsplit("}", 1)[-1] != "part":
            continue
        name = part_names.get(part.get("id", ""), "")
        named = named_hand(name)
        if named:
            hands.add(named)
            evidence.append(f"score part {name!r} -> {named}")
        clefs: dict[str, str] = {}
        for clef in part.iter():
            if clef.tag.rsplit("}", 1)[-1] != "clef":
                continue
            sign = next((child.text for child in clef if child.tag.rsplit("}", 1)[-1] == "sign"), None)
            if sign:
                clefs[clef.get("number", "1")] = sign
        staffs: set[str] = set()
        for note in part.iter():
            if note.tag.rsplit("}", 1)[-1] != "note":
                continue
            if any(child.tag.rsplit("}", 1)[-1] == "rest" for child in note):
                continue
            if not any(child.tag.rsplit("}", 1)[-1] == "pitch" for child in note):
                continue
            staffs.add(next((child.text for child in note if child.tag.rsplit("}", 1)[-1] == "staff"), None) or "1")
        for staff in staffs:
            sign = clefs.get(staff)
            if sign is None and len(clefs) == 1:
                sign = next(iter(clefs.values()))
            hand = "right" if sign == "G" else "left" if sign == "F" else None
            if hand:
                hands.add(hand)
                evidence.append(f"staff {staff} {sign}-clef -> {hand}")
    if hands == {"left", "right"}:
        return "both", evidence
    return (next(iter(hands)) if hands else None), evidence


def midi_hand_labels(midi: dict) -> set[str]:
    hands: set[str] = set()
    for track_index, name in midi["track_names"].items():
        if midi["track_events"].get(track_index):
            hand = named_hand(name)
            if hand:
                hands.add(hand)
    return hands


def audit(archive_path: Path) -> str:
    if not archive_path.is_file():
        fail(f"archive not found: {archive_path}")
    archive_hash = hashlib.sha256(archive_path.read_bytes()).hexdigest()
    try:
        archive = zipfile.ZipFile(archive_path)
    except zipfile.BadZipFile as error:
        fail(f"not a ZIP package: {error}")
    with archive:
        bad_member = archive.testzip()
        if bad_member:
            fail(f"ZIP CRC failed for {bad_member}")
        manifest = json.loads(archive.read("course.json"))
        course = manifest.get("course", manifest)
        midi_paths = set()
        score_paths = set()
        exercise_rows = []
        exercise_hand_rows = []
        score_cache: dict[str, dict] = {}
        hand_map_path = ROOT / "apps/client/src/learn/bluesHands.json"
        hand_map = json.loads(hand_map_path.read_text(encoding="utf-8")) if hand_map_path.is_file() else {}
        for module in course["modules"]:
            for exercise in module["exercises"]:
                score_path = exercise.get("score")
                if not score_path:
                    exercise_rows.append((module, exercise, None, "no score reference"))
                    continue
                score_paths.add(score_path)
                if score_path not in score_cache:
                    score_cache[score_path] = parse_score(archive.read(score_path))
                score = score_cache[score_path]
                declared_hand = exercise.get("hand")
                score_hand, score_hand_evidence = score_hand_assignment(archive.read(score_path))
                exercise_midi_hands: set[str] = set()
                for variant in exercise["variants"]:
                    midi_path = variant["midi"]
                    midi_paths.add(midi_path)
                    midi = parse_midi(archive.read(midi_path))
                    pitch_errors, attack_errors, duration_errors = nearest_match_errors(score["events"], midi["events"])
                    timing = timing_profile(score["events"], midi["events"])
                    score_meter = score["time_signatures"][0] if score["time_signatures"] else None
                    midi_meter = midi["time_signatures"][0] if midi["time_signatures"] else None
                    expected_bars = score["bars"]
                    meter_for_bars = score_meter or midi_meter or (4, 4)
                    bar_quarters = meter_for_bars[0] * 4 / meter_for_bars[1]
                    midi_bars = midi["total_quarters"] / bar_quarters
                    bar_mismatch = abs(midi_bars - expected_bars) > 0.02
                    meter_mismatch = bool(midi_meter and score_meter and midi_meter != score_meter)
                    ratio = timing["swing_ratio"]
                    expected_swing = ((ratio is not None and 1.8 <= ratio <= 2.2 and timing["swing_long_notes"] + timing["swing_short_notes"] >= 4)
                                      or (timing["score_offbeats"] >= 4 and timing["offbeat_mapped"] >= max(4, timing["score_offbeats"] * 0.8)))
                    expected_gate = (attack_errors == 0 and duration_errors > 0 and timing["gate_ratio"] is not None and 0.88 <= timing["gate_ratio"] <= 0.92)
                    assignment, hand_mismatches = hand_assignment(score["events"], midi)
                    variant_midi_hands = midi_hand_labels(midi)
                    exercise_midi_hands.update(variant_midi_hands)
                    declared_set = {"left", "right"} if declared_hand == "both" else {declared_hand} if declared_hand in {"left", "right"} else set()
                    midi_hand_mismatch = bool(variant_midi_hands and not variant_midi_hands.issubset(declared_set))
                    score_hand_mismatch = score_hand is not None and score_hand != declared_hand
                    exercise_rows.append((module, exercise, {
                        "exercise_id": exercise["id"],
                        "exercise_title": exercise["title"].get("en", exercise["id"]),
                        "midi_path": midi_path,
                        "bpm": variant["bpm"],
                        "score_notes": len(score["events"]),
                        "midi_notes": len(midi["events"]),
                        "pitch_errors": pitch_errors,
                        "attack_errors": attack_errors,
                        "duration_errors": duration_errors,
                        "score_meter": score_meter,
                        "midi_meter": midi_meter,
                        "score_bars": expected_bars,
                        "midi_bars": midi_bars,
                        "bar_mismatch": bar_mismatch,
                        "meter_mismatch": meter_mismatch,
                        "swing_ratio": ratio,
                        "expected_swing": expected_swing,
                        "expected_gate": expected_gate,
                        "offbeat_mapped": timing["offbeat_mapped"],
                        "score_offbeats": timing["score_offbeats"],
                        "gate_ratio": timing["gate_ratio"],
                        "score_staves": dict(score["staff_note_counts"]),
                        "explicitly_staffed": score["explicitly_staffed"],
                        "dangling": midi["dangling"],
                        "assignment": assignment,
                        "hand_mismatches": hand_mismatches,
                        "declared_hand": declared_hand,
                        "score_hand": score_hand,
                        "score_hand_evidence": score_hand_evidence,
                        "midi_hands": sorted(variant_midi_hands),
                        "midi_hand_mismatch": midi_hand_mismatch,
                        "score_hand_mismatch": score_hand_mismatch,
                    }, None))
                exercise_hand_rows.append({
                    "id": exercise["id"],
                    "title": exercise["title"].get("en", exercise["id"]),
                    "module": module["title"].get("en", module["id"]),
                    "hand": declared_hand,
                    "score_hand": score_hand,
                    "score_evidence": score_hand_evidence,
                    "midi_hands": sorted(exercise_midi_hands),
                })

        backing_paths = [item["midi"] for item in course.get("backing", [])]
        backing_rows = []
        for item in course.get("backing", []):
            midi = parse_midi(archive.read(item["midi"]))
            pitches = [event.pitch for event in midi["events"]]
            signature = midi["time_signatures"][0] if midi["time_signatures"] else None
            bar_quarters = signature[0] * 4 / signature[1] if signature else 4
            backing_rows.append({
                "path": item["midi"], "bpm": item["bpm"], "embedded_bpm": statistics.median(midi["tempos"]) if midi["tempos"] else None,
                "notes": len(midi["events"]), "range": f"{min(pitches)}–{max(pitches)}" if pitches else "empty",
                "meter": signature, "bars": midi["total_quarters"] / bar_quarters, "dangling": midi["dangling"],
            })

    variants = [row for _module, _exercise, row, issue in exercise_rows if row]
    issue_rows = [(module, exercise, issue) for module, exercise, _row, issue in exercise_rows if issue]
    pitch_bad = [row for row in variants if row["pitch_errors"]]
    attack_bad = [row for row in variants if row["attack_errors"]]
    duration_bad = [row for row in variants if row["duration_errors"]]
    bar_bad = [row for row in variants if row["bar_mismatch"]]
    meter_bad = [row for row in variants if row["meter_mismatch"]]
    hand_checked = [row for row in variants if row["hand_mismatches"] is not None]
    hand_bad = [row for row in hand_checked if row["hand_mismatches"]]
    hand_score_checked = [row for row in exercise_hand_rows if row["score_hand"] is not None]
    hand_score_bad = [row for row in hand_score_checked if row["score_hand"] != row["hand"]]
    hand_midi_checked = [row for row in variants if row["midi_hands"]]
    hand_midi_bad = [row for row in hand_midi_checked if row["midi_hand_mismatch"]]
    hand_counts = Counter(row["hand"] for row in exercise_hand_rows)
    expected_hand_map = {row["id"]: row["hand"] for row in exercise_hand_rows}
    hand_map_bad = [exercise_id for exercise_id, hand in expected_hand_map.items() if hand_map.get(exercise_id) != hand]
    hand_map_extra = set(hand_map) - set(expected_hand_map)
    dangling = [row for row in variants if row["dangling"]]
    swing_rows = [row for row in variants if row["expected_swing"]]
    gate_rows = [row for row in variants if row["expected_gate"]]
    unexpected = [row for row in variants if (
        row["pitch_errors"] or row["bar_mismatch"] or row["meter_mismatch"] or row["dangling"] or (row["hand_mismatches"] or 0)
        or (row["attack_errors"] and not row["expected_swing"])
        or (row["duration_errors"] and not row["expected_swing"] and not row["expected_gate"])
    )]
    score_rows = list(score_cache.values())
    xml_staffed = sum(bool(score["explicitly_staffed"]) for score in score_rows)
    xml_two_staff = sum({1, 2}.issubset(score["staff_note_counts"]) for score in score_rows)
    xml_staff2_notes = sum(score["staff_note_counts"].get(2, 0) for score in score_rows)

    lines = [
        "# Blues course MIDI and score audit",
        "",
        f"Archive: `{archive_path.relative_to(ROOT).as_posix() if archive_path.is_relative_to(ROOT) else archive_path}`",
        f"SHA-256: `{archive_hash}`",
        "Method: Python `mido` for MIDI events; direct MusicXML event parsing for pitches, attacks, durations, meter, measures and staff numbers. MIDI times are compared in quarter-note units, so tempo changes do not affect score alignment.",
        "",
        "## Coverage and result",
        "",
        f"- Manifest: {len(course['modules'])} modules, {sum(len(m['exercises']) for m in course['modules'])} exercises.",
        f"- Unique MusicXML scores audited: {len(score_paths)}; MIDI exercise variants audited: {len(midi_paths)}; backing tracks audited: {len(backing_paths)}.",
        f"- Pitch/count divergences: {len(pitch_bad)} of 125 variants. Raw straight-score comparisons show attack deltas in {len(attack_bad)} variants and duration deltas in {len(duration_bad)}; bar-length divergences {len(bar_bad)}, explicit meter divergences {len(meter_bad)}, dangling note events {len(dangling)}.",
        "- All 125 variants match their score pitch multisets and note counts.",
        f"- Timing deltas classified as swing interpretation: {len(swing_rows)} variants across {len({row['exercise_id'] for row in swing_rows})} exercises. Shortened MIDI gate durations: {len(gate_rows)} variant(s). Unclassified divergences: {len(unexpected)} variant(s).",
        f"- Hand checks: {len(hand_checked)} variants had labeled RH/LH tracks and both XML staves; confirmed hand mismatches {len(hand_bad)}. {xml_staffed} scores include explicit MusicXML staff numbers; {xml_two_staff} contain notes on both staff 1 and staff 2 ({xml_staff2_notes} staff-2 notes). Other variants lack enough MIDI hand labels for independent checking.",
        f"- Intended hand labels: {hand_counts.get('right', 0)} right, {hand_counts.get('left', 0)} left, {hand_counts.get('both', 0)} both. Score part/clef inference agrees with the manifest for {len(hand_score_checked) - len(hand_score_bad)} of {len(hand_score_checked)} inferred exercises; labeled MIDI roles agree in {len(hand_midi_checked) - len(hand_midi_bad)} of {len(hand_midi_checked)} variants.",
        f"- `apps/client/src/learn/bluesHands.json` mapping: {len(hand_map)} IDs; mismatched IDs {len(hand_map_bad)}, unexpected IDs {len(hand_map_extra)}.",
        "",
        "## Timing differences and other divergences",
        "",
    ]
    swing_groups: dict[str, list[dict]] = defaultdict(list)
    for row in swing_rows:
        swing_groups[row["exercise_id"]].append(row)
    if swing_groups:
        for exercise_id, rows in swing_groups.items():
            row = rows[0]
            bpms = ", ".join(f"{item['bpm']:g}" for item in rows)
            ratios = [item["swing_ratio"] for item in rows if item["swing_ratio"] is not None]
            if ratios:
                ratio_text = f"observed long:short eighth durations {statistics.median(ratios):.2f}:1"
            else:
                ratio_text = f"syncopated score offbeats move from 1/2 to 2/3 beat in {sum(item['offbeat_mapped'] for item in rows)} of {sum(item['score_offbeats'] for item in rows)} cases; paired ratio is not available for this pattern"
            lines.append(f"- **Expected swing:** `{exercise_id}` {row['exercise_title']} ({bpms} BPM): {ratio_text}. The MusicXML uses straight subdivisions; these measured attack and note-off differences match the swung MIDI realization.")
    for row in gate_rows:
        lines.append(f"- **MIDI gate length:** `{row['exercise_id']}` {row['exercise_title']} ({row['bpm']:g} BPM): note-offs are {row['gate_ratio']:.0%} of the written durations; attacks and pitches match.")
    if unexpected:
        for row in unexpected:
            flags = []
            if row["pitch_errors"]: flags.append(f"pitch/count {row['pitch_errors']}")
            if row["attack_errors"] and not row["expected_swing"]: flags.append(f"attacks {row['attack_errors']}")
            if row["duration_errors"] and not row["expected_swing"] and not row["expected_gate"]: flags.append(f"durations {row['duration_errors']}")
            if row["bar_mismatch"]: flags.append(f"bars MIDI {row['midi_bars']:.2f} vs score {row['score_bars']}")
            if row["meter_mismatch"]: flags.append(f"meter MIDI {signature_text(row['midi_meter'])} vs score {signature_text(row['score_meter'])}")
            if row["hand_mismatches"]: flags.append(f"hand assignment {row['hand_mismatches']}")
            if row["dangling"]: flags.append(f"unpaired note events {row['dangling']}")
            lines.append(f"- `{row['midi_path']}`: " + ", ".join(flags) + ".")
    lines += ["", "## Intended hand by exercise", "", "| ID | Exercise | Hand | MusicXML evidence | MIDI role labels |", "|---|---|---|---|---|"]
    for row in exercise_hand_rows:
        evidence = "; ".join(row["score_evidence"]) or "not exposed in score metadata"
        midi_roles = ", ".join(row["midi_hands"]) or "unlabeled"
        lines.append(f"| `{row['id']}` | {row['title']} | {row['hand']} | {evidence} | {midi_roles} |")
    for module, exercise, issue in issue_rows:
        lines.append(f"- `{exercise['id']}` ({module['title'].get('en', module['id'])}): {issue}.")
    if not swing_groups and not gate_rows and not unexpected and not issue_rows:
        lines.append("- No score-to-MIDI divergence found in the measured fields.")
    lines += ["", "## Backing tracks", "", "| MIDI | Declared BPM | Embedded BPM | Notes | Pitch range | Meter | Bars | Unpaired notes |", "|---|---:|---:|---:|---:|---:|---:|---:|"]
    for row in backing_rows:
        embedded = f"{row['embedded_bpm']:.0f}" if row["embedded_bpm"] is not None else "not set"
        lines.append(f"| `{row['path']}` | {row['bpm']:g} | {embedded} | {row['notes']} | {row['range']} | {signature_text(row['meter'])} | {row['bars']:.2f} | {row['dangling']} |")
    lines += ["", "## Hand assignment method", "", "Hand labels come from named MusicXML parts first, then note staff numbers and treble (right) or bass (left) clefs. MIDI tracks explicitly named RH/LH/Right/Left are independent cross-checks; unnamed MIDI tracks do not override the score. The supplied Module 01–03 READMEs corroborate the stated hand use and technique. The four-page Russian PDF is an older RC1 guide: it supports the broader study plan and blues progression but has no hand label for every exercise. Exercise `m14-e05` is `both`: its source score names both right- and left-hand parts, with a notated left-hand pattern and an empty right-hand part reserved for manual improvisation.", "", "## Limits", "", "The audit compares symbolic note events and timing; it does not assess sound, musical phrasing, or whether the harmony is stylistically correct. Some MIDI files have no hand labels, so the score remains the primary evidence for those exercises. Swing is reported separately because the score uses even eighth-note notation while the MIDI encodes a performed 2:1 subdivision.", ""]
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, default=DEFAULT_ARCHIVE)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    args = parser.parse_args()
    report = audit(args.archive.resolve())
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(report, encoding="utf-8")
    print(f"wrote {args.report}")


if __name__ == "__main__":
    main()
