# Klatschen mit Miau Miau

A small web app (in German) for a 6-year-old who learns piano. It teaches the four note values by clapping and speaking them. There is no piano keyboard.

| Note | Beats | She says |
|---|---|---|
| Ganze Note | 4 | Ta-a-a-a |
| Halbe Note | 2 | Ta-a |
| Viertelnote | 1 | Ta |
| Achtelnote | ½ | Ti (two with a Balken: Ti-ti) |

Every step works the same way:

1. **Hear and see.** Miau Miau performs a row of notes: a soft click on every beat, a glockenspiel note with a soft tone held for the note's length, the syllable spoken, the note lit and its bar filling for exactly as long as it lasts. The little cat hops from note to note for Ta and Ti and glides, stretched long, for Ta-a and Ta-a-a-a. Each note is as wide as it is long.
2. **Her turn.** She claps it (`clap` steps) or speaks it (`speak` steps), into the microphone or on the Klatsch-Pfote: tap = clap, press and hold = a held note.
3. Right: the kitten claps and the next step comes. Not right: Miau Miau says what was off and shows it again. A finished lesson earns a star.

Lessons: Ta und Ti-ti, Ta-a, Ta-a-a-a, Alle gemischt, Alle meine Entchen, Hänschen klein. In the last three the syllables under the notes are hidden on her turn, so she has to read the note itself. Lessons and patterns are the `LESSONS` list at the top of `app.js`.

## Run

Any static server works; there is no build step.

```sh
pnpm start       # http://localhost:5174 (the desktop mic works on localhost)
pnpm test        # rhythm logic tests (node --test)
```

On a phone the microphone only works over HTTPS, so host the folder on any static host (GitHub Pages, Netlify, Cloudflare Pages). Without a microphone the Klatsch-Pfote does everything.

The mic sound stays on the device. Nothing is recorded or sent. Stars are kept in the browser (`localStorage`, key `miau-klatschen-done`).

## How it is judged

All of it is in `rhythm.js` (no DOM, tested in `rhythm.test.mjs`).

- **Tempo:** her own. It is the median of gap ÷ note length over the pattern, so any steady speed between 200 and 2000 ms per beat counts, and clapping every note equally long does not pass.
- **Clapping:** only the gaps between claps are checked, each may be off by 35 %. The last note's length can't be heard, so clapped patterns never end on a long note.
- **Speaking:** the gaps (42 %), and how long each syllable sounds: a Ta-a or Ta-a-a-a must sound for at least 55 % of its length, so a Ta-a-a-a has to be held longer than a whole Ta-a. The last note may not be held much too long either.
- **Microphone:** a clap is a sudden jump in loudness; a syllable is a stretch of sound above a threshold, and a new one starts after a pause or a clear dip. The mic is ignored while the app itself makes sound, and for the rest of a turn once she uses the Pfote.

**The mic thresholds are first guesses and have not been tried on her device.** They are all in `TUNING` at the top of `rhythm.js`. Turning the microphone on asks for one loud clap and fits the loudness thresholds to the room; the timing numbers stay as they are.

## The kitten

`assets/kitten-huepfen.mp4` (hopping: lesson start, and when she taps the kitten), `kitten-klatschen.mp4` (a pattern was right), `kitten-geschafft.mp4` (a star). Every clip starts and ends facing the front, so one clip follows another without a jump. Where the clips can't play, the drawn cat is shown instead.

## The voice

Every line Miau Miau says is a recorded clip in `assets/voice/`. The file name comes from the text through `clipName()` in `rhythm.js`. If a clip is missing, the device's built-in voice reads the line instead, so the app works before the clips exist.

These lines have no clip yet:

| Line | File in `assets/voice/` |
|---|---|
| Die Viertelnote heißt Ta. Zwei Achtelnoten mit Balken heißen Ti-ti. Die sind doppelt so schnell! | `die-viertelnote-heisst-ta-zwei-achtelnoten-mit-balken-heisse.mp3` |
| Die halbe Note hat einen weißen Kopf. Sie heißt Ta-a und dauert zwei Schläge. | `die-halbe-note-hat-einen-weissen-kopf-sie-heisst-ta-a-und-da.mp3` |
| Die ganze Note hat keinen Hals. Sie heißt Ta-a-a-a und dauert vier Schläge. Ganz lang! | `die-ganze-note-hat-keinen-hals-sie-heisst-ta-a-a-a-und-dauer.mp3` |
| Jetzt alle Noten durcheinander. Schau genau hin! | `jetzt-alle-noten-durcheinander-schau-genau-hin.mp3` |
| Alle meine Entchen! Sprich das Lied auf Ta. | `alle-meine-entchen-sprich-das-lied-auf-ta.mp3` |
| Hänschen klein! Sprich das Lied auf Ta. | `hanschen-klein-sprich-das-lied-auf-ta.mp3` |
| Jetzt du! Klatsch! | `jetzt-du-klatsch.mp3` |
| Jetzt du! Sprich! | `jetzt-du-sprich.mp3` |
| Fast! Da fehlen noch Noten. Hör noch mal zu. | `fast-da-fehlen-noch-noten-hor-noch-mal-zu.mp3` |
| Fast! Die lange Note war zu kurz. Halt sie länger aus! | `fast-die-lange-note-war-zu-kurz-halt-sie-langer-aus.mp3` |
| Klatsch einmal ganz laut! | `klatsch-einmal-ganz-laut.mp3` |
| Super, ich höre dich! | `super-ich-hore-dich.mp3` |
| Ich habe nichts gehört. Nimm einfach die Klatsch-Pfote! | `ich-habe-nichts-gehort-nimm-einfach-die-klatsch-pfote.mp3` |
| Ta | `ta.mp3` |
| Ta-a | `ta-a.mp3` |
| Ta-a-a-a | `ta-a-a-a.mp3` |
| Ti-ti | `ti-ti.mp3` |

The four syllables are spoken in the demo, each starting exactly on its note (a missing one stays silent; the device voice can't keep time). A clip longer than its note is faded out at the note's end.

These already have clips, copied from the piano app: "Genau im Rhythmus!", "Geschafft! Du bekommst einen Stern!", "Fast! Der Rhythmus war noch nicht ganz richtig. Hör noch mal zu.", "Okay, ich höre nicht mehr zu.", "Ich kann dich nicht hören. Frag einen Erwachsenen, ob er das Mikrofon erlaubt."

To add a line, generate it with ElevenLabs v4, voice "Tilly Bramble" (via Magnific), with the text prefixed by `[cheerful, playful, cute little kitten voice]`. Then trim the silence and save it under its file name:

```sh
T='silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05'
ffmpeg -i in.mp3 -af "$T,areverse,$T,areverse" -ac 1 -b:a 64k assets/voice/<clip-name>.mp3
```

## Der Katzenkuchen

The first lesson shows where the names come from: one cake always lasts four beats. Mama Katze eats it alone (Ganze, Ta‑a‑a‑a), 2 kittens get halves (Ta‑a), 4 get quarters (Ta), 8 get eighths (Ti‑ti). Each slice fades while its note sounds. New voice lines: the lesson intro and the four step lines in `LESSONS` (`app.js`).
