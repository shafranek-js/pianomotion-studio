/* eslint-disable react-refresh/only-export-components -- this module exports the player shortcut contract too. */
import { useEffect, useState } from "react";
import "./midi-shortcuts.css";

export const LESSON_SHORTCUT_COMMANDS = [
  "restart",
  "listen",
  "practice",
  "flow",
  "assess",
  "slower",
  "faster",
  "next",
] as const;

export type LessonShortcutCommand = (typeof LESSON_SHORTCUT_COMMANDS)[number];
export type ShortcutKeyboardPreset = 49 | 61 | 76 | 88;
export type ShortcutPedalController = 64 | 66 | 67;

export interface LessonShortcutSettings {
  enabled: boolean;
  preset: ShortcutKeyboardPreset;
  mappings: Record<LessonShortcutCommand, number>;
  pedalEnabled: boolean;
  pedalController: ShortcutPedalController;
  pedalCommand: LessonShortcutCommand;
}

export interface LessonShortcutConflicts {
  notePitches: number[];
  duplicatePitches: number[];
  pedal: boolean;
}

export const LEARN_MIDI_SHORTCUTS_SETTINGS_EVENT =
  "learn-midi-shortcuts-settings";
export const LEARN_MIDI_SHORTCUTS_CONFLICTS_EVENT =
  "learn-midi-shortcuts-conflicts";
export const LESSON_SHORTCUTS_STORAGE_KEY =
  "pianomotion:learn-midi-shortcuts:v1";

const pitchNames = [
  "C",
  "C♯",
  "D",
  "D♯",
  "E",
  "F",
  "F♯",
  "G",
  "G♯",
  "A",
  "A♯",
  "B",
] as const;

const commands = LESSON_SHORTCUT_COMMANDS;

const presetMappings: Record<ShortcutKeyboardPreset, LessonShortcutSettings["mappings"]> = {
  49: {
    restart: 36,
    listen: 38,
    practice: 40,
    flow: 39,
    assess: 41,
    slower: 81,
    faster: 83,
    next: 84,
  },
  61: {
    restart: 36,
    listen: 38,
    practice: 40,
    flow: 39,
    assess: 41,
    slower: 93,
    faster: 95,
    next: 96,
  },
  76: {
    restart: 28,
    listen: 30,
    practice: 31,
    flow: 32,
    assess: 33,
    slower: 100,
    faster: 101,
    next: 103,
  },
  88: {
    restart: 21,
    listen: 23,
    practice: 24,
    flow: 25,
    assess: 26,
    slower: 105,
    faster: 107,
    next: 108,
  },
};

const defaultSettings = (): LessonShortcutSettings => ({
  enabled: false,
  preset: 88,
  mappings: { ...presetMappings[88] },
  pedalEnabled: false,
  pedalController: 64,
  pedalCommand: "next",
});

const isCommand = (value: unknown): value is LessonShortcutCommand =>
  typeof value === "string" && (commands as readonly string[]).includes(value);

const isPreset = (value: unknown): value is ShortcutKeyboardPreset =>
  value === 49 || value === 61 || value === 76 || value === 88;

const isPedalController = (value: unknown): value is ShortcutPedalController =>
  value === 64 || value === 66 || value === 67;

function sanitizeSettings(value: unknown): LessonShortcutSettings {
  const fallback = defaultSettings();
  if (!value || typeof value !== "object" || Array.isArray(value)) return fallback;
  const record = value as Record<string, unknown>;
  const preset = isPreset(record.preset) ? record.preset : fallback.preset;
  const sourceMappings =
    record.mappings && typeof record.mappings === "object" && !Array.isArray(record.mappings)
      ? (record.mappings as Record<string, unknown>)
      : {};
  const mappings = { ...presetMappings[preset] };
  for (const command of commands) {
    const pitch = sourceMappings[command];
    if (typeof pitch === "number" && Number.isInteger(pitch) && pitch >= 0 && pitch <= 127) {
      mappings[command] = pitch;
    }
  }
  return {
    enabled: record.enabled === true,
    preset,
    mappings,
    pedalEnabled: record.pedalEnabled === true,
    pedalController: isPedalController(record.pedalController)
      ? record.pedalController
      : fallback.pedalController,
    pedalCommand: isCommand(record.pedalCommand) ? record.pedalCommand : fallback.pedalCommand,
  };
}

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function loadLessonShortcutSettings(): LessonShortcutSettings {
  try {
    const raw = storage()?.getItem(LESSON_SHORTCUTS_STORAGE_KEY);
    return raw ? sanitizeSettings(JSON.parse(raw) as unknown) : defaultSettings();
  } catch {
    return defaultSettings();
  }
}

function saveLessonShortcutSettings(settings: LessonShortcutSettings): void {
  try {
    storage()?.setItem(LESSON_SHORTCUTS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Shortcut preferences are best-effort in restricted browser contexts.
  }
}

function publishSettings(settings: LessonShortcutSettings): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<LessonShortcutSettings>(LEARN_MIDI_SHORTCUTS_SETTINGS_EVENT, {
        detail: settings,
      }),
    );
  }
}

function publishConflicts(conflicts: LessonShortcutConflicts): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<LessonShortcutConflicts>(LEARN_MIDI_SHORTCUTS_CONFLICTS_EVENT, {
        detail: conflicts,
      }),
    );
  }
}

export function midiPitchName(pitch: number): string {
  if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) return String(pitch);
  return `${pitchNames[pitch % 12]}${Math.floor(pitch / 12) - 1}`;
}

export function createLessonShortcuts(
  pitches: number[],
  pedalUsed: boolean,
  send: (command: LessonShortcutCommand) => void,
): {
  note: (pitch: number, down: boolean) => boolean;
  pedal: (cc: number, value: number) => boolean;
  dispose: () => void;
} {
  let settings = loadLessonShortcutSettings();
  const lessonPitches = new Set(
    pitches.filter((pitch) => Number.isInteger(pitch) && pitch >= 0 && pitch <= 127),
  );
  const heldNotes = new Set<number>();
  const heldPedals = new Set<number>();

  const conflicts = (): LessonShortcutConflicts => {
    const mappedPitches = commands.map((command) => settings.mappings[command]);
    const duplicates = new Set<number>();
    for (const pitch of mappedPitches) {
      if (mappedPitches.filter((candidate) => candidate === pitch).length > 1) {
        duplicates.add(pitch);
      }
    }
    return {
      notePitches: [...new Set(mappedPitches.filter((pitch) => lessonPitches.has(pitch)))].sort(
        (a, b) => a - b,
      ),
      duplicatePitches: [...duplicates].sort((a, b) => a - b),
      pedal: settings.pedalEnabled && pedalUsed,
    };
  };
  const updateSettings = (event: Event) => {
    settings = sanitizeSettings(
      (event as CustomEvent<LessonShortcutSettings>).detail,
    );
    publishConflicts(conflicts());
  };

  if (typeof window !== "undefined") {
    window.addEventListener(LEARN_MIDI_SHORTCUTS_SETTINGS_EVENT, updateSettings);
  }
  publishConflicts(conflicts());

  return {
    note(pitch, down) {
      if (!Number.isInteger(pitch) || pitch < 0 || pitch > 127) return false;
      if (!down) {
        return heldNotes.delete(pitch);
      }
      if (heldNotes.has(pitch)) return true;
      if (!settings.enabled || lessonPitches.has(pitch)) return false;
      const matches = commands.filter((candidate) => settings.mappings[candidate] === pitch);
      if (matches.length !== 1) return false;
      const [command] = matches;
      if (!command) return false;
      heldNotes.add(pitch);
      send(command);
      return true;
    },
    pedal(cc, value) {
      if (!Number.isInteger(cc) || !Number.isFinite(value)) return false;
      if (heldPedals.has(cc)) {
        if (value < 64) heldPedals.delete(cc);
        return true;
      }
      if (
        !settings.enabled ||
        !settings.pedalEnabled ||
        pedalUsed ||
        cc !== settings.pedalController
      )
        return false;
      if (value >= 64) {
        heldPedals.add(cc);
        send(settings.pedalCommand);
      }
      return true;
    },
    dispose() {
      if (typeof window !== "undefined") {
        window.removeEventListener(LEARN_MIDI_SHORTCUTS_SETTINGS_EVENT, updateSettings);
      }
      heldNotes.clear();
      heldPedals.clear();
    },
  };
}

type Labels = {
  title: string;
  enabled: string;
  active: string;
  inactive: string;
  keyboard: string;
  key: Record<LessonShortcutCommand, string>;
  pedalEnabled: string;
  pedal: string;
  pedalCommand: string;
  noLesson: string;
  noConflicts: string;
  noteConflict: string;
  duplicateConflict: string;
  pedalConflict: string;
};

const localized: Record<string, Labels> = {
  en: {
    title: "MIDI shortcuts",
    enabled: "Enable MIDI shortcuts",
    active: "Enabled",
    inactive: "Disabled",
    keyboard: "Keyboard size",
    key: { restart: "Restart lesson", listen: "Listen", practice: "Wait", flow: "Flow", assess: "Perform", slower: "Slower", faster: "Faster", next: "Next lesson" },
    pedalEnabled: "Use a pedal shortcut",
    pedal: "Pedal controller",
    pedalCommand: "Pedal command",
    noLesson: "Open a lesson to check shortcut conflicts.",
    noConflicts: "No conflicts with this lesson.",
    noteConflict: "These shortcut keys are used by lesson notes and will play as notes:",
    duplicateConflict: "Multiple commands share these keys:",
    pedalConflict: "This lesson uses the pedal, so the pedal shortcut is inactive.",
  },
  cs: {
    title: "MIDI zkratky",
    enabled: "Zapnout MIDI zkratky",
    active: "Zapnuto",
    inactive: "Vypnuto",
    keyboard: "Rozsah klaviatury",
    key: { restart: "Restartovat lekci", listen: "Poslechnout", practice: "Čekání", flow: "Plynule", assess: "Provedení", slower: "Zpomalit", faster: "Zrychlit", next: "Další lekce" },
    pedalEnabled: "Použít zkratku pedálem",
    pedal: "Pedálový kontrolér",
    pedalCommand: "Příkaz pedálu",
    noLesson: "Konflikty zkratek ověříte po otevření lekce.",
    noConflicts: "S touto lekcí nejsou zkratky v konfliktu.",
    noteConflict: "Tyto klávesy hrají noty lekce, proto zůstanou notami:",
    duplicateConflict: "Tyto klávesy mají přiřazeno více příkazů:",
    pedalConflict: "Lekce používá pedál, zkratka pedálu je proto neaktivní.",
  },
  uk: {
    title: "MIDI-комбінації",
    enabled: "Увімкнути MIDI-комбінації",
    active: "Увімкнено",
    inactive: "Вимкнено",
    keyboard: "Розмір клавіатури",
    key: { restart: "Перезапустити урок", listen: "Прослухати", practice: "Очікування", flow: "Потік", assess: "Виконання", slower: "Повільніше", faster: "Швидше", next: "Наступний урок" },
    pedalEnabled: "Використовувати педаль",
    pedal: "Контролер педалі",
    pedalCommand: "Команда педалі",
    noLesson: "Відкрийте урок, щоб перевірити конфлікти комбінацій.",
    noConflicts: "Конфліктів із цим уроком немає.",
    noteConflict: "Ці клавіші використовуються в нотах уроку й залишаться нотами:",
    duplicateConflict: "Для цих клавіш призначено кілька команд:",
    pedalConflict: "Урок використовує педаль, тому комбінація педалі неактивна.",
  },
  de: {
    title: "MIDI-Kürzel",
    enabled: "MIDI-Kürzel aktivieren",
    active: "Aktiviert",
    inactive: "Deaktiviert",
    keyboard: "Tastaturgröße",
    key: { restart: "Lektion neu starten", listen: "Anhören", practice: "Warten", flow: "Flow", assess: "Spielen", slower: "Langsamer", faster: "Schneller", next: "Nächste Lektion" },
    pedalEnabled: "Pedalkürzel verwenden",
    pedal: "Pedal-Controller",
    pedalCommand: "Pedalbefehl",
    noLesson: "Öffne eine Lektion, um Konflikte zu prüfen.",
    noConflicts: "Keine Konflikte mit dieser Lektion.",
    noteConflict: "Diese Tasten werden für Noten verwendet und bleiben Noten:",
    duplicateConflict: "Diesen Tasten sind mehrere Befehle zugeordnet:",
    pedalConflict: "Diese Lektion verwendet das Pedal; das Pedalkürzel ist inaktiv.",
  },
  es: {
    title: "Atajos MIDI",
    enabled: "Activar atajos MIDI",
    active: "Activados",
    inactive: "Desactivados",
    keyboard: "Tamaño del teclado",
    key: { restart: "Reiniciar lección", listen: "Escuchar", practice: "Espera", flow: "Flujo", assess: "Interpretación", slower: "Más lento", faster: "Más rápido", next: "Siguiente lección" },
    pedalEnabled: "Usar un atajo de pedal",
    pedal: "Controlador del pedal",
    pedalCommand: "Comando del pedal",
    noLesson: "Abre una lección para comprobar conflictos.",
    noConflicts: "No hay conflictos con esta lección.",
    noteConflict: "Estas teclas pertenecen a notas de la lección y seguirán sonando como notas:",
    duplicateConflict: "Varias acciones comparten estas teclas:",
    pedalConflict: "La lección usa el pedal; el atajo de pedal está inactivo.",
  },
  it: {
    title: "Scorciatoie MIDI",
    enabled: "Attiva le scorciatoie MIDI",
    active: "Attive",
    inactive: "Disattive",
    keyboard: "Dimensione della tastiera",
    key: { restart: "Riavvia lezione", listen: "Ascolta", practice: "Attesa", flow: "Flow", assess: "Esecuzione", slower: "Più lento", faster: "Più veloce", next: "Lezione successiva" },
    pedalEnabled: "Usa una scorciatoia con il pedale",
    pedal: "Controllo pedale",
    pedalCommand: "Comando del pedale",
    noLesson: "Apri una lezione per controllare i conflitti.",
    noConflicts: "Nessun conflitto con questa lezione.",
    noteConflict: "Questi tasti sono note della lezione e continueranno a suonare come note:",
    duplicateConflict: "Più comandi usano questi tasti:",
    pedalConflict: "La lezione usa il pedale, quindi la scorciatoia è inattiva.",
  },
  ru: {
    title: "MIDI-сочетания",
    enabled: "Включить MIDI-сочетания",
    active: "Включены",
    inactive: "Выключены",
    keyboard: "Размер клавиатуры",
    key: { restart: "Начать урок заново", listen: "Прослушать", practice: "Ожидание", flow: "Поток", assess: "Исполнение", slower: "Медленнее", faster: "Быстрее", next: "Следующий урок" },
    pedalEnabled: "Использовать педаль для команды",
    pedal: "Контроллер педали",
    pedalCommand: "Команда педали",
    noLesson: "Откройте урок, чтобы проверить конфликты сочетаний.",
    noConflicts: "Конфликтов с этим уроком нет.",
    noteConflict: "Эти клавиши используются в нотах урока и останутся нотами:",
    duplicateConflict: "Для этих клавиш назначено несколько команд:",
    pedalConflict: "Урок использует педаль, поэтому команда педали отключена.",
  },
};

const formatPitchList = (pitches: number[]) =>
  pitches.map(midiPitchName).join(", ");

export function MidiShortcuts({ lang }: { lang: string }) {
  const text = localized[lang] ?? localized.en;
  const [settings, setSettings] = useState(loadLessonShortcutSettings);
  const [conflicts, setConflicts] = useState<LessonShortcutConflicts | null>(null);

  useEffect(() => {
    const onConflicts = (event: Event) => {
      setConflicts((event as CustomEvent<LessonShortcutConflicts>).detail);
    };
    window.addEventListener(LEARN_MIDI_SHORTCUTS_CONFLICTS_EVENT, onConflicts);
    return () => window.removeEventListener(LEARN_MIDI_SHORTCUTS_CONFLICTS_EVENT, onConflicts);
  }, []);

  useEffect(() => {
    saveLessonShortcutSettings(settings);
    publishSettings(settings);
  }, [settings]);

  const update = (patch: Partial<LessonShortcutSettings>) =>
    setSettings((current) => ({ ...current, ...patch }));
  const mapKey = (command: LessonShortcutCommand, pitch: number) =>
    setSettings((current) => ({
      ...current,
      mappings: { ...current.mappings, [command]: pitch },
    }));
  const changePreset = (preset: ShortcutKeyboardPreset) =>
    setSettings((current) => ({ ...current, preset, mappings: { ...presetMappings[preset] } }));

  return (
    <details className="learn-midi-shortcuts" lang={lang}>
      <summary>
        {text.title}
        <small>{settings.enabled ? text.active : text.inactive}</small>
      </summary>
      <div className="learn-midi-shortcuts__body">
        <label className="learn-midi-shortcuts__toggle">
          <input
            name="midi-shortcuts-enabled"
            type="checkbox"
            aria-label={text.enabled}
            checked={settings.enabled}
            onChange={(event) => update({ enabled: event.currentTarget.checked })}
          />
          <span>{text.enabled}</span>
        </label>
        <label className="learn-midi-shortcuts__field">
          <span>{text.keyboard}</span>
          <select
            name="midi-shortcut-keyboard-size"
            data-testid="midi-shortcut-keyboard-size"
            value={settings.preset}
            onChange={(event) => changePreset(Number(event.currentTarget.value) as ShortcutKeyboardPreset)}
          >
            {[49, 61, 76, 88].map((size) => (
              <option key={size} value={size}>{size}</option>
            ))}
          </select>
        </label>
        <div className="learn-midi-shortcuts__mapping">
          {commands.map((command) => (
            <label key={command} className="learn-midi-shortcuts__field">
              <span>{text.key[command]}</span>
              <select
                name={`midi-shortcut-${command}`}
                data-testid={`midi-shortcut-${command}`}
                value={settings.mappings[command]}
                onChange={(event) => mapKey(command, Number(event.currentTarget.value))}
              >
                {Array.from({ length: 128 }, (_, pitch) => (
                  <option
                    key={pitch}
                    value={pitch}
                    disabled={commands.some(
                      (other) => other !== command && settings.mappings[other] === pitch,
                    )}
                  >
                    {midiPitchName(pitch)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <label className="learn-midi-shortcuts__toggle">
          <input
            name="midi-shortcut-pedal-enabled"
            type="checkbox"
            aria-label={text.pedalEnabled}
            checked={settings.pedalEnabled}
            onChange={(event) => update({ pedalEnabled: event.currentTarget.checked })}
          />
          <span>{text.pedalEnabled}</span>
        </label>
        {settings.pedalEnabled && (
          <div className="learn-midi-shortcuts__mapping learn-midi-shortcuts__pedal">
            <label className="learn-midi-shortcuts__field">
              <span>{text.pedal}</span>
              <select
                name="midi-shortcut-pedal-controller"
                data-testid="midi-shortcut-pedal-controller"
                value={settings.pedalController}
                onChange={(event) => update({ pedalController: Number(event.currentTarget.value) as ShortcutPedalController })}
              >
                <option value={64}>CC 64</option>
                <option value={66}>CC 66</option>
                <option value={67}>CC 67</option>
              </select>
            </label>
            <label className="learn-midi-shortcuts__field">
              <span>{text.pedalCommand}</span>
              <select
                name="midi-shortcut-pedal-command"
                data-testid="midi-shortcut-pedal-command"
                value={settings.pedalCommand}
                onChange={(event) => update({ pedalCommand: event.currentTarget.value as LessonShortcutCommand })}
              >
                {commands.map((command) => (
                  <option key={command} value={command}>{text.key[command]}</option>
                ))}
              </select>
            </label>
          </div>
        )}
        <p className="learn-midi-shortcuts__conflicts" role="status" aria-live="polite">
          {!conflicts ? (
            text.noLesson
          ) : conflicts.notePitches.length === 0 && conflicts.duplicatePitches.length === 0 && !conflicts.pedal ? (
            text.noConflicts
          ) : (
            <>
              {conflicts.notePitches.length > 0 && <span>{text.noteConflict} {formatPitchList(conflicts.notePitches)}</span>}
              {conflicts.duplicatePitches.length > 0 && <span>{text.duplicateConflict} {formatPitchList(conflicts.duplicatePitches)}</span>}
              {conflicts.pedal && <span>{text.pedalConflict}</span>}
            </>
          )}
        </p>
      </div>
    </details>
  );
}
