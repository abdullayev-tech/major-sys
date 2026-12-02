# Major 00–99

An offline Android flashcard trainer for a 00–99 peg list (Major system style), built to learn *how well* you know each card, not just *whether* you do.

- **Works with no internet.** All data lives on the phone (IndexedDB). Fonts are bundled.
- **No limits.** Play as long as you like: smart rounds, Endless, 60-second Sprints, real-number drills. The app recommends; it never blocks.
- **Two speeds.** ⚡ *Insta*: tap before the bar runs out (default 3 s) or it counts as not known. *No limit*: think, then rate Forgot / Hard / Good / Easy.
- **Two directions.** Number → picture and picture → number (keypad or 4 choices) are tracked as separate skills. Every card has an emoji so it is recognised at a glance.
- **🎯 Daily 3.** Three cards a day learned deeply: studied with the cards they get mixed up with, linked into one story, repeated 4 times over the day, then seen again in the next two days' deck. On top of normal practice, never instead of it.
- **# Numbers.** Speed Numbers the way memory athletes (and the mentor's sheets) do it: rows of 40 digits read 4 at a time (one journey stop, two pictures), memorised against the clock, written back on an empty grid, scored by competition rules. *Picture hints* put the stop's two numbers above Next: tap one when its picture won't come. Every finger move, peek and key press is saved, so the app finds the pairs you write wrong, the ones you have to look at, and the ones that slow you down.
- **Smart reminders.** Local notifications planned from the memory model ("12 cards ready to review · fading first: 47 · 87 · 15").
- **Everything is logged and exportable** (CSV or JSON, per table), and cards can be edited by hand or imported/patched from CSV/JSON, e.g. output from an AI chat.

## Install on the phone

Every push to `main` builds an APK in GitHub Actions and publishes it as the **latest release**:

```
https://github.com/abdullayev-tech/major-sys/releases/latest/download/major99.apk
```

Open that link on the phone and install (allow "install unknown apps" for your browser once). Installing a newer build over the old one **keeps all progress**, as long as every build is signed with the same key (see below).

The APK is also attached to each workflow run under *Artifacts*.

### Moving to a new version (or phone)

Settings → *Your data* → **1 · Save everything** writes one file with everything (cards, memory, every answer, rounds, drills, Daily 3, number sheets, events, settings). Send it to Telegram/Drive. Install the new version (uninstall the old one first if Android refuses the update), open the app and tap **Restore my backup** on the first screen. Backups from any older version work: on the way in, cards get the current fixes and the built-in card list upgrade.

### Signing (one-time setup)

Android only lets an update install over an existing app if both are signed with the same key. The key lives outside git (`keys/`, ignored) and CI reads it from repository secrets:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | `base64 -i keys/release.p12` |
| `ANDROID_KEYSTORE_PASSWORD` | from `keys/keystore.env` |
| `ANDROID_KEY_ALIAS` | `major99` |

```sh
gh secret set ANDROID_KEYSTORE_BASE64 < <(base64 -i keys/release.p12)
gh secret set ANDROID_KEYSTORE_PASSWORD --body "$(grep PASSWORD keys/keystore.env | cut -d= -f2)"
gh secret set ANDROID_KEY_ALIAS --body major99
```

**Back up `keys/` somewhere safe** (password manager, private drive). If it is lost, the next APK can't update the installed app; you would export a full backup in the app, uninstall, install, and restore.

Without the secrets the workflow still builds, but with a throw-away debug key (it warns you).

## How the "brain" works

Code: [src/core/](src/core/). Tests: [tests/core.test.ts](tests/core.test.ts).

**1. Memory, per card *and* per direction (FSRS-5).** Each facet (`07:n2i`, `07:i2n`) has a *stability* S (days until recall chance falls to 90 %) and a *difficulty* D (1–10). Recall chance after t days is `R = (1 + 19/81 · t/S)^-0.5`. Successes grow S (more when the recall was harder, i.e. R was lower), misses shrink it. This is the FSRS-5 model modern Anki uses, with its published default weights ([fsrs.ts](src/core/fsrs.ts)).
- *Same-day repeats* (drills, retries in a round) use FSRS's short-term rule, damped by S^-0.1 so drilling a card ten times in one afternoon can't fake a month of memory.
- *Personal memory factor k*: once a day the app fits k by maximum likelihood on your own reviews after gaps of 1+ day (shrunk toward 1 while data is thin). k > 1 means your memory holds longer than average, so reviews are spaced further apart. When k moves, the whole history is replayed.

**2. Speed (fluency).** Every tap is timed: *recall time* (card shown → first tap / first digit / choice) and *decision time* (→ rating button). Recall times feed a smoothed log-latency per facet. This is how the app tells "known" apart from "instant".

**3. The rating the model gets is not always the button you pressed** ([memory.ts](src/core/memory.ts)):

| Situation | Rating used |
| --- | --- |
| "Easy" but recall took > 6 s | Good (*easy-but-slow*) |
| "Good" but recall took > 15 s | Hard |
| "Easy" within 1.5 s | Easy + 20 % stability bonus (*easy-instant*) |
| Insta: tapped in the first half of the bar | Easy |
| Insta: no tap in time | Forgot (*timeout*) |
| Picture → number: right within 2 s / 6 s / slower | Easy / Good / Hard |
| Wrong number | Forgot, and the confusion pair is recorded |

Both the pressed button (`raw`) and the rating used (`rating`, `reason`) are logged.

**4. Strength score (0–100) per card**: 40 % recall chance now + 20 % recall chance 14 days from now (so a card learned yesterday doesn't look as strong as one that has held for months) + 25 % speed + 15 % recent accuracy (weighted to the latest answers). Both directions are combined with more weight on the weaker one. *Solid* needs stability of 1+ week; *mastered* needs a score of 85+ **and** stability of 3+ weeks.

**5. Which cards a round gets — and nothing ever stops you** ([scheduler.ts](src/core/scheduler.ts)). There are no daily caps and no locked buttons; the app only *recommends*.
- *Smart round*: cards whose recall chance has fallen to your target (most forgotten first) → the other direction of cards you know → new cards (Settings: a few / half / most / as many as fit of the free room) → extra practice on your weakest cards. Cards answered in the last 15 min and instant-Easy cards go last, so "too easy" cards don't crowd out the ones you need.
- *Endless*: never ends; keeps serving the best next card and never repeats the last few.
- *60-s Sprint*: as many right answers as you can in one minute, against your personal best.
- *Real numbers*: a 4–40 digit number appears, you build the story, then type it back. Lost pairs are listed and can be drilled straight away; attempts are logged in the `drills` table.
- *Numbers tab (Speed Numbers)*: pick 1, 2, 5 or 10 rows of 40 and 1, 2 or 5 minutes. The sheet shows groups of 4; the yellow finger marks your stop, *Next* moves it (or tap a group), and your journey's stop name can show beside it while the journey is new (*My journey*, one stop per line). With *Picture hints* on, the stop's two numbers sit above Next; tap one to see its picture (emoji and name), tap again to hide it. For a number you know well (score 80+, not missed or peeked at on a sheet in the last two weeks) it first asks *Show 47?*, so a slip of the thumb can be cancelled. Each show, hide, question and cancel is logged with its time. *Recall* (or the clock) ends memorising; you write the digits back on an empty grid with the keypad (*Skip* leaves a gap, tap any cell to jump). Scoring is the championship rule: a clean row of 40 is 40 points, one mistake or gap 20, two or more 0, and the last row counts only what you wrote (all right = that many, one mistake = half). The result: points, digits right and peeks; then your journey as tiles, row by row like the sheet, each stop's two pairs as you wrote them, coloured right / right after a peek / wrong / empty / not reached. The checklist button adds the right pair under every wrong or empty one. Tap a stop for its pictures, what you wrote instead (mixed up or swapped), whether you peeked, and its time. Then the rows' points and a short coach: what cost points (a slip that halved a row, a picture still lost after a peek, swapped pairs, mix-ups, a stop that came back empty), which peeks paid off, the slowest stop, with one-tap drills. After a clean full sheet the next size is suggested, never forced. Across sheets the tab shows *Pairs you write wrong*, *Pairs you peek at* (Insta drill) and *Pairs that slow you down*: a stop's time is two pictures, so each pair's own time is estimated over all the stops it appeared in (stop time ≈ its pace + its partner's pace, solved over every sheet). Pairs missed twice or more in the last two weeks, peeked at twice or more, or clearly slow, are suggested for Daily 3. A peeked pair still scores: the sheet just shows how many peeks it had. A sheet stopped half way (or left when the app closes) is kept as unfinished with everything it logged.
- *Weakest 10 / 30 / 50*, *New +10 / +20 / all* (continues past your chosen range when it runs out), *Range* (e.g. a fast Insta placement run over 00–79 you already know), *Mix-ups* (pairs you confused, back to back).
- A miss comes back 3 cards later until you get it. Missed again? Asking blind again rarely works (28 % on the 2nd retry in the owner's log), so it is first shown face up (*look again*, logged as an event), then asked 3 cards later. Cards you mix up are slotted next to each other.
- A smart round takes at most **2 cards that keep failing** (forgotten 3+ times, or missed in 40 %+ of 5+ answers), so they can't sink a whole round; Daily 3, Weakest and Mix-ups still serve them. Nothing is capped: if little else is left, they fill the round.
- *Don't know* (number → picture) shows the answer at once instead of waiting for the Insta bar; on the keypad it saves a guess from being logged as a mix-up.
- *🎯 Daily 3* ([daily.ts](src/core/daily.ts)): the app suggests the 3 cards that need it most (pictures that keep failing, mix-ups, slow, fading; new cards when few are known), never two look-alikes, skipping the last two days' picks; any can be swapped. *Study*: each card face up with its link, letter code, and its look-alikes side by side (real mix-ups first, then the numbers its "watch out" note names); a leech with a backup offers to switch. *Story*: link the three pictures in order; that is also "today's number" (e.g. 82 86 92), typed back later from the story alone. *Reps*: 4 short quizzes (both directions, each picture followed by its look-alike) at now, +10 min, +1 h, +3 h after the previous one; a reminder comes for the next rep; playing in between is allowed and logged but doesn't count. *Deck*: today's 3 + yesterday's 3 + the day before's 3 + the 11 cards they get mixed up with or you miss most = 20.
- *Coach tips* on the Learn screen suggest the most useful next step (fading cards, too many new cards today, mix-ups, slow cards, try real numbers) — suggestions only.
- Every answer is saved the instant it's given; closing the app at 23/40 loses nothing.

**6. Diagnoses and insights** ([analytics.ts](src/core/analytics.ts)). Per card: *leech* (forgotten 4+ times → change the picture), *mixed up with XX*, *slow but sure*, *one-way* (strong one direction only), *over-confident Easy*, *fading*, *automatic*. Across the deck: weakest digit/letter, which picture types stick for you (Letters vs Number fact vs Shape...), best time of day, fatigue point inside a round, insta-vs-thinking gap, honesty of your "Easy", week-on-week speed, rounds abandoned.

**7. Reminders** ([notify.ts](src/core/notify.ts)). The app knows each card's forgetting curve, so it can predict how many cards will be due at any future time. On every change and when the app goes to the background it re-plans the next 7 days: your chosen times, only when something is due (one daily "learn new" nudge while new cards remain), skipped when you already practised today, plus one *fading alert* when 10+ cards fade with no reminder coming within 8 hours (never in quiet hours). Reminder taps are logged.

## Your data

Settings → *Your data*. Send files to the share sheet (Drive, Telegram...) or straight to `Documents/Major99/`.

| Export | One row per |
| --- | --- |
| `card_stats` | number: level, score, recall now, stability, difficulty, fluency, typical time, insta hits, lapses, confusions, diagnosis |
| `reviews` | answer: `shownAt`, `actAt`, `ratedAt`, `recallMs`, `decideMs`, `limitMs`, `timedOut`, `answer`, `raw`, `rating`, `reason`, model state before/after (`rBefore`, `sBefore`, `sAfter`, `ivDays`...), `pos` in round, `repeat`, hour, weekday |
| `sessions` | round: focus, mode (round / endless / sprint), speed, direction, planned vs answered, correct, abandoned |
| `drills` | real-number attempt: number shown, what you typed, study and recall time, pairs lost, peeks (`daily` = the day, for "today's number") |
| `sheets` | Speed Numbers sheet: size, time allowed, time used, time up or not, digits reached, digits per minute, write time, points per row, mistakes per row, wrong pairs, and the raw logs: `finger_log` (`ms:group` for every finger move, `-1` = memorising ended) and `key_log` (`ms:cell:key`, key = digit, `x` delete, `s` skip, `c` jumped there); `hints_on`, `peeks`, `peeked_pairs` and `peek_log` (`ms:pair:1` shown, `ms:pair:0` hidden, `ms:pair:2` asked first because you know it well, `ms:pair:3` cancelled; pair 0 = digits 1-2) |
| `sheet_pairs` | pair on a sheet: its row and stop (and stop name), time on that stop the first time and in total, visits, the last stop flag, hints on and times peeked, what you wrote, right or wrong, its state (`ok`, `peek`, `bad`, `empty`, `not`) and whether it was swapped, time to write it. The table to find slow and missed pairs in a spreadsheet |
| `daily` | Daily 3 day: the 3 cards, why they were suggested, your story, reps done and when, answers that day, strength then and now |
| `facets` | raw memory state per number and direction |
| `cards` | card content (re-importable) |
| `events` | app open/resume/pause, tab switches, reminder taps, edits, imports, exports, setting changes, sheet start / recall / finish / stop / app hidden mid-sheet, journey edits |

*Full backup* writes everything to one JSON file; *Restore a full backup* reads it back.

## Editing cards

The built-in list is **V7** (V5, 2026-11-30: 15 Tesla, 78 Zebra, 82 Banana, 86 Burger, 89 Baqa replace year-fact pictures; V6, 2026-12-01: new emojis for 25 27 35 43 48 61 81 83 87, 84 Bahmal yostiq replaces Tetris, shorter titles for 74 92 98; V7: 25 Nest termite instead of the Nest One tower, same N-S link so its memory is kept). On update, and when an older backup is restored, the steps in [card-upgrades.json](src/data/card-upgrades.json) run oldest first: every card still exactly as the version before had it is upgraded; a new picture starts its memory again (its answers stay in the log); cards you changed yourself are left alone, and so is an emoji you picked. A card with a new picture is not left behind the backlog: smart rounds bring in up to 2 of them each time until they have been met. A backup written like "Tetris (1984)" keeps the bracket as its link when you swap to it.


- **By hand**: Cards → tap a card → *Edit card*. A changed picture can optionally reset that card's memory (its history stays in the log). *Use the backup picture* asks first, keeps the old picture as the backup (pressing it again switches back exactly), and gives a backup like "Tesla (T-S)" a letter link.
- **Import / patch**: paste or pick CSV / JSON. Columns: `n, title, emoji, scene, link, type, risk, watch, backup, notes` (the spreadsheet format `No., Image = "Picture — scene", Link, Link type, Risk, Watch out, Backup` works too); only `n` is required, and aliases like `number`, `name`, `connection` work. *Patch* changes only non-empty fields; *Replace* overwrites all of them; `-` clears a field. You see every change before it's applied. Excel's `7` for `07` and `;`-separated CSVs are handled.
- **With an AI**: *Copy prompt + my cards* puts a ready-made prompt (format, rules, your letter code, your current list) on the clipboard. Paste it into any chat, say what you want, and paste the answer back into Import.

## Develop

```sh
npm install
npm run dev        # browser at http://localhost:5173 (no reminders/haptics there)
npm test           # unit tests
npm run build      # type-check + bundle into dist/
npx cap sync android && (cd android && ./gradlew assembleRelease)   # needs JDK 21 + Android SDK
```

Stack: Capacitor 8 (Android shell), Preact + TypeScript, Vite, IndexedDB. Plugins: local-notifications, filesystem, share, clipboard, haptics, app.
