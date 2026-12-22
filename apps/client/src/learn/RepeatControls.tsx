import "./repeat-controls.css";

type RepeatLabels = {
  autoRepeat: string;
  soundCues: string;
  nextAttempt: string;
};

const labels: Record<string, RepeatLabels> = {
  en: {
    autoRepeat: "Auto Repeat",
    soundCues: "Sound cues",
    nextAttempt: "Next attempt in",
  },
  cs: {
    autoRepeat: "Automatické opakování",
    soundCues: "Zvukové signály",
    nextAttempt: "Další pokus za",
  },
  uk: {
    autoRepeat: "Автоповтор",
    soundCues: "Звукові сигнали",
    nextAttempt: "Наступна спроба через",
  },
  de: {
    autoRepeat: "Automatische Wiederholung",
    soundCues: "Tonsignale",
    nextAttempt: "Nächster Versuch in",
  },
  es: {
    autoRepeat: "Repetición automática",
    soundCues: "Indicaciones sonoras",
    nextAttempt: "Siguiente intento en",
  },
  it: {
    autoRepeat: "Ripetizione automatica",
    soundCues: "Segnali sonori",
    nextAttempt: "Prossimo tentativo tra",
  },
  ru: {
    autoRepeat: "Автоповтор",
    soundCues: "Звуковые сигналы",
    nextAttempt: "Следующая попытка через",
  },
};

export type RepeatControlsProps = {
  lang: string;
  autoRepeat: boolean;
  soundCues: boolean;
  seconds: number | null;
  onRepeat: (value: boolean) => void;
  onSound: (value: boolean) => void;
};

export function RepeatControls({
  lang,
  autoRepeat,
  soundCues,
  seconds,
  onRepeat,
  onSound,
}: RepeatControlsProps) {
  const text = labels[lang] ?? labels.en;

  return (
    <div className="repeat-controls" lang={lang}>
      <label className="repeat-controls__option">
        <input
          name="learn-auto-repeat"
          type="checkbox"
          aria-label={text.autoRepeat}
          checked={autoRepeat}
          onChange={(event) => onRepeat(event.currentTarget.checked)}
        />
        <span>{text.autoRepeat}</span>
      </label>
      <label className="repeat-controls__option">
        <input
          name="learn-sound-cues"
          type="checkbox"
          aria-label={text.soundCues}
          checked={soundCues}
          onChange={(event) => onSound(event.currentTarget.checked)}
        />
        <span>{text.soundCues}</span>
      </label>
      {seconds !== null && (
        <p
          className="repeat-controls__countdown"
          role="status"
          aria-live="polite"
        >
          {text.nextAttempt} {seconds}…
        </p>
      )}
    </div>
  );
}
