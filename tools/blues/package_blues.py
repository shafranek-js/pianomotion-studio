#!/usr/bin/env python3
"""Build the Blues Piano course archive reproducibly from the supplied source."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter
from pathlib import Path
from typing import Any

import mido


DEFAULT_SOURCE = Path(r"H:\My Drive\ProjectMusic\Blues\Blues_Piano Complete")
DEFAULT_OUTPUT = Path(__file__).resolve().parents[2] / "apps" / "client" / "public" / "courses" / "blues.pmcourse"
DEFAULT_HANDS_OUTPUT = Path(__file__).resolve().parents[2] / "apps" / "client" / "src" / "learn" / "bluesHands.json"
LANGUAGES = ("en", "cs", "uk", "de", "es", "it", "ru")

# Source directory order is the course order. The first four directories are
# the added foundations; 05-15 retain the source collection's lesson sequence.
MODULES = [
    ("rhythm-and-groove", "01_Rhythm_and_Groove"),
    ("blues-chords", "02_Blues_Chords"),
    ("left-hand-patterns", "03_Left_Hand_Patterns"),
    ("blues-scales", "04_Blues_Scales"),
    ("blues-in-g", "05"),
    ("g-minor-blues-scale", "06"),
    ("g-major-blues-scale", "07"),
    ("rhythm-styles-in-g", "08"),
    ("bass-patterns", "09"),
    ("chord-voicings", "10"),
    ("call-and-response", "11"),
    ("blues-licks", "12"),
    ("turnarounds-and-endings", "13"),
    ("build-your-own-blues", "14"),
    ("first-blues-in-g", "15"),
]

MODULE_TITLES = {
    "en": ["Rhythm & Groove", "Blues Chords", "Left-Hand Patterns", "Blues Scales", "Beginner Blues in G", "G Minor Blues Scale", "G Major Blues Scale", "Rhythm Styles in G", "Blues Bass Patterns", "Chord Voicings", "Call and Response", "Blues Licks", "Turnarounds and Endings", "Build Your Own Blues", "Your First Blues in G"],
    "cs": ["Rytmus a groove", "Bluesové akordy", "Vzory levé ruky", "Bluesové stupnice", "Blues v G pro začátečníky", "G mollová bluesová stupnice", "G durová bluesová stupnice", "Rytmické styly v G", "Bluesové basové vzory", "Akordové obraty", "Otázka a odpověď", "Bluesové fráze", "Obraty a zakončení", "Vytvořte si vlastní blues", "Vaše první blues v G"],
    "uk": ["Ритм і грув", "Блюзові акорди", "Партії лівої руки", "Блюзові гами", "Блюз у G для початківців", "Мінорна блюзова гама G", "Мажорна блюзова гама G", "Ритмічні стилі в G", "Блюзові басові моделі", "Акордові розташування", "Запитання й відповідь", "Блюзові фрази", "Обороти й завершення", "Створіть власний блюз", "Ваш перший блюз у G"],
    "de": ["Rhythmus und Groove", "Bluesakkorde", "Muster für die linke Hand", "Bluestonleitern", "Blues in G für Anfänger", "G-Moll-Bluestonleiter", "G-Dur-Bluestonleiter", "Rhythmusstile in G", "Blues-Bassmuster", "Akkordlagen", "Frage und Antwort", "Blues-Licks", "Turnarounds und Schlüsse", "Einen eigenen Blues gestalten", "Dein erster Blues in G"],
    "es": ["Ritmo y groove", "Acordes de blues", "Patrones para la mano izquierda", "Escalas de blues", "Blues en sol para principiantes", "Escala de blues menor de sol", "Escala de blues mayor de sol", "Estilos rítmicos en sol", "Patrones de bajo blues", "Posiciones de acordes", "Pregunta y respuesta", "Frases de blues", "Vueltas y finales", "Crea tu propio blues", "Tu primer blues en sol"],
    "it": ["Ritmo e groove", "Accordi blues", "Schemi per la mano sinistra", "Scale blues", "Blues in sol per principianti", "Scala blues minore di sol", "Scala blues maggiore di sol", "Stili ritmici in sol", "Pattern di basso blues", "Posizioni degli accordi", "Domanda e risposta", "Frasi blues", "Giri e finali", "Crea il tuo blues", "Il tuo primo blues in sol"],
    "ru": ["Ритм и грув", "Блюзовые аккорды", "Партии левой руки", "Блюзовые гаммы", "Блюз в соль для начинающих", "Соль минорная блюзовая гамма", "Соль мажорная блюзовая гамма", "Ритмические стили в соль", "Блюзовые басовые модели", "Расположения аккордов", "Вопрос и ответ", "Блюзовые фразы", "Обороты и окончания", "Сочините собственный блюз", "Ваш первый блюз в соль"],
}

GUIDES = {
    "en": "Blues Piano: from first pulse to improvisation\n\nGoal: play a steady blues groove, build useful chord and bass patterns, learn major and minor blues vocabulary, and shape a complete 12-bar blues in G.\n\nStudy plan: begin with Modules 1-4: rhythm and groove, blues chords, left-hand patterns, then blues scales. Practise each written exercise at its supplied tempos. Continue through Modules 5-7 to connect the G studies with the scale work. Modules 8-10 develop straight, swing and shuffle feels, bass patterns and chord movement. Modules 11-13 add musical conversation, short licks and turnarounds. In Module 14, use the written prompts as starting points and make your own choices; Module 15 brings the ideas together in beginner, intermediate and performance versions.\n\nPractice tips: count aloud, begin slowly, and learn hands separately when coordination is difficult. Keep the pulse relaxed and even. Use the backing tracks at 50, 60, 70 or 80 BPM when they suit the exercise. Record a short take and listen for timing, clean changes and a clear ending.\n\nCompletion: move on after three consecutive steady repetitions with the notes and rhythm under control. For the final study, keep the 12-bar form, make the changes on time, and finish deliberately. Improvisation is personal: choose a small set of notes, leave space, repeat a motif, and resolve it clearly.",
    "cs": "Blues Piano: od prvního pulzu k improvizaci\n\nCíl: udržet pravidelný bluesový groove, osvojit si užitečné akordové a basové vzory, poznat durový i mollový bluesový materiál a sestavit úplné dvanáctitaktové blues v G.\n\nStudijní plán: začněte moduly 1–4: rytmus a groove, bluesové akordy, vzory levé ruky a bluesové stupnice. Každé zapsané cvičení procvičte v dodaných tempech. V modulech 5–7 propojte studijní skladby v G s prací se stupnicemi. Moduly 8–10 rozvíjejí rovný rytmus, swing a shuffle, basové vzory a akordové změny. Moduly 11–13 přidají hudební dialog, krátké fráze a obraty. V modulu 14 berte zapsané podněty jako výchozí bod a tvořte vlastní varianty; modul 15 vše spojí ve verzích pro začátečníky, pokročilé a vystoupení.\n\nTipy: počítejte nahlas, začněte pomalu a při potížích s koordinací cvičte ruce zvlášť. Udržujte uvolněný a rovnoměrný pulz. Podle cvičení použijte doprovody 50, 60, 70 nebo 80 BPM. Nahrajte krátký pokus a poslechněte si časování, čistotu změn a zakončení.\n\nDokončení: pokračujte dál po třech po sobě jdoucích jistých opakováních se správnými tóny a rytmem. V závěrečné skladbě dodržte dvanáctitaktovou formu, měňte akordy včas a zakončete zřetelně. Improvizace je osobní: zvolte několik tónů, nechte mezi nimi prostor, zopakujte motiv a jasně jej rozveďte k závěru.",
    "uk": "Blues Piano: від першого пульсу до імпровізації\n\nМета: тримати рівний блюзовий грув, опанувати корисні акордові й басові моделі, вивчити мажорний і мінорний блюзовий матеріал та зіграти повний 12-тактовий блюз у G.\n\nПлан навчання: почніть із модулів 1–4: ритм і грув, блюзові акорди, партії лівої руки та блюзові гами. Відпрацюйте кожну записану вправу в указаних темпах. У модулях 5–7 поєднайте етюди в G із роботою над гамами. Модулі 8–10 розвивають рівний ритм, свінг і шафл, басові моделі та рух акордів. Модулі 11–13 додають музичний діалог, короткі фрази й обороти. У модулі 14 використовуйте нотні підказки як початок і створюйте власні варіанти; модуль 15 об’єднує матеріал у початковій, середній і концертній версіях.\n\nПоради: рахуйте вголос, починайте повільно, а за труднощів координації відпрацьовуйте руки окремо. Грайте з розслабленим і рівним пульсом. За потреби використовуйте акомпанемент у темпі 50, 60, 70 або 80 BPM. Запишіть короткий фрагмент і перевірте ритм, чистоту переходів та завершення.\n\nЗавершення: переходьте далі після трьох послідовних рівних повторів із контрольованими нотами й ритмом. У фінальному етюді збережіть 12-тактову форму, вчасно змінюйте акорди й чітко завершіть. Імпровізація індивідуальна: оберіть кілька нот, залишайте паузи, повторіть мотив і виразно його завершіть.",
    "de": "Blues Piano: vom ersten Puls zur Improvisation\n\nZiel: einen gleichmäßigen Blues-Groove spielen, brauchbare Akkord- und Bassmuster aufbauen, Dur- und Moll-Bluesmaterial kennenlernen und einen vollständigen 12-taktigen Blues in G gestalten.\n\nLernplan: Beginne mit den Modulen 1–4: Rhythmus und Groove, Bluesakkorde, Muster der linken Hand und Bluestonleitern. Übe jede notierte Übung in den angegebenen Tempi. In den Modulen 5–7 verbindest du die G-Studien mit der Arbeit an den Tonleitern. Die Module 8–10 behandeln gerade Achtel, Swing und Shuffle, Bassmuster und Akkordwechsel. Die Module 11–13 ergänzen musikalischen Dialog, kurze Licks und Turnarounds. In Modul 14 dienen die Noten als Anregung für eigene Entscheidungen; Modul 15 führt alles in Anfänger-, Mittelstufen- und Aufführungsversionen zusammen.\n\nTipps: Zähle laut, beginne langsam und übe bei Koordinationsproblemen die Hände einzeln. Halte den Puls locker und gleichmäßig. Nutze passende Begleitungen mit 50, 60, 70 oder 80 BPM. Nimm einen kurzen Durchgang auf und achte auf Timing, saubere Wechsel und einen klaren Schluss.\n\nAbschluss: Gehe weiter, wenn dir drei gleichmäßige Wiederholungen hintereinander mit kontrollierten Tönen und Rhythmus gelingen. Halte im letzten Stück die 12-Takt-Form ein, wechsle rechtzeitig und setze einen klaren Schluss. Improvisation ist persönlich: Wähle wenige Töne, lasse Raum, wiederhole ein Motiv und führe es hörbar zum Abschluss.",
    "es": "Blues Piano: del primer pulso a la improvisación\n\nObjetivo: mantener un groove de blues estable, construir patrones útiles de acordes y bajo, aprender recursos de blues mayor y menor y tocar un blues completo de 12 compases en sol.\n\nPlan de estudio: empieza por los módulos 1–4: ritmo y groove, acordes de blues, patrones de la mano izquierda y escalas de blues. Practica cada ejercicio escrito en los tempos incluidos. En los módulos 5–7 conecta los estudios en sol con el trabajo de escalas. Los módulos 8–10 desarrollan el ritmo recto, el swing y el shuffle, los patrones de bajo y los cambios de acordes. Los módulos 11–13 añaden diálogo musical, frases breves y vueltas. En el módulo 14 usa las partituras como punto de partida para tomar tus propias decisiones; el módulo 15 reúne las ideas en versiones inicial, intermedia y de actuación.\n\nConsejos: cuenta en voz alta, empieza despacio y practica las manos por separado si la coordinación cuesta. Mantén un pulso relajado y constante. Usa los acompañamientos de 50, 60, 70 u 80 BPM cuando encajen. Graba una toma breve y escucha el ritmo, los cambios limpios y el final.\n\nFinalización: avanza cuando consigas tres repeticiones seguidas y estables con las notas y el ritmo controlados. En el estudio final, conserva la forma de 12 compases, cambia a tiempo y termina con claridad. La improvisación es personal: elige pocas notas, deja espacio, repite un motivo y resuélvelo con claridad.",
    "it": "Blues Piano: dal primo battito all’improvvisazione\n\nObiettivo: mantenere un groove blues regolare, costruire schemi utili di accordi e basso, conoscere il linguaggio blues maggiore e minore e suonare un blues completo di 12 battute in sol.\n\nPiano di studio: inizia dai moduli 1–4: ritmo e groove, accordi blues, schemi per la mano sinistra e scale blues. Studia ogni esercizio scritto ai tempi disponibili. Nei moduli 5–7 collega gli studi in sol al lavoro sulle scale. I moduli 8–10 sviluppano ritmo diritto, swing e shuffle, pattern di basso e cambi di accordo. I moduli 11–13 aggiungono dialogo musicale, brevi frasi e giri. Nel modulo 14 usa lo spartito come punto di partenza e fai scelte personali; il modulo 15 riunisce tutto in versioni per principianti, intermedia e da esibizione.\n\nConsigli: conta ad alta voce, inizia lentamente e, se la coordinazione è difficile, studia le mani separatamente. Mantieni un battito rilassato e regolare. Usa gli accompagnamenti a 50, 60, 70 o 80 BPM quando sono adatti. Registra un breve passaggio e ascolta il tempo, i cambi puliti e la conclusione.\n\nCompletamento: passa oltre dopo tre ripetizioni consecutive e regolari con note e ritmo sotto controllo. Nel brano finale mantieni la forma di 12 battute, cambia gli accordi a tempo e concludi chiaramente. L’improvvisazione è personale: scegli poche note, lascia spazio, ripeti un motivo e risolvilo con chiarezza.",
    "ru": "Blues Piano: от первого пульса к импровизации\n\nЦель: удерживать ровный блюзовый грув, освоить полезные аккордовые и басовые модели, изучить мажорный и минорный блюзовый материал и сыграть полный 12-тактовый блюз в соль.\n\nПлан занятий: начните с модулей 1–4: ритм и грув, блюзовые аккорды, партии левой руки и блюзовые гаммы. Разучивайте каждое упражнение в указанных темпах. В модулях 5–7 свяжите этюды в соль с работой над гаммами. Модули 8–10 развивают ровный ритм, свинг и шаффл, басовые модели и смену аккордов. Модули 11–13 добавляют музыкальный диалог, короткие фразы и обороты. В модуле 14 используйте нотные подсказки как отправную точку и придумывайте свои варианты; модуль 15 объединяет материал в начальной, средней и концертной версиях.\n\nСоветы: считайте вслух, начинайте медленно, а при трудностях с координацией разучивайте руки отдельно. Сохраняйте свободный и ровный пульс. Используйте подходящий аккомпанемент в темпе 50, 60, 70 или 80 BPM. Запишите короткий фрагмент и проверьте ритм, чистоту смен и ясное окончание.\n\nЗавершение: переходите дальше после трёх ровных повторов подряд с контролем нот и ритма. В заключительном этюде сохраняйте форму на 12 тактов, меняйте аккорды вовремя и чётко завершайте. Импровизация индивидуальна: выберите несколько нот, оставляйте паузы, повторите мотив и ясно приведите его к завершению.",
}

INSTRUCTIONS = {
    "en": "Keep a relaxed, steady pulse. Listen for clean attacks and even timing; start slowly and increase the tempo only when the pattern stays comfortable. Repeat it three times before moving on.",
    "cs": "Udržujte uvolněný a pravidelný pulz. Dbejte na čisté úhozy a rovnoměrné časování; začněte pomalu a tempo zvyšujte, až bude vzor pohodlný. Před pokračováním jej třikrát zopakujte.",
    "uk": "Тримайте вільний і рівний пульс. Стежте за чистими атаками й рівним ритмом; починайте повільно та прискорюйтеся лише тоді, коли модель звучить легко. Перед переходом повторіть її тричі.",
    "de": "Halte den Puls locker und gleichmäßig. Achte auf klare Anschläge und ein stabiles Timing; beginne langsam und erhöhe das Tempo erst, wenn sich das Muster sicher anfühlt. Wiederhole es dreimal, bevor du weitergehst.",
    "es": "Mantén un pulso relajado y constante. Escucha los ataques limpios y el ritmo uniforme; empieza despacio y aumenta el tempo solo cuando el patrón resulte cómodo. Repítelo tres veces antes de continuar.",
    "it": "Mantieni un battito rilassato e regolare. Ascolta gli attacchi puliti e il tempo uniforme; inizia lentamente e aumenta la velocità solo quando lo schema è comodo. Ripetilo tre volte prima di proseguire.",
    "ru": "Сохраняйте свободный и ровный пульс. Следите за чистыми атаками и стабильным ритмом; начинайте медленно и ускоряйтесь, только когда модель звучит уверенно. Перед переходом повторите её трижды.",
}

# Concrete exercise goals. The first three foundation modules follow their
# supplied Russian READMEs; later modules follow the score names and RC1 order.
DETAILED_CUES = {
    "en": {
        "rhythm": [
            "Play eight bars of quarter notes on C4 with the right hand; count 1, 2, 3, 4.",
            "Play straight eighths on C4 with the right hand; count 1-and, 2-and, 3-and, 4-and.",
            "Shape each pair of eighths long-short at a 2:1 swing ratio; use the MIDI for the exact feel.",
            "Play three evenly spaced notes on each beat; keep the triplets equal.",
            "Enter after the first eighth-note pickup, then sustain the quarter notes across the beat boundaries shown.",
            "Keep quarter notes in the left hand and swing eighths in the right hand; coordinate the two layers for eight bars.",
        ],
        "chords": [
            "Build each major triad from root, third and fifth; listen for a balanced three-note chord.",
            "Add the flat seventh to each dominant chord and hear how it gives the progression its blues color.",
            "Play the seventh-chord tones one at a time as an even arpeggio, keeping the chord shape in mind.",
            "Play the bass with the left hand and the third plus seventh shell tones with the right hand; keep both hands relaxed.",
            "Connect the chord changes with the closest practical inversions so the hand moves as little as possible.",
            "Follow the 12-bar blues score and change chords on the marked beats, including the two changes where shown.",
        ],
        "left": [
            "Play the written single bass notes with the left hand through the 12-bar C7, F7 and G7 cycle.",
            "Alternate the root and fifth with the left hand; keep the spacing and pulse even.",
            "Use the repeated long-short shuffle figure in the left hand and keep it steady through the changes.",
            "Add the seventh to the shuffle pattern; play the seventh separately if that keeps the hand comfortable.",
            "Connect the chord roots with a walking bass line, one steady step at a time.",
            "Play the boogie bass pattern with a relaxed hand; keep its repeated figure consistent through the form.",
            "Use compact shell tones and avoid stretching; if a reach hurts, alternate the notes instead.",
            "Repeat the slow-blues cycle three times without stopping, keeping the bass pulse even through each change.",
        ],
        "modules": ["Use the score to compare minor and major blues shapes, scale patterns and their characteristic blue notes.", "Study the G blues phrase slowly and coordinate the written hands before raising the tempo.", "Trace the G minor blues scale upward and downward, listening for its minor third and blue note.", "Trace the G major blues scale upward and downward, then compare its color with the minor form.", "Compare the straight, swing and shuffle versions; keep each rhythmic feel distinct.", "Identify the root, fifth, shuffle, boogie or walking-bass idea in each study and keep the left-hand pulse steady.", "Compare root position, inversions and minimal movement; choose the nearest chord shape for each change.", "Listen for the musical call and response; in the guided prompt, leave space and answer with a short motif.", "Learn each lick as a compact phrase, then keep its rhythm clear when moving it into the blues form.", "Practise each turnaround in time and make the final chord or bass note sound intentional.", "Use the one-note and three-note prompts to shape a phrase; the free-blues study invites your own choices.", "Build the three versions in order, keep the 12-bar form, and shape a clear final performance."]
    },
    "cs": {
        "rhythm": [
            "Hrajte osm taktů čtvrťových not na C4 pravou rukou; počítejte 1, 2, 3, 4.",
            "Hrajte rovné osminy na C4 pravou rukou; počítejte 1-a, 2-a, 3-a, 4-a.",
            "Každou dvojici osmin tvarujte dlouze-krátce v poměru swing 2:1; přesný pocit si ověřte v MIDI.",
            "Hrajte tři rovnoměrně rozložené noty na každou dobu; trioly musí být stejné.",
            "Vstupte po první osminové předrážce a poté držte čtvrťové noty přes vyznačené hranice dob.",
            "Levá ruka hraje čtvrťové noty a pravá swingové osminy; obě vrstvy slaďte po osm taktů.",
        ],
        "chords": [
            "Sestavte durový kvintakord ze základního tónu, tercie a kvinty; hlídejte vyvážený zvuk tří tónů.",
            "Přidejte k dominantnímu akordu malou septimu a vnímejte její bluesovou barvu.",
            "Tóny septakordu zahrajte jednotlivě jako rovnoměrný arpeggio; přitom si držte v představě celý akord.",
            "Levá ruka hraje bas a pravá tercii se septimou; obě ruce nechte uvolněné.",
            "Propojujte změny nejbližšími praktickými obraty, aby se ruka pohybovala co nejméně.",
            "Sledujte noty dvanáctitaktového blues a měňte akordy na vyznačených dobách, včetně míst se dvěma změnami.",
        ],
        "left": [
            "Zahrajte zapsané samostatné basové tóny levou rukou v dvanáctitaktovém cyklu C7, F7 a G7.",
            "Střídejte levou rukou základní tón a kvintu; zachovejte pravidelný rozestup i pulz.",
            "Levou rukou opakujte dlouze-krátce vedený shuffle a držte jej stabilní při změnách.",
            "Přidejte do shuffle vzoru septimu; pokud je to pohodlnější, zahrajte ji zvlášť.",
            "Propojujte kořeny akordů kráčející basovou linkou, jeden rovnoměrný krok za druhým.",
            "Hrajte basový vzor boogie uvolněnou rukou a udržujte jej stejný po celou formu.",
            "Používejte úsporné tóny akordu a ruku nenatahujte; pokud dosah bolí, zahrajte tóny postupně.",
            "Třikrát bez zastavení zopakujte cyklus pomalého blues a udržujte basový pulz při každé změně.",
        ],
        "modules": ["Ve stupnicích a vzorech porovnávejte durový a mollový bluesový zvuk a všímejte si blue notes.", "Studijní blues v G nejprve zahrajte pomalu a slaďte zapsané ruce.", "Zahrajte mollovou bluesovou stupnici G vzestupně i sestupně a vnímejte malou tercii a blue note.", "Zahrajte durovou bluesovou stupnici G oběma směry a porovnejte její barvu s mollovou podobou.", "Porovnejte rovný rytmus, swing a shuffle; každý rytmický pocit udržujte odlišný.", "V každé skladbě rozpoznejte základní tón, kvintu, shuffle, boogie nebo kráčející bas a držte pulz levé ruky.", "Porovnejte základní polohu, obraty a minimální pohyb; při změně volte nejbližší tvar akordu.", "Vnímejte hudební otázku a odpověď; v řízené výzvě nechte prostor a odpovězte krátkým motivem.", "Naučte se každou frázi jako krátký celek a zachovejte její rytmus v bluesové formě.", "Cvičte obraty v tempu a poslední akord či basový tón zakončete záměrně.", "Jednotónové a třítónové podněty použijte k tvorbě fráze; volné blues ponechává rozhodnutí na vás.", "Tři verze skládejte postupně, dodržte dvanáctitaktovou formu a připravte jasné finále."]
    },
    "uk": {
        "rhythm": [
            "Грайте вісім тактів чвертями на C4 правою рукою; рахуйте 1, 2, 3, 4.",
            "Грайте рівні восьмі на C4 правою рукою; рахуйте 1-і, 2-і, 3-і, 4-і.",
            "Виконуйте кожну пару восьмих довго-коротко у свінговому співвідношенні 2:1; точне відчуття перевірте в MIDI.",
            "Грайте три рівномірно розташовані ноти на кожну долю; тріолі мають бути однаковими.",
            "Вступіть після першої восьмої-затакту, а потім утримуйте чверті через позначені межі долей.",
            "Ліва рука грає чверті, права — свінгові восьмі; узгодьте обидва шари протягом восьми тактів.",
        ],
        "chords": [
            "Складіть мажорний тризвук з основного тону, терції та квінти; вирівняйте звучання трьох нот.",
            "Додайте до домінантового акорду малу септиму й почуйте її блюзове забарвлення.",
            "Грайте ноти септакорду послідовно рівним арпеджіо, подумки утримуючи форму акорду.",
            "Ліва рука грає бас, права — терцію та септиму; тримайте обидві руки розслабленими.",
            "З’єднуйте акорди найближчими зручними оберненнями, щоб рука рухалася якомога менше.",
            "Стежте за 12-тактовою формою й змінюйте акорди на позначених долях, зокрема там, де в такті дві зміни.",
        ],
        "left": [
            "Грайте записані окремі басові ноти лівою рукою в 12-тактовому циклі C7, F7 і G7.",
            "Чергуйте основний тон і квінту лівою рукою; зберігайте рівні інтервали та пульс.",
            "Повторюйте в лівій руці довго-коротку фігуру шафлу й тримайте її рівною під час змін.",
            "Додайте септиму до шафлу; за потреби зіграйте її окремо, щоб руці було зручно.",
            "З’єднуйте корені акордів рухомою басовою лінією, крокуючи рівно.",
            "Грайте басову модель бугі розслабленою рукою та зберігайте повторюваний рух у всій формі.",
            "Використовуйте компактні акордові тони й не розтягуйте руку; якщо широкий інтервал болить, зіграйте ноти почергово.",
            "Тричі без зупинки повторіть цикл повільного блюзу, зберігаючи рівний басовий пульс під час змін.",
        ],
        "modules": ["Порівнюйте мажорні й мінорні блюзові форми, моделі гам і характерні блюзові ноти.", "Повільно розберіть блюзовий етюд у G та скоординуйте записані партії рук.", "Пройдіть мінорну блюзову гаму G вгору й униз, прислухаючись до малої терції та блюзової ноти.", "Пройдіть мажорну блюзову гаму G в обох напрямках і порівняйте її забарвлення з мінорною.", "Порівняйте рівний ритм, свінг і шафл; чітко зберігайте відмінність кожного відчуття.", "Визначайте в кожному етюді основний тон, квінту, шафл, бугі або рухомий бас і тримайте пульс лівої руки.", "Порівняйте основне положення, обернення та мінімальне переміщення; обирайте найближчу форму акорду.", "Слухайте музичне запитання й відповідь; у вправі з підказками залишайте простір і відповідайте коротким мотивом.", "Вивчайте кожну фразу як коротку цілісну ідею та зберігайте її ритм у блюзовій формі.", "Відпрацьовуйте обороти в темпі й завершуйте останній акорд або басову ноту виразно.", "Використовуйте підказки з однією та трьома нотами для створення фрази; у вільному блюзі рішення за вами.", "Послідовно зіграйте три версії, збережіть 12-тактову форму й сформуйте чітке завершення."]
    },
    "de": {
        "rhythm": [
            "Spiele acht Takte Viertel auf C4 mit der rechten Hand; zähle 1, 2, 3, 4.",
            "Spiele gerade Achtel auf C4 mit der rechten Hand; zähle 1-und, 2-und, 3-und, 4-und.",
            "Gestalte jedes Achtelpaar lang-kurz im Swing-Verhältnis 2:1; höre für das genaue Gefühl in die MIDI-Datei.",
            "Spiele drei gleichmäßig verteilte Noten pro Schlag; die Triolen bleiben gleich lang.",
            "Setze nach der ersten Achtel-Auftaktnote ein und halte die Viertel über die markierten Schlaggrenzen.",
            "Die linke Hand spielt Viertel, die rechte Swing-Achtel; koordiniere beide Ebenen acht Takte lang.",
        ],
        "chords": [
            "Baue jeden Dur-Dreiklang aus Grundton, Terz und Quinte auf und gleiche die drei Töne aus.",
            "Ergänze die kleine Septime zum Dominantakkord und höre auf ihre Bluesfärbung.",
            "Spiele die Septakkordtöne als gleichmäßiges Arpeggio einzeln und behalte die Akkordform im Ohr.",
            "Spiele den Bass links und Terz plus Septime als Shell-Töne rechts; halte beide Hände locker.",
            "Verbinde die Akkordwechsel mit den nächstliegenden Umkehrungen und bewege die Hand möglichst wenig.",
            "Folge der 12-Takt-Bluesform und wechsle auf den markierten Schlägen, auch bei zwei Wechseln im Takt.",
        ],
        "left": [
            "Spiele die notierten einzelnen Basstöne links durch den 12-taktigen C7-, F7- und G7-Zyklus.",
            "Wechsle links zwischen Grundton und Quinte und halte Abstand und Puls gleichmäßig.",
            "Wiederhole die lang-kurze Shuffle-Figur links und halte sie bei den Akkordwechseln stabil.",
            "Ergänze die Septime im Shuffle; spiele sie einzeln, wenn das für die Hand bequemer ist.",
            "Verbinde die Akkordgrundtöne mit einer gleichmäßigen Walking-Bass-Linie.",
            "Spiele das Boogie-Bassmuster locker und halte die wiederholte Figur durch die Form konstant.",
            "Nutze kompakte Shell-Töne und vermeide weite Dehnungen; bei Schmerzen spiele die Töne nacheinander.",
            "Wiederhole den Slow-Blues-Zyklus dreimal ohne Pause und halte den Basspuls bei jedem Wechsel stabil.",
        ],
        "modules": ["Vergleiche Dur- und Moll-Bluesformen, Tonleitermuster und ihre typischen Blue Notes.", "Übe die G-Bluesstudie langsam und koordiniere zuerst die notierten Hände.", "Spiele die G-Moll-Bluestonleiter auf und ab und höre auf kleine Terz und Blue Note.", "Spiele die G-Dur-Bluestonleiter in beide Richtungen und vergleiche ihre Klangfarbe mit Moll.", "Vergleiche gerade Achtel, Swing und Shuffle und halte die rhythmischen Gefühle klar auseinander.", "Erkenne Grundton, Quinte, Shuffle, Boogie oder Walking Bass und halte den Puls der linken Hand.", "Vergleiche Grundstellung, Umkehrungen und minimale Bewegung; wähle für jeden Wechsel die nächste Akkordlage.", "Höre auf Frage und Antwort; lasse in der geführten Aufgabe Raum und antworte mit einem kurzen Motiv.", "Lerne jedes Lick als kompakte Phrase und halte den Rhythmus in der Bluesform klar.", "Übe jeden Turnaround im Tempo und gestalte den letzten Akkord oder Basston bewusst.", "Nutze die Ein- und Drei-Noten-Aufgaben als Anstoß; beim freien Blues triffst du eigene Entscheidungen.", "Spiele die drei Versionen nacheinander, halte die 12-Takt-Form und gestalte einen klaren Schluss."]
    },
    "es": {
        "rhythm": [
            "Toca ocho compases de negras en do4 con la mano derecha; cuenta 1, 2, 3, 4.",
            "Toca corcheas rectas en do4 con la mano derecha; cuenta 1-y, 2-y, 3-y, 4-y.",
            "Haz cada pareja de corcheas larga-corta con proporción de swing 2:1; usa el MIDI para escuchar el ritmo exacto.",
            "Toca tres notas espaciadas por igual en cada pulso; mantén iguales los tresillos.",
            "Entra después de la primera corchea de anacrusa y prolonga las negras a través de los pulsos indicados.",
            "La mano izquierda toca negras y la derecha corcheas con swing; coordina ambas capas durante ocho compases.",
        ],
        "chords": [
            "Forma cada tríada mayor con tónica, tercera y quinta; equilibra el sonido de las tres notas.",
            "Añade la séptima menor al acorde dominante y escucha su color blues.",
            "Toca las notas del acorde de séptima una a una como un arpegio uniforme, manteniendo su forma en mente.",
            "Toca el bajo con la izquierda y la tercera más la séptima con la derecha; relaja ambas manos.",
            "Conecta los cambios con las inversiones más cercanas para mover la mano lo menos posible.",
            "Sigue el blues de 12 compases y cambia en los pulsos marcados, incluso donde hay dos cambios en un compás.",
        ],
        "left": [
            "Toca con la izquierda las notas de bajo indicadas durante el ciclo de 12 compases de do7, fa7 y sol7.",
            "Alterna tónica y quinta con la izquierda; conserva una distancia y un pulso regulares.",
            "Repite con la izquierda la figura larga-corta del shuffle y mantenla estable al cambiar de acorde.",
            "Añade la séptima al shuffle; tócala por separado si la mano está más cómoda así.",
            "Conecta las tónicas de los acordes con una línea de bajo caminante y pasos regulares.",
            "Toca el patrón de bajo boogie con la mano relajada y mantén la figura repetida durante la forma.",
            "Usa notas esenciales compactas y no fuerces la mano; si duele el alcance, toca las notas por separado.",
            "Repite tres veces sin parar el ciclo de blues lento y conserva el pulso del bajo en cada cambio.",
        ],
        "modules": ["Compara las formas de blues mayor y menor, los patrones de escala y sus notas blues características.", "Estudia despacio el blues en sol y coordina las manos escritas antes de acelerar.", "Recorre la escala de blues menor de sol en ambas direcciones y escucha la tercera menor y la nota blues.", "Recorre la escala de blues mayor de sol y compara su color con la forma menor.", "Compara el ritmo recto, el swing y el shuffle; distingue claramente cada sensación rítmica.", "Reconoce la tónica, quinta, shuffle, boogie o bajo caminante de cada estudio y mantén el pulso izquierdo.", "Compara la posición fundamental, las inversiones y el movimiento mínimo; elige la posición más cercana.", "Escucha la pregunta y respuesta musical; deja espacio y contesta con un motivo breve en la improvisación guiada.", "Aprende cada frase como una idea corta y conserva su ritmo al llevarla a la forma de blues.", "Practica las vueltas a tempo y da intención al último acorde o nota del bajo.", "Usa las propuestas de una y tres notas para crear frases; en el blues libre, decide tú.", "Toca las tres versiones en orden, conserva los 12 compases y prepara un final claro."]
    },
    "it": {
        "rhythm": [
            "Suona otto battute di semiminime sul do4 con la mano destra; conta 1, 2, 3, 4.",
            "Suona crome regolari sul do4 con la mano destra; conta 1-e, 2-e, 3-e, 4-e.",
            "Dai a ogni coppia di crome un rapporto swing lungo-corto di 2:1; ascolta il MIDI per il feel esatto.",
            "Suona tre note equidistanti per ogni battito; mantieni uguali le terzine.",
            "Entra dopo la prima croma di levare e tieni le semiminime attraverso i confini di battuta indicati.",
            "La sinistra suona semiminime e la destra crome swing; coordina i due livelli per otto battute.",
        ],
        "chords": [
            "Costruisci ogni triade maggiore con fondamentale, terza e quinta, bilanciando le tre note.",
            "Aggiungi la settima minore all’accordo di dominante e ascolta il suo colore blues.",
            "Suona una alla volta le note dell’accordo di settima in un arpeggio regolare, tenendo a mente la forma.",
            "Suona il basso con la sinistra e terza più settima con la destra; rilassa entrambe le mani.",
            "Collega i cambi con i rivolti più vicini e riduci al minimo il movimento della mano.",
            "Segui il blues di 12 battute e cambia sugli accenti indicati, anche dove sono previsti due cambi.",
        ],
        "left": [
            "Suona con la sinistra le singole note di basso scritte nel ciclo di 12 battute di do7, fa7 e sol7.",
            "Alterna fondamentale e quinta con la sinistra, mantenendo regolari distanza e battito.",
            "Ripeti con la sinistra la figura shuffle lungo-corto e mantienila stabile durante i cambi.",
            "Aggiungi la settima allo shuffle; suonala separatamente se la mano è più comoda.",
            "Collega le fondamentali degli accordi con una linea di basso camminato a passi regolari.",
            "Suona il pattern di basso boogie con la mano rilassata e mantieni costante la figura ripetuta.",
            "Usa note essenziali compatte ed evita di allargare la mano; se un intervallo fa male, alterna le note.",
            "Ripeti tre volte senza fermarti il ciclo di slow blues, mantenendo regolare il basso nei cambi.",
        ],
        "modules": ["Confronta le forme blues maggiori e minori, gli schemi di scala e le tipiche blue note.", "Studia lentamente il blues in sol e coordina le mani scritte prima di accelerare.", "Suona la scala blues minore di sol in salita e discesa, ascoltando terza minore e blue note.", "Suona la scala blues maggiore di sol in entrambe le direzioni e confrontala con la minore.", "Confronta ritmo diritto, swing e shuffle e distingui con chiarezza ciascun feel.", "Riconosci fondamentale, quinta, shuffle, boogie o basso camminato e mantieni regolare il basso della mano sinistra.", "Confronta posizione fondamentale, rivolti e movimento minimo; scegli la forma più vicina per ogni cambio.", "Ascolta il dialogo musicale; nell’improvvisazione guidata lascia spazio e rispondi con un breve motivo.", "Impara ogni frase come idea compatta e mantieni il suo ritmo nella forma blues.", "Studia i giri a tempo e rendi intenzionale l’ultimo accordo o la nota del basso.", "Usa gli spunti a una o tre note per creare una frase; nel blues libero fai le tue scelte.", "Suona le tre versioni in ordine, mantieni le 12 battute e prepara una conclusione chiara."]
    },
    "ru": {
        "rhythm": [
            "Сыграйте восемь тактов четвертями на C4 правой рукой; считайте 1, 2, 3, 4.",
            "Сыграйте ровные восьмые на C4 правой рукой; считайте 1-и, 2-и, 3-и, 4-и.",
            "Исполняйте каждую пару восьмых долго-коротко в свинговом соотношении 2:1; точное ощущение проверьте по MIDI.",
            "Играйте три равномерные ноты на каждую долю; триоли должны быть одинаковыми.",
            "Вступите после первой восьмой затакта и удерживайте четверти через отмеченные границы долей.",
            "Левая рука играет четвертями, правая — свинговыми восьмыми; согласуйте партии на протяжении восьми тактов.",
        ],
        "chords": [
            "Составьте мажорное трезвучие из основного тона, терции и квинты; выровняйте звучание трёх нот.",
            "Добавьте малую септиму к доминантовому аккорду и услышьте её блюзовую окраску.",
            "Играйте ноты септаккорда по одной ровным арпеджио, сохраняя в памяти форму аккорда.",
            "Левой рукой играйте бас, правой — терцию и септиму; обе руки должны быть расслаблены.",
            "Соединяйте аккорды ближайшими удобными обращениями и старайтесь меньше двигать рукой.",
            "Следуйте 12-тактовой форме и меняйте аккорды на отмеченных долях, включая места с двумя сменами в такте.",
        ],
        "left": [
            "Играйте записанные отдельные басовые ноты левой рукой в 12-тактовом цикле C7, F7 и G7.",
            "Чередуйте основной тон и квинту левой рукой, сохраняя ровные интервалы и пульс.",
            "Повторяйте левой рукой длинно-короткую фигуру шаффла и держите её ровной при сменах.",
            "Добавьте септиму в шаффл; при необходимости сыграйте её отдельно, чтобы руке было удобно.",
            "Соединяйте основные тоны аккордов ровной басовой линией, шагая от ноты к ноте.",
            "Играйте басовую модель буги свободной рукой и сохраняйте повторяющуюся фигуру в течение формы.",
            "Используйте компактные аккордовые тоны и не растягивайте руку; если интервал вызывает боль, играйте ноты по очереди.",
            "Трижды без остановки повторите цикл медленного блюза, сохраняя ровный басовый пульс при сменах.",
        ],
        "modules": ["Сравнивайте мажорные и минорные блюзовые формы, модели гамм и характерные блюзовые ноты.", "Медленно разучите блюзовый этюд в соль и согласуйте записанные партии рук.", "Пройдите соль минорную блюзовую гамму вверх и вниз, прислушиваясь к малой терции и блюзовой ноте.", "Пройдите соль мажорную блюзовую гамму в обоих направлениях и сравните её с минорной.", "Сравните ровный ритм, свинг и шаффл; сохраняйте различие между ритмическими ощущениями.", "Определяйте основной тон, квинту, шаффл, буги или подвижный бас и держите пульс левой руки.", "Сравните основное положение, обращения и минимальное перемещение; выбирайте ближайшую форму аккорда.", "Слушайте музыкальный вопрос и ответ; в упражнении с подсказками оставляйте паузу и отвечайте коротким мотивом.", "Разучивайте каждую фразу как короткую цельную идею и сохраняйте её ритм в блюзовой форме.", "Отрабатывайте обороты в темпе и осознанно завершайте последним аккордом или басовой нотой.", "Используйте задания с одной и тремя нотами для создания фразы; в свободном блюзе выбирайте сами.", "Сыграйте три версии по порядку, сохраните 12-тактовую форму и подготовьте ясное завершение."]
    },
}

FOUNDATION_NOTES = {
    "en": {"chords": "Keep the wrist relaxed; treat the written fingering as a suggestion.", "left": "Use the 12-bar cycle C7, C7, C7, C7, F7, F7, C7, C7, G7, F7, C7, G7."},
    "cs": {"chords": "Uvolněte zápěstí; zapsaný prstoklad berte jako doporučení.", "left": "Použijte dvanáctitaktový cyklus C7, C7, C7, C7, F7, F7, C7, C7, G7, F7, C7, G7."},
    "uk": {"chords": "Тримайте зап’ястя розслабленим; записану аплікатуру сприймайте як рекомендацію.", "left": "Використовуйте 12-тактовий цикл C7, C7, C7, C7, F7, F7, C7, C7, G7, F7, C7, G7."},
    "de": {"chords": "Halte das Handgelenk locker; die notierten Fingersätze sind Vorschläge.", "left": "Nutze den 12-taktigen Zyklus C7, C7, C7, C7, F7, F7, C7, C7, G7, F7, C7, G7."},
    "es": {"chords": "Mantén la muñeca relajada; la digitación escrita es orientativa.", "left": "Usa el ciclo de 12 compases C7, C7, C7, C7, F7, F7, C7, C7, G7, F7, C7, G7."},
    "it": {"chords": "Tieni il polso rilassato; la diteggiatura scritta è indicativa.", "left": "Usa il ciclo di 12 battute C7, C7, C7, C7, F7, F7, C7, C7, G7, F7, C7, G7."},
    "ru": {"chords": "Держите запястье свободным; указанная аппликатура дана как рекомендация.", "left": "Используйте 12-тактовый цикл C7, C7, C7, C7, F7, F7, C7, C7, G7, F7, C7, G7."},
}

# Multiword terms first; these keep titles idiomatic and preserve the key names.
TITLE_PHRASES = {
    "cs": [
        ("My First Blues in G Beginner", "Moje první blues v G pro začátečníky"), ("My First Blues in G Intermediate", "Moje první blues v G pro pokročilé"), ("My First Blues in G Performance", "Moje první blues v G – koncertní verze"),
        ("Guided Improvisation", "Vedená improvizace"), ("Minimal Movement", "Minimální pohyb"), ("Question and Answer", "Otázka a odpověď"), ("Major and Minor Blues", "Durové a mollové blues"), ("Dominant Seventh Chords", "Dominantní septakordy"), ("Broken Seventh Chords", "Rozložené septakordy"), ("Smooth Chord Changes", "Plynulé změny akordů"), ("Blues Scale Patterns", "Vzory bluesové stupnice"), ("Blues Syncopation", "Bluesová synkopa"), ("Rhythm Coordination", "Rytmická koordinace"), ("12 Bar Blues Chords", "Akordy dvanáctitaktového blues"), ("Basic Blues Shuffle", "Základní bluesový shuffle"), ("Chromatic Approach Lick", "Fráze s chromatickým nástupem"), ("Chromatic Turnaround", "Chromatický obrat"), ("Two Hand Turnaround", "Obrat oběma rukama"), ("Double Stop Lick", "Fráze s dvojhmatem"),
        ("Quarter Notes", "Čtvrťové noty"), ("Straight Eighths", "Rovné osminy"), ("Swing Eighths", "Swingové osminy"), ("Triplets", "Trioly"), ("Root and Fifth", "Základní tón a kvinta"), ("Single Bass", "Samostatný basový tón"), ("Blues Shuffle", "Bluesový shuffle"), ("Seventh Shuffle", "Septakordový shuffle"), ("Walking Bass", "Krátící bas"), ("Boogie Bass", "Boogie bas"), ("Shell Voicings", "Základní akordové tóny"), ("Slow Blues", "Pomalé blues"), ("C Minor Blues Scale", "C mollová bluesová stupnice"), ("C Major Blues Scale", "C durová bluesová stupnice"), ("G Minor Blues Scale", "G mollová bluesová stupnice"), ("G Major Blues Scale", "G durová bluesová stupnice"), ("C Blues Scale Patterns", "Vzory bluesové stupnice C"), ("G Blues Scale Patterns", "Vzory bluesové stupnice G"), ("C Major and Minor Blues", "Durové a mollové blues v C"), ("G Major and Minor Blues", "Durové a mollové blues v G"),
        ("Blues in G", "Blues v G"), ("Root Position", "Základní poloha"), ("All Inversions", "Všechny obraty"), ("Classic Minor Lick", "Klasická mollová fráze"), ("Major Lick", "Durová fráze"), ("Blue Note Lick", "Fráze s blue note"), ("Repeated Note Lick", "Fráze s opakovaným tónem"), ("Descending Lick", "Sestupná fráze"), ("Major Minor Lick", "Durová a mollová fráze"), ("Shuffle Lick", "Shuffleová fráze"), ("Ending Lick", "Závěrečná fráze"), ("Basic Turnaround", "Základní obrat"), ("Blues Ending", "Bluesové zakončení"), ("Bass Turnaround", "Basový obrat"), ("Chromatic Bass", "Chromatický bas"), ("One Note", "Jeden tón"), ("Three Notes", "Tři tóny"), ("Minor Blues", "Mollové blues"), ("Major Minor", "Dur a moll"), ("Free Blues", "Volné blues"), ("Echo", "Ozvěna"), ("Hand Dialogue", "Dialog rukou"), ("Straight in G", "Rovně v G"), ("Swing in G", "Swing v G"), ("Shuffle in G", "Shuffle v G"), ("Major Triads", "Durové kvintakordy"), ("Chord Changes", "Změny akordů"), ("Chord Voicings", "Akordové obraty"), ("Rhythm", "Rytmus"), ("Groove", "Groove"), ("Blues", "Blues"), ("Bass", "Bas"), ("Scale", "Stupnice"), ("Lick", "Fráze"), ("Notes", "noty"), ("G", "G"),
    ],
    "uk": [
        ("My First Blues in G Beginner", "Мій перший блюз у G для початківців"), ("My First Blues in G Intermediate", "Мій перший блюз у G середнього рівня"), ("My First Blues in G Performance", "Мій перший блюз у G — концертна версія"),
        ("Guided Improvisation", "Імпровізація за підказками"), ("Minimal Movement", "Мінімальне переміщення"), ("Question and Answer", "Запитання й відповідь"), ("Major and Minor Blues", "Мажорний і мінорний блюз"), ("Dominant Seventh Chords", "Домінантсептакорди"), ("Broken Seventh Chords", "Розкладені септакорди"), ("Smooth Chord Changes", "Плавна зміна акордів"), ("Blues Scale Patterns", "Моделі блюзової гами"), ("Blues Syncopation", "Блюзова синкопа"), ("Rhythm Coordination", "Ритмічна координація"), ("12 Bar Blues Chords", "Акорди 12-тактового блюзу"), ("Basic Blues Shuffle", "Основний блюзовий шафл"), ("Chromatic Approach Lick", "Фраза з хроматичним підходом"), ("Chromatic Turnaround", "Хроматичний оборот"), ("Two Hand Turnaround", "Оборот двома руками"), ("Double Stop Lick", "Фраза з подвійними нотами"),
        ("Quarter Notes", "Чвертні ноти"), ("Straight Eighths", "Рівні восьмі"), ("Swing Eighths", "Свінгові восьмі"), ("Triplets", "Тріолі"), ("Root and Fifth", "Основний тон і квінта"), ("Single Bass", "Один басовий тон"), ("Blues Shuffle", "Блюзовий шафл"), ("Seventh Shuffle", "Шафл із септакордами"), ("Walking Bass", "Рухомий бас"), ("Boogie Bass", "Бас бугі"), ("Shell Voicings", "Основні акордові тони"), ("Slow Blues", "Повільний блюз"), ("C Minor Blues Scale", "Мінорна блюзова гама C"), ("C Major Blues Scale", "Мажорна блюзова гама C"), ("G Minor Blues Scale", "Мінорна блюзова гама G"), ("G Major Blues Scale", "Мажорна блюзова гама G"), ("C Blues Scale Patterns", "Моделі блюзової гами C"), ("G Blues Scale Patterns", "Моделі блюзової гами G"), ("C Major and Minor Blues", "Мажорний і мінорний блюз у C"), ("G Major and Minor Blues", "Мажорний і мінорний блюз у G"),
        ("Blues in G", "Блюз у G"), ("Root Position", "Основне розташування"), ("All Inversions", "Усі обернення"), ("Classic Minor Lick", "Класична мінорна фраза"), ("Major Lick", "Мажорна фраза"), ("Blue Note Lick", "Фраза з блюзовою нотою"), ("Repeated Note Lick", "Фраза з повтором ноти"), ("Descending Lick", "Низхідна фраза"), ("Major Minor Lick", "Мажорна й мінорна фраза"), ("Shuffle Lick", "Фраза шафлу"), ("Ending Lick", "Завершальна фраза"), ("Basic Turnaround", "Основний оборот"), ("Blues Ending", "Блюзове завершення"), ("Bass Turnaround", "Басовий оборот"), ("Chromatic Bass", "Хроматичний бас"), ("One Note", "Одна нота"), ("Three Notes", "Три ноти"), ("Minor Blues", "Мінорний блюз"), ("Major Minor", "Мажор і мінор"), ("Free Blues", "Вільний блюз"), ("Echo", "Відлуння"), ("Hand Dialogue", "Діалог рук"), ("Straight in G", "Рівно в G"), ("Swing in G", "Свінг у G"), ("Shuffle in G", "Шафл у G"), ("Major Triads", "Мажорні тризвуки"), ("Chord Voicings", "Акордові розташування"), ("Rhythm", "Ритм"), ("Groove", "Грув"), ("Blues", "Блюз"), ("Bass", "Бас"), ("Scale", "Гама"), ("Lick", "Фраза"), ("Notes", "ноти"), ("G", "G"),
    ],
    "de": [
        ("My First Blues in G Beginner", "Mein erster Blues in G für Anfänger"), ("My First Blues in G Intermediate", "Mein erster Blues in G für Fortgeschrittene"), ("My First Blues in G Performance", "Mein erster Blues in G – Aufführungsversion"),
        ("Guided Improvisation", "Angeleitete Improvisation"), ("Minimal Movement", "Minimale Bewegung"), ("Question and Answer", "Frage und Antwort"), ("Major and Minor Blues", "Dur- und Moll-Blues"), ("Dominant Seventh Chords", "Dominantseptakkorde"), ("Broken Seventh Chords", "Gebrochene Septakkorde"), ("Smooth Chord Changes", "Fließende Akkordwechsel"), ("Blues Scale Patterns", "Bluestonleitermuster"), ("Blues Syncopation", "Blues-Synkopen"), ("Rhythm Coordination", "Rhythmuskoordination"), ("12 Bar Blues Chords", "Akkorde im 12-taktigen Blues"), ("Basic Blues Shuffle", "Einfacher Blues-Shuffle"), ("Chromatic Approach Lick", "Lick mit chromatischem Zielton"), ("Chromatic Turnaround", "Chromatischer Turnaround"), ("Two Hand Turnaround", "Turnaround mit beiden Händen"), ("Double Stop Lick", "Lick mit Doppelgriffen"),
        ("Quarter Notes", "Viertelnoten"), ("Straight Eighths", "Gerade Achtel"), ("Swing Eighths", "Swing-Achtel"), ("Triplets", "Triolen"), ("Root and Fifth", "Grundton und Quinte"), ("Single Bass", "Einzelner Basston"), ("Blues Shuffle", "Blues-Shuffle"), ("Seventh Shuffle", "Septakkord-Shuffle"), ("Walking Bass", "Walking Bass"), ("Boogie Bass", "Boogie-Bass"), ("Shell Voicings", "Akkordgerüste"), ("Slow Blues", "Langsamer Blues"), ("C Minor Blues Scale", "C-Moll-Bluestonleiter"), ("C Major Blues Scale", "C-Dur-Bluestonleiter"), ("G Minor Blues Scale", "G-Moll-Bluestonleiter"), ("G Major Blues Scale", "G-Dur-Bluestonleiter"), ("C Blues Scale Patterns", "Muster der C-Bluestonleiter"), ("G Blues Scale Patterns", "Muster der G-Bluestonleiter"), ("C Major and Minor Blues", "C-Dur- und Moll-Blues"), ("G Major and Minor Blues", "G-Dur- und Moll-Blues"),
        ("Blues in G", "Blues in G"), ("Root Position", "Grundstellung"), ("All Inversions", "Alle Umkehrungen"), ("Classic Minor Lick", "Klassisches Moll-Lick"), ("Major Lick", "Dur-Lick"), ("Blue Note Lick", "Blue-Note-Lick"), ("Repeated Note Lick", "Lick mit wiederholtem Ton"), ("Descending Lick", "Absteigendes Lick"), ("Major Minor Lick", "Dur-Moll-Lick"), ("Shuffle Lick", "Shuffle-Lick"), ("Ending Lick", "Schluss-Lick"), ("Basic Turnaround", "Einfacher Turnaround"), ("Blues Ending", "Blues-Schluss"), ("Bass Turnaround", "Bass-Turnaround"), ("Chromatic Bass", "Chromatischer Bass"), ("One Note", "Ein Ton"), ("Three Notes", "Drei Töne"), ("Minor Blues", "Moll-Blues"), ("Major Minor", "Dur und Moll"), ("Free Blues", "Freier Blues"), ("Echo", "Echo"), ("Hand Dialogue", "Dialog der Hände"), ("Straight in G", "Gerade in G"), ("Swing in G", "Swing in G"), ("Shuffle in G", "Shuffle in G"), ("Major Triads", "Dur-Dreiklänge"), ("Chord Voicings", "Akkordlagen"), ("Rhythm", "Rhythmus"), ("Groove", "Groove"), ("Blues", "Blues"), ("Bass", "Bass"), ("Scale", "Tonleiter"), ("Lick", "Lick"), ("Notes", "Noten"), ("G", "G"),
    ],
    "es": [
        ("My First Blues in G Beginner", "Mi primer blues en sol para principiantes"), ("My First Blues in G Intermediate", "Mi primer blues en sol de nivel intermedio"), ("My First Blues in G Performance", "Mi primer blues en sol para actuación"),
        ("Guided Improvisation", "Improvisación guiada"), ("Minimal Movement", "Movimiento mínimo"), ("Question and Answer", "Pregunta y respuesta"), ("Major and Minor Blues", "Blues mayor y menor"), ("Dominant Seventh Chords", "Acordes de séptima dominante"), ("Broken Seventh Chords", "Séptimas desplegadas"), ("Smooth Chord Changes", "Cambios de acordes fluidos"), ("Blues Scale Patterns", "Patrones de la escala de blues"), ("Blues Syncopation", "Síncopa de blues"), ("Rhythm Coordination", "Coordinación rítmica"), ("12 Bar Blues Chords", "Acordes de blues de 12 compases"), ("Basic Blues Shuffle", "Shuffle básico de blues"), ("Chromatic Approach Lick", "Frase de aproximación cromática"), ("Chromatic Turnaround", "Vuelta cromática"), ("Two Hand Turnaround", "Vuelta con ambas manos"), ("Double Stop Lick", "Frase con dobles notas"),
        ("Quarter Notes", "Negras"), ("Straight Eighths", "Corcheas rectas"), ("Swing Eighths", "Corcheas con swing"), ("Triplets", "Tresillos"), ("Root and Fifth", "Tónica y quinta"), ("Single Bass", "Nota de bajo única"), ("Blues Shuffle", "Shuffle de blues"), ("Seventh Shuffle", "Shuffle de séptimas"), ("Walking Bass", "Bajo caminante"), ("Boogie Bass", "Bajo boogie"), ("Shell Voicings", "Acordes esenciales"), ("Slow Blues", "Blues lento"), ("C Minor Blues Scale", "Escala de blues menor de do"), ("C Major Blues Scale", "Escala de blues mayor de do"), ("G Minor Blues Scale", "Escala de blues menor de sol"), ("G Major Blues Scale", "Escala de blues mayor de sol"), ("C Blues Scale Patterns", "Patrones de la escala de blues de do"), ("G Blues Scale Patterns", "Patrones de la escala de blues de sol"), ("C Major and Minor Blues", "Blues mayor y menor en do"), ("G Major and Minor Blues", "Blues mayor y menor en sol"),
        ("Blues in G", "Blues en sol"), ("Root Position", "Posición fundamental"), ("All Inversions", "Todas las inversiones"), ("Classic Minor Lick", "Frase clásica menor"), ("Major Lick", "Frase mayor"), ("Blue Note Lick", "Frase con nota blues"), ("Repeated Note Lick", "Frase con nota repetida"), ("Descending Lick", "Frase descendente"), ("Major Minor Lick", "Frase mayor y menor"), ("Shuffle Lick", "Frase de shuffle"), ("Ending Lick", "Frase final"), ("Basic Turnaround", "Vuelta básica"), ("Blues Ending", "Final de blues"), ("Bass Turnaround", "Vuelta de bajo"), ("Chromatic Bass", "Bajo cromático"), ("One Note", "Una nota"), ("Three Notes", "Tres notas"), ("Minor Blues", "Blues menor"), ("Major Minor", "Mayor y menor"), ("Free Blues", "Blues libre"), ("Echo", "Eco"), ("Hand Dialogue", "Diálogo entre manos"), ("Straight in G", "Recto en sol"), ("Swing in G", "Swing en sol"), ("Shuffle in G", "Shuffle en sol"), ("Major Triads", "Tríadas mayores"), ("Chord Voicings", "Posiciones de acordes"), ("Rhythm", "Ritmo"), ("Groove", "Groove"), ("Blues", "Blues"), ("Bass", "Bajo"), ("Scale", "Escala"), ("Lick", "Frase"), ("Notes", "notas"), ("G", "sol"),
    ],
    "it": [
        ("My First Blues in G Beginner", "Il mio primo blues in sol per principianti"), ("My First Blues in G Intermediate", "Il mio primo blues in sol di livello intermedio"), ("My First Blues in G Performance", "Il mio primo blues in sol per l’esibizione"),
        ("Guided Improvisation", "Improvvisazione guidata"), ("Minimal Movement", "Movimento minimo"), ("Question and Answer", "Domanda e risposta"), ("Major and Minor Blues", "Blues maggiore e minore"), ("Dominant Seventh Chords", "Accordi di settima di dominante"), ("Broken Seventh Chords", "Accordi di settima arpeggiati"), ("Smooth Chord Changes", "Cambi di accordo fluidi"), ("Blues Scale Patterns", "Schemi della scala blues"), ("Blues Syncopation", "Sincopi blues"), ("Rhythm Coordination", "Coordinazione ritmica"), ("12 Bar Blues Chords", "Accordi blues di 12 battute"), ("Basic Blues Shuffle", "Shuffle blues di base"), ("Chromatic Approach Lick", "Frase di avvicinamento cromatico"), ("Chromatic Turnaround", "Giro cromatico"), ("Two Hand Turnaround", "Giro a due mani"), ("Double Stop Lick", "Frase a doppie note"),
        ("Quarter Notes", "Semiminime"), ("Straight Eighths", "Crome regolari"), ("Swing Eighths", "Crome swing"), ("Triplets", "Terzine"), ("Root and Fifth", "Fondamentale e quinta"), ("Single Bass", "Nota singola al basso"), ("Blues Shuffle", "Shuffle blues"), ("Seventh Shuffle", "Shuffle di settime"), ("Walking Bass", "Basso camminato"), ("Boogie Bass", "Basso boogie"), ("Shell Voicings", "Note essenziali degli accordi"), ("Slow Blues", "Blues lento"), ("C Minor Blues Scale", "Scala blues minore di do"), ("C Major Blues Scale", "Scala blues maggiore di do"), ("G Minor Blues Scale", "Scala blues minore di sol"), ("G Major Blues Scale", "Scala blues maggiore di sol"), ("C Blues Scale Patterns", "Schemi della scala blues di do"), ("G Blues Scale Patterns", "Schemi della scala blues di sol"), ("C Major and Minor Blues", "Blues maggiore e minore in do"), ("G Major and Minor Blues", "Blues maggiore e minore in sol"),
        ("Blues in G", "Blues in sol"), ("Root Position", "Posizione fondamentale"), ("All Inversions", "Tutti i rivolti"), ("Classic Minor Lick", "Frase classica minore"), ("Major Lick", "Frase maggiore"), ("Blue Note Lick", "Frase con blue note"), ("Repeated Note Lick", "Frase con nota ripetuta"), ("Descending Lick", "Frase discendente"), ("Major Minor Lick", "Frase maggiore e minore"), ("Shuffle Lick", "Frase shuffle"), ("Ending Lick", "Frase conclusiva"), ("Basic Turnaround", "Giro di base"), ("Blues Ending", "Finale blues"), ("Bass Turnaround", "Giro di basso"), ("Chromatic Bass", "Basso cromatico"), ("One Note", "Una nota"), ("Three Notes", "Tre note"), ("Minor Blues", "Blues minore"), ("Major Minor", "Maggiore e minore"), ("Free Blues", "Blues libero"), ("Echo", "Eco"), ("Hand Dialogue", "Dialogo tra le mani"), ("Straight in G", "Ritmo diritto in sol"), ("Swing in G", "Swing in sol"), ("Shuffle in G", "Shuffle in sol"), ("Major Triads", "Triadi maggiori"), ("Chord Voicings", "Posizioni degli accordi"), ("Rhythm", "Ritmo"), ("Groove", "Groove"), ("Blues", "Blues"), ("Bass", "Basso"), ("Scale", "Scala"), ("Lick", "Frase"), ("Notes", "note"), ("G", "sol"),
    ],
    "ru": [
        ("My First Blues in G Beginner", "Мой первый блюз в соль для начинающих"), ("My First Blues in G Intermediate", "Мой первый блюз в соль среднего уровня"), ("My First Blues in G Performance", "Мой первый блюз в соль — концертная версия"),
        ("Guided Improvisation", "Импровизация с подсказками"), ("Minimal Movement", "Минимальное перемещение"), ("Question and Answer", "Вопрос и ответ"), ("Major and Minor Blues", "Мажорный и минорный блюз"), ("Dominant Seventh Chords", "Доминантсептаккорды"), ("Broken Seventh Chords", "Разложенные септаккорды"), ("Smooth Chord Changes", "Плавная смена аккордов"), ("Blues Scale Patterns", "Модели блюзовой гаммы"), ("Blues Syncopation", "Блюзовая синкопа"), ("Rhythm Coordination", "Ритмическая координация"), ("12 Bar Blues Chords", "Аккорды 12-тактового блюза"), ("Basic Blues Shuffle", "Основной блюзовый шаффл"), ("Chromatic Approach Lick", "Фраза с хроматическим подходом"), ("Chromatic Turnaround", "Хроматический оборот"), ("Two Hand Turnaround", "Оборот двумя руками"), ("Double Stop Lick", "Фраза с двойными нотами"),
        ("Quarter Notes", "Четвертные ноты"), ("Straight Eighths", "Ровные восьмые"), ("Swing Eighths", "Свингующие восьмые"), ("Triplets", "Триоли"), ("Root and Fifth", "Основной тон и квинта"), ("Single Bass", "Один басовый тон"), ("Blues Shuffle", "Блюзовый шаффл"), ("Seventh Shuffle", "Шаффл с септаккордами"), ("Walking Bass", "Басовое движение"), ("Boogie Bass", "Бас буги"), ("Shell Voicings", "Основные тоны аккордов"), ("Slow Blues", "Медленный блюз"), ("C Minor Blues Scale", "До минорная блюзовая гамма"), ("C Major Blues Scale", "До мажорная блюзовая гамма"), ("G Minor Blues Scale", "Соль минорная блюзовая гамма"), ("G Major Blues Scale", "Соль мажорная блюзовая гамма"), ("C Blues Scale Patterns", "Модели блюзовой гаммы до"), ("G Blues Scale Patterns", "Модели блюзовой гаммы соль"), ("C Major and Minor Blues", "Мажорный и минорный блюз в до"), ("G Major and Minor Blues", "Мажорный и минорный блюз в соль"),
        ("Blues in G", "Блюз в соль"), ("Root Position", "Основное положение"), ("All Inversions", "Все обращения"), ("Classic Minor Lick", "Классическая минорная фраза"), ("Major Lick", "Мажорная фраза"), ("Blue Note Lick", "Фраза с блюзовой нотой"), ("Repeated Note Lick", "Фраза с повтором ноты"), ("Descending Lick", "Нисходящая фраза"), ("Major Minor Lick", "Мажорная и минорная фраза"), ("Shuffle Lick", "Фраза шаффла"), ("Ending Lick", "Заключительная фраза"), ("Basic Turnaround", "Основной оборот"), ("Blues Ending", "Блюзовое окончание"), ("Bass Turnaround", "Басовый оборот"), ("Chromatic Bass", "Хроматический бас"), ("One Note", "Одна нота"), ("Three Notes", "Три ноты"), ("Minor Blues", "Минорный блюз"), ("Major Minor", "Мажор и минор"), ("Free Blues", "Свободный блюз"), ("Echo", "Эхо"), ("Hand Dialogue", "Диалог рук"), ("Straight in G", "Ровно в соль"), ("Swing in G", "Свинг в соль"), ("Shuffle in G", "Шаффл в соль"), ("Major Triads", "Мажорные трезвучия"), ("Chord Voicings", "Расположения аккордов"), ("Rhythm", "Ритм"), ("Groove", "Грув"), ("Blues", "Блюз"), ("Bass", "Бас"), ("Scale", "Гамма"), ("Lick", "Фраза"), ("Notes", "ноты"), ("G", "соль"),
    ],
}

MANUAL_TITLES = {
    "11D_Guided_Improvisation": True,
    "14E_Free_Blues": True,
}

MANUAL_INSTRUCTIONS = {
    "en": "Manual exercise: improvise over the accompaniment. Choose a small group of notes from the G blues vocabulary, leave space, repeat a short motif, and resolve it at the end of the form. There is no single required note sequence.",
    "cs": "Volné cvičení: improvizujte do doprovodu. Vyberte několik tónů z bluesového materiálu v G, nechte mezi nimi prostor, zopakujte krátký motiv a na konci formy jej uzavřete. Není předepsána jediná správná řada tónů.",
    "uk": "Вільна вправа: імпровізуйте під акомпанемент. Оберіть кілька нот із блюзового матеріалу в G, залишайте паузи, повторіть короткий мотив і завершіть його наприкінці форми. Єдиної обов’язкової послідовності нот немає.",
    "de": "Freie Übung: Improvisiere zur Begleitung. Wähle wenige Töne aus dem G-Bluesmaterial, lasse Raum, wiederhole ein kurzes Motiv und löse es am Ende der Form auf. Eine einzige vorgeschriebene Tonfolge gibt es nicht.",
    "es": "Ejercicio libre: improvisa sobre el acompañamiento. Elige pocas notas del vocabulario de blues en sol, deja espacio, repite un motivo breve y resuélvelo al final de la forma. No hay una única secuencia de notas obligatoria.",
    "it": "Esercizio libero: improvvisa sull’accompagnamento. Scegli poche note dal linguaggio blues in sol, lascia spazio, ripeti un breve motivo e risolvilo alla fine della forma. Non esiste un’unica sequenza obbligatoria di note.",
    "ru": "Свободное упражнение: импровизируйте под аккомпанемент. Выберите несколько нот из блюзового материала в соль, оставляйте паузы, повторите короткий мотив и завершите его в конце формы. Единственной обязательной последовательности нот нет.",
}


def texts(values: dict[str, str]) -> dict[str, str]:
    if set(values) != set(LANGUAGES) or any(not value.strip() for value in values.values()):
        raise ValueError("Every localized text must be non-empty in en, cs, uk, de, es, it, ru")
    return {language: values[language] for language in LANGUAGES}


def clean_title(score_path: Path) -> str:
    stem = score_path.stem
    special = {
        "05_Blues_in_G": "Blues in G Beginner Study",
        "08_Shuffle_in_G": "Shuffle in G",
        "08_Straight_in_G": "Straight in G",
        "08_Swing_in_G": "Swing in G",
    }
    if stem in special:
        return special[stem]
    title = re.sub(r"^\d+[A-Za-z]?_", "", stem, count=1)
    title = re.sub(r"_+", " ", title).replace("-", " ")
    # Keep lettered lesson prefixes legible while avoiding duplicated chapter numbers.
    return title.strip()


TITLE_EXACT = {
    "Blues in G Beginner Study": {"cs": "Studijní blues v G pro začátečníky", "uk": "Навчальний блюз у G для початківців", "de": "Bluesstudie in G für Anfänger", "es": "Estudio de blues en sol para principiantes", "it": "Studio blues in sol per principianti", "ru": "Учебный блюз в соль для начинающих"},
    "C Blues Scale Patterns": {"cs": "Vzory bluesové stupnice C", "uk": "Моделі блюзової гами C", "de": "Muster der C-Bluestonleiter", "es": "Patrones de la escala de blues de do", "it": "Schemi della scala blues di do", "ru": "Модели блюзовой гаммы до"},
    "G Blues Scale Patterns": {"cs": "Vzory bluesové stupnice G", "uk": "Моделі блюзової гами G", "de": "Muster der G-Bluestonleiter", "es": "Patrones de la escala de blues de sol", "it": "Schemi della scala blues di sol", "ru": "Модели блюзовой гаммы соль"},
    "C Major and Minor Blues": {"cs": "Durové a mollové blues v C", "uk": "Мажорний і мінорний блюз у C", "de": "C-Dur- und Moll-Blues", "es": "Blues mayor y menor en do", "it": "Blues maggiore e minore in do", "ru": "Мажорный и минорный блюз в до"},
    "G Major and Minor Blues": {"cs": "Durové a mollové blues v G", "uk": "Мажорний і мінорний блюз у G", "de": "G-Dur- und Moll-Blues", "es": "Blues mayor y menor en sol", "it": "Blues maggiore e minore in sol", "ru": "Мажорный и минорный блюз в соль"},
    "Boogie Woogie Bass": {"cs": "Boogie-woogie bas", "uk": "Бас бугі-вугі", "de": "Boogie-Woogie-Bass", "es": "Bajo boogie-woogie", "it": "Basso boogie-woogie", "ru": "Бас буги-вуги"},
}


def localized_title(english: str, language: str) -> str:
    if language == "en":
        return english
    if english in TITLE_EXACT:
        return TITLE_EXACT[english][language]
    replacements = TITLE_PHRASES[language]
    for source, target in replacements:
        english = english.replace(source, target)
    return english


def midi_details(path: Path) -> tuple[float, int, int, int]:
    midi = mido.MidiFile(path)
    tempos: list[float] = []
    note_ons = 0
    note_offs = 0
    for track in midi.tracks:
        for event in track:
            if event.type == "set_tempo":
                tempos.append(mido.tempo2bpm(event.tempo))
            elif event.type == "note_on" and event.velocity > 0:
                note_ons += 1
            elif event.type == "note_off" or (event.type == "note_on" and event.velocity == 0):
                note_offs += 1
    if not tempos:
        raise ValueError(f"MIDI file has no tempo event: {path}")
    bpm = round(tempos[0])
    if abs(tempos[0] - bpm) > 0.05:
        raise ValueError(f"MIDI tempo is not an integer BPM: {path}")
    if note_ons == 0 or note_ons != note_offs:
        raise ValueError(f"MIDI note-on/off imbalance or empty score: {path} ({note_ons}/{note_offs})")
    return float(bpm), note_ons, midi.ticks_per_beat, len(midi.tracks)


def midi_pitch_multiset(path: Path) -> Counter[int]:
    midi = mido.MidiFile(path)
    return Counter(event.note for track in midi.tracks for event in track if event.type == "note_on" and event.velocity > 0)


def musicxml_pitch_multiset(root: ET.Element) -> Counter[int]:
    def child(element: ET.Element, wanted: str) -> ET.Element | None:
        return next((part for part in element if part.tag.rsplit("}", 1)[-1] == wanted), None)

    pitch_classes = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
    pitches: Counter[int] = Counter()
    for note in root.iter():
        if note.tag.rsplit("}", 1)[-1] != "note" or child(note, "rest") is not None:
            continue
        pitch = child(note, "pitch")
        if pitch is None:
            continue
        step = child(pitch, "step")
        octave = child(pitch, "octave")
        alter = child(pitch, "alter")
        if step is None or octave is None or (step.text or "") not in pitch_classes:
            raise ValueError("MusicXML contains a pitched note with incomplete pitch data")
        midi_pitch = pitch_classes[step.text or ""] + (int(alter.text) if alter is not None and alter.text else 0) + 12 * (int(octave.text or "0") + 1)
        pitches[midi_pitch] += 1
    return pitches


def named_hand(value: str) -> str | None:
    normalized = re.sub(r"[^a-z]", "", value.casefold())
    if normalized in {"rh", "right", "righthand", "pianorh", "pianorighthand"} or "righthand" in normalized or normalized.endswith("rh"):
        return "right"
    if normalized in {"lh", "left", "lefthand", "pianolh", "pianolefthand"} or "lefthand" in normalized or normalized.endswith("lh"):
        return "left"
    return None


def classify_musicxml_hand(root: ET.Element) -> tuple[set[str], list[str]]:
    """Use named parts first, then note staff numbers and their clefs."""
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
            number = clef.get("number", "1")
            if sign:
                clefs[number] = sign
        note_staffs: set[str] = set()
        for note in part.iter():
            if note.tag.rsplit("}", 1)[-1] != "note":
                continue
            is_rest = any(child.tag.rsplit("}", 1)[-1] == "rest" for child in note)
            if is_rest or not any(child.tag.rsplit("}", 1)[-1] == "pitch" for child in note):
                continue
            staff = next((child.text for child in note if child.tag.rsplit("}", 1)[-1] == "staff"), None) or "1"
            note_staffs.add(staff)
        if not note_staffs:
            # A named empty hand part is meaningful for a manual improvisation prompt.
            continue
        for staff in note_staffs:
            sign = clefs.get(staff)
            if sign is None and len(clefs) == 1:
                sign = next(iter(clefs.values()))
            hand = "right" if sign == "G" else "left" if sign == "F" else None
            if hand:
                hands.add(hand)
                evidence.append(f"staff {staff} {sign}-clef -> {hand}")
    return hands, evidence


def classify_midi_hands(paths: list[Path]) -> tuple[set[str], list[str]]:
    hands: set[str] = set()
    evidence: list[str] = []
    for path in paths:
        midi = mido.MidiFile(path)
        for index, track in enumerate(midi.tracks):
            notes = any(event.type == "note_on" and event.velocity > 0 for event in track)
            if not notes:
                continue
            label = next((event.name for event in track if event.type == "track_name"), f"track-{index}")
            hand = named_hand(label)
            if hand:
                hands.add(hand)
                evidence.append(f"MIDI {path.name} track {label!r} -> {hand}")
    return hands, evidence


def classify_exercise_hand(xml_root: ET.Element, midi_paths: list[Path]) -> tuple[str, list[str]]:
    score_hands, score_evidence = classify_musicxml_hand(xml_root)
    midi_hands, midi_evidence = classify_midi_hands(midi_paths)
    if score_hands and midi_hands and not midi_hands.issubset(score_hands):
        raise ValueError(f"MIDI hand labels {sorted(midi_hands)} conflict with score hands {sorted(score_hands)}")
    hands = score_hands or midi_hands
    if not hands:
        raise ValueError("Could not infer intended hand from MusicXML clefs/part names or MIDI track names")
    if hands == {"left", "right"}:
        return "both", score_evidence + midi_evidence
    return next(iter(hands)), score_evidence + midi_evidence


def localized_manual_title(title: str) -> dict[str, str]:
    return {language: localized_title(title, language) for language in LANGUAGES}


def build(source: Path) -> tuple[dict[str, Any], dict[str, bytes], dict[str, Any]]:
    if not source.is_dir():
        raise FileNotFoundError(f"Source directory not found: {source}")
    package_files: dict[str, bytes] = {}
    modules: list[dict[str, Any]] = []
    score_count = 0
    score_note_matches = 0
    midi_count = 0
    exercise_midi_count = 0
    exercise_records: list[dict[str, Any]] = []

    for module_index, (module_id, folder_name) in enumerate(MODULES, start=1):
        folder = source / folder_name
        if not folder.is_dir():
            raise FileNotFoundError(f"Missing course module source: {folder}")
        scores = sorted(folder.glob("*.musicxml"), key=lambda path: path.name.casefold())
        if not scores:
            raise ValueError(f"Module contains no MusicXML exercises: {folder}")
        exercises: list[dict[str, Any]] = []
        for exercise_index, score_path in enumerate(scores, start=1):
            score_count += 1
            stem = score_path.stem
            candidates = sorted(folder.glob(f"{stem}_*BPM.mid"), key=lambda path: path.name.casefold())
            if not candidates:
                exact = folder / f"{stem}.mid"
                candidates = [exact] if exact.is_file() else []
            if not candidates:
                raise FileNotFoundError(f"No MIDI variant found for {score_path}")
            variants: list[dict[str, Any]] = []
            for midi_path in candidates:
                bpm, note_on_count, ticks_per_beat, track_count = midi_details(midi_path)
                rel = midi_path.relative_to(source).as_posix()
                archive_path = f"assets/midi/{rel}"
                package_files[archive_path] = midi_path.read_bytes()
                variants.append({"bpm": bpm, "midi": archive_path})
                midi_count += 1
                exercise_midi_count += 1
                exercise_records.append({"path": rel, "bpm": bpm, "notes": note_on_count, "ticks_per_beat": ticks_per_beat, "tracks": track_count})
            variants.sort(key=lambda variant: (variant["bpm"], variant["midi"]))
            score_rel = score_path.relative_to(source).as_posix()
            score_archive_path = f"assets/scores/{score_rel}"
            score_bytes = score_path.read_bytes()
            try:
                xml_root = ET.fromstring(score_bytes)
            except ET.ParseError as exc:
                raise ValueError(f"Malformed MusicXML: {score_path}: {exc}") from exc
            if xml_root.tag.rsplit("}", 1)[-1] not in ("score-partwise", "score-timewise"):
                raise ValueError(f"Unexpected MusicXML root in {score_path}: {xml_root.tag}")
            xml_pitches = musicxml_pitch_multiset(xml_root)
            if not xml_pitches:
                raise ValueError(f"MusicXML has no pitched notes: {score_path}")
            reference = next((path for path in candidates if round(midi_details(path)[0]) == 60), candidates[0])
            if xml_pitches != midi_pitch_multiset(reference):
                raise ValueError(f"MusicXML and reference MIDI pitches differ: {score_path} vs {reference.name}")
            score_note_matches += 1
            hand, hand_evidence = classify_exercise_hand(xml_root, candidates)
            package_files[score_archive_path] = score_bytes
            title_en = clean_title(score_path)
            title_values = {language: localized_title(title_en, language) for language in LANGUAGES}
            exercise_id = f"m{module_index:02d}-e{exercise_index:02d}"
            manual = stem in MANUAL_TITLES
            if manual:
                instructions = {language: MANUAL_INSTRUCTIONS[language] for language in LANGUAGES}
            else:
                instructions = {}
                for language in LANGUAGES:
                    if module_index == 1:
                        cue = DETAILED_CUES[language]["rhythm"][exercise_index - 1]
                    elif module_index == 2:
                        cue = DETAILED_CUES[language]["chords"][exercise_index - 1]
                    elif module_index == 3:
                        cue = DETAILED_CUES[language]["left"][exercise_index - 1]
                    else:
                        cue = DETAILED_CUES[language]["modules"][module_index - 4]
                    note = FOUNDATION_NOTES[language].get("chords" if module_index == 2 else "left" if module_index == 3 else "")
                    note_text = f" {note}" if note else ""
                    instructions[language] = f"{title_values[language]}. {cue}{note_text} {INSTRUCTIONS[language]}"
            exercise = {
                "id": exercise_id,
                "title": texts(title_values),
                "instructions": texts(instructions),
                "score": score_archive_path,
                "hand": hand,
                "variants": variants,
                "repeats": 3,
            }
            if manual:
                exercise["manual"] = True
            exercises.append(exercise)
        modules.append({
            "id": module_id,
            "title": texts({language: MODULE_TITLES[language][module_index - 1] for language in LANGUAGES}),
            "exercises": exercises,
        })

    backing: list[dict[str, Any]] = []
    backing_dir = source / "Backing_Tracks"
    for midi_path in sorted(backing_dir.glob("*.mid"), key=lambda path: path.name.casefold()):
        bpm, note_count, ticks_per_beat, track_count = midi_details(midi_path)
        archive_path = f"assets/backing/{midi_path.name}"
        package_files[archive_path] = midi_path.read_bytes()
        backing.append({"bpm": bpm, "midi": archive_path})
        midi_count += 1
        exercise_records.append({"path": midi_path.relative_to(source).as_posix(), "bpm": bpm, "notes": note_count, "ticks_per_beat": ticks_per_beat, "tracks": track_count})

    if len(modules) != 15 or sum(len(module["exercises"]) for module in modules) != 69:
        raise ValueError(f"Unexpected course shape: {len(modules)} modules, {sum(len(m['exercises']) for m in modules)} exercises")
    if exercise_midi_count != 125 or score_count != 69 or len(backing) != 4:
        raise ValueError(f"Unexpected source counts: {exercise_midi_count} exercise MIDI, {score_count} scores, {len(backing)} backing tracks")

    course = {
        "id": "blues",
        "version": "1",
        "title": texts({
            "en": "Blues Piano: From Groove to Improvisation",
            "cs": "Blues Piano: od groove k improvizaci",
            "uk": "Blues Piano: від груву до імпровізації",
            "de": "Blues Piano: vom Groove zur Improvisation",
            "es": "Blues Piano: del groove a la improvisación",
            "it": "Blues Piano: dal groove all’improvvisazione",
            "ru": "Blues Piano: от грува к импровизации",
        }),
        "guide": texts(GUIDES),
        "modules": modules,
        "backing": backing,
    }
    hand_counts = Counter(exercise["hand"] for module in modules for exercise in module["exercises"])
    audit = {"modules": len(modules), "exercises": 69, "exercise_midi": exercise_midi_count, "musicxml": score_count, "score_note_matches": score_note_matches, "hands": dict(sorted(hand_counts.items())), "backing": len(backing), "midi_total": midi_count, "exercise_records": exercise_records}
    return course, package_files, audit


def deterministic_zip(output: Path, course: dict[str, Any], files: dict[str, bytes]) -> str:
    course_json = (json.dumps(course, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9, strict_timestamps=True) as archive:
        entries = {"course.json": course_json, **files}
        for name in sorted(entries):
            info = zipfile.ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 0
            info.external_attr = 0
            info.flag_bits = 0
            archive.writestr(info, entries[name], compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    return hashlib.sha256(output.read_bytes()).hexdigest()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE, help="Read-only Blues_Piano Complete source directory")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="Output .pmcourse ZIP archive")
    parser.add_argument("--hands-output", type=Path, default=DEFAULT_HANDS_OUTPUT, help="Stable exercise ID to hand mapping JSON")
    args = parser.parse_args()
    course, files, audit = build(args.source)
    sha256 = deterministic_zip(args.output, course, files)
    hand_map = {exercise["id"]: exercise["hand"] for module in course["modules"] for exercise in module["exercises"]}
    args.hands_output.parent.mkdir(parents=True, exist_ok=True)
    args.hands_output.write_text(json.dumps(dict(sorted(hand_map.items())), indent=2) + "\n", encoding="utf-8")
    print(json.dumps({key: value for key, value in audit.items() if key != "exercise_records"}, indent=2))
    print(f"archive={args.output.resolve()}")
    print(f"hands_map={args.hands_output.resolve()}")
    print(f"sha256={sha256}")
    print("source assets are bundled unchanged; source rights metadata was not present")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(f"blues course build failed: {error}", file=sys.stderr)
        raise
