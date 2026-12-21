export const languages: Record<string, string> = {
  en: "English",
  cs: "Čeština",
  uk: "Українська",
  de: "Deutsch",
  es: "Español",
  it: "Italiano",
  ru: "Русский",
};
const labels: Record<string, string> = {
  en: "My courses|Continue|Open|Import folder|Import package|Install|Lessons|Study plan|Backing tracks|Materials|Progress|Complete manually|Next|Previous|Ready offline|Check offline access|Exercises|Close|Download|Repeat|Language|Saved attempts|Back to course|Study guide|Preview|Cancel|modules|Open course",
  ru: "Мои курсы|Продолжить|Открыть|Из папки|Из пакета|Установить|Уроки|План занятий|Фонограммы|Материалы|Прогресс|Засчитать вручную|Далее|Назад|Готов к работе офлайн|Проверить офлайн-доступ|Упражнения|Закрыть|Скачать|Повторить|Язык|Успешные повторы|К курсу|Пособие|Предпросмотр|Отмена|модулей|Открыть курс",
  de: "Meine Kurse|Fortsetzen|Öffnen|Ordner importieren|Paket importieren|Installieren|Lektionen|Lernplan|Begleitung|Material|Fortschritt|Manuell abschließen|Weiter|Zurück|Offline verfügbar|Offlinezugriff prüfen|Übungen|Schließen|Herunterladen|Wiederholen|Sprache|Erfolgreiche Versuche|Zum Kurs|Leitfaden|Vorschau|Abbrechen|Module|Kurs öffnen",
  cs: "Moje kurzy|Pokračovat|Otevřít|Import složky|Import balíčku|Instalovat|Lekce|Studijní plán|Doprovod|Materiály|Pokrok|Dokončit ručně|Další|Předchozí|Dostupné offline|Ověřit offline přístup|Cvičení|Zavřít|Stáhnout|Opakovat|Jazyk|Úspěšná opakování|Zpět na kurz|Příručka|Náhled|Zrušit|modulů|Otevřít kurz",
  uk: "Мої курси|Продовжити|Відкрити|Імпорт папки|Імпорт пакета|Встановити|Уроки|План занять|Фонограми|Матеріали|Прогрес|Зарахувати вручну|Далі|Назад|Доступно офлайн|Перевірити доступ|Вправи|Закрити|Завантажити|Повторити|Мова|Успішні повтори|До курсу|Посібник|Перегляд|Скасувати|модулів|Відкрити курс",
  it: "I miei corsi|Continua|Apri|Importa cartella|Importa pacchetto|Installa|Lezioni|Piano di studio|Basi|Materiali|Progressi|Completa manualmente|Avanti|Indietro|Disponibile offline|Verifica accesso offline|Esercizi|Chiudi|Scarica|Ripeti|Lingua|Ripetizioni riuscite|Al corso|Guida|Anteprima|Annulla|moduli|Apri corso",
  es: "Mis cursos|Continuar|Abrir|Importar carpeta|Importar paquete|Instalar|Lecciones|Plan de estudio|Pistas|Materiales|Progreso|Completar manualmente|Siguiente|Anterior|Disponible sin conexión|Comprobar acceso|Ejercicios|Cerrar|Descargar|Repetir|Idioma|Repeticiones correctas|Al curso|Guía|Vista previa|Cancelar|módulos|Abrir curso",
};
export const words = (language: string) =>
  (labels[language] ?? labels.en).split("|");
