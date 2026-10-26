# Voice

A design for dictating mail in Dispatch: saying a message, a reply or an instruction to Write with AI instead of typing
it, in German or English, with the keyboard still in charge, on the Mac, Windows and Linux. Phases 1 to 3 are built (see *Phases* at the end); live providers, recipients and
search by voice are not. It builds on what is here: the composer's Markdown body and its one-step undo of what AI wrote
([Composer.tsx](../ui/src/compose/Composer.tsx)), the ⌘J line ([Ai.tsx](../ui/src/settings/Ai.tsx), `WriteBar`) and the prompts in
[write.js](../server/ai/write.js), the lines of JSON that AI streams to the page, `shown` and `computer` in
[keys.ts](../ui/src/keys.ts) and [platform.ts](../ui/src/platform.ts) for keys and words off the Mac, and permissions asked for
when they are first wanted, as Save to contacts asks.

Each system already lets people dictate into Dispatch: Dictation on the Mac (System Settings → Keyboard) and voice
typing on Windows (`Win+H`) type into any text field, the composer's included; Linux has nothing of the kind. What
Dispatch can add is what they can't know: a key that works the same everywhere in the app and on every system, a reply
started by voice from the conversation, spoken words that become an instruction to Write with AI or a question to Ask
your mail, the language of the conversation, commands that write Markdown, and a tidy-up in the user's own tone. The
systems' own dictation stays as it is beside it.

## Where dictation is used

| Where | What the words become | Phase |
|---|---|---|
| The composer's message | Text at the caret, above the signature, as typed text would be | 1 |
| A reply, from reading | The same, in a reply `⌘D` opens and starts listening in | 1 |
| The ⌘J line in the composer | The instruction to Write with AI: "reply that Thursday works, but only after four" | 3 |
| The ⌘J line in reading and in the list | A question about the conversation, or to Ask your mail | 3 |
| The subject | Text, without the commands, and without a full stop at the end | 3 |
| To, Cc and Bcc | Names, matched to the suggestions `AddressInput` already makes; a name that matches none stays typed out, never guessed into an address | 4 |
| Search (`/`) | Words, or with `?` first, a search said as you'd say it | 4 |

So the rule is short: **`⌘D` (`Ctrl+D` on Windows and Linux) dictates into the line the caret is in.** Where no line
has it, reading a conversation, it opens a reply first. Spoken instructions to AI need nothing new: `⌘J`, then `⌘D`.
Below, keys are written as on the Mac; `shown` writes them as `Ctrl+…` elsewhere, as everywhere in Dispatch.

## How speech becomes text

| | Apple's on-device recognition (SpeechAnalyzer) | Whisper (whisper.cpp) | The systems' own dictation APIs on Windows and Linux | Web Speech API in Electron | A speech provider, with your own key |
|---|---|---|---|---|---|
| Systems | macOS 26 and later; `SFSpeechRecognizer` on 12–15 | Mac, Windows, Linux | Windows' `Windows.Media.SpeechRecognition`; Linux has none | All | All |
| Where the audio goes | Nowhere: no network call | Nowhere | To Microsoft: dictation on Windows needs its *Online speech recognition* | To Google | To the provider picked (Groq, Mistral, OpenAI, ElevenLabs…), with the user's key |
| Offline | Yes, once the language's model is there | Yes | No, for free dictation | No | No |
| German and English | Both, one language at a time | Both, and either within one sentence | Both | Both | Both, and mixed |
| Punctuation | Yes | Yes | Yes | Yes | Yes |
| Accuracy | Close to Whisper's large models; best of those tested in German in one benchmark | Best on device with `large-v3-turbo`; `small` falls off in German | Good | Good, when it works | Best, with names given as a prompt or as key terms |
| Live words while speaking | Yes: volatile results, then final ones | Not natively: the phrase so far, heard again every second or so | Yes | Yes | Phrase by phrase over OpenAI's file API; live over a provider's realtime API |
| What Dispatch carries | A Swift helper well under a megabyte; macOS keeps the models | A binary of a few MB per system, and a model of 190–574 MB downloaded when first wanted | A native module for WinRT | Nothing | Nothing; it costs $0.04 to $0.75 an hour of speech |

Notes on each:

- **The Web Speech API is ruled out.** Chromium sends the audio to a Google service, and Electron's builds have long met
  a `network` error there, as they don't carry Chrome's keys for it. Chrome's newer on-device mode (`processLocally`,
  `SpeechRecognition.available()` and `install()`) depends on language packs Chrome fetches through its own component
  updater; Brave, another Chromium without Google's services, reports them never arriving, and Electron should be
  expected to behave the same. Either way it would send what the user says to Google without their choosing it.
- **Windows' own recognition is ruled out too.** Its free dictation runs only with *Online speech recognition* on in
  Settings → Privacy & security → Speech, which sends the voice to Microsoft; with it off, only commands from a fixed
  grammar work on the device. Voice typing (`Win+H`) is the same service. Organisations often turn the setting off by
  policy, which would leave dictation dead at work.
- **Linux has no system speech service** to ask. Vosk is small (45 MB for German) and streams, but writes no
  punctuation without a 1.1 GB model beside it and is less accurate than Whisper, which makes it poor for mail.
- **Apple's SpeechAnalyzer** (with `SpeechTranscriber`, new in macOS 26) runs on the Mac, is built for long dictation,
  and gives volatile results that firm up into final ones. Its models are system assets, fetched through
  `AssetInventory` on first use and shared with other apps, so Dispatch packages none. `DictationTranscriber` beside it
  covers languages `SpeechTranscriber` lacks. JavaScript can't reach it: it needs a small native helper.
- **Whisper** runs everywhere, offline, with punctuation, and is the best at German and English mixed in one sentence.
  It costs a model download several times Dispatch's own size, and while it runs, memory and battery, more on a
  laptop without a GPU it can use. `large-v3-turbo` quantised to `q5_0` is 574 MB; `small` at `q5_1` is 190 MB.
  whisper.cpp builds for all three systems, on the CPU and on Vulkan, Metal or CUDA where there is one.
- **A speech provider** is the most accurate and needs nothing packaged or downloaded, but sends the user's voice to a
  cloud service, which AI.md's rules allow only when asked for. See below.

### Speech providers, with your own key

As with AI, there is no Dispatch server and no Dispatch account: the user brings a key, and the voice goes from the
computer to the provider picked, and nowhere else. Many sell speech-to-text alone, cheaply enough that dictating ten
minutes a day, about five hours a month, costs between twenty cents and a few dollars:

| Provider | Live words while speaking | German | List price an hour of speech | Its API |
|---|---|---|---|---|
| Groq (Whisper `large-v3-turbo`) | No: files | Yes, and mixed | about $0.04; each request counts as at least 10 s | OpenAI's |
| Mistral (Voxtral Transcribe 2) | Yes: Voxtral Realtime, about half a second behind | Yes, among 13 | $0.18 for files, $0.36 live | Its own; close to OpenAI's for files |
| OpenAI (`gpt-transcribe`, `gpt-live-transcribe`) | Yes | Yes | about $0.36 (Whisper's old rate) | Its own, which the others copy |
| ElevenLabs (Scribe v2) | Yes, about 150 ms behind | Yes | $0.22–0.27 for files, $0.39 live | A WebSocket of its own |
| Deepgram (Nova-3) | Yes, under 300 ms | Yes, multilingual | $0.29–0.75 by plan | A WebSocket of its own |
| AssemblyAI (Universal) | Yes | Yes, switching between languages | $0.15–0.62 | A WebSocket of its own |
| Gemini | Not for dictation | Yes | by tokens | Audio in a request |

The prices come from comparisons that disagree with each other by up to a half, and change; Settings shows none of them,
as AI's month shows tokens rather than money. Anthropic's API takes no audio.

They come in two kinds, and Dispatch speaks them in two ways:

- **OpenAI's transcription API** (`POST /v1/audio/transcriptions`), which OpenAI, Groq and Whisper servers on the
  computer speak, and Mistral nearly. One adapter covers them all, as *Other (OpenAI-compatible)* covers Ollama for
  text, with the address and the model to fill in. It takes whole files, so Dispatch sends each phrase as it ends: the
  voice-activity detection Whisper already needs cuts at each pause, and the phrase goes as a short WAV with the
  conversation's names as its `prompt`. Nothing shows grey while speaking; each phrase comes in whole, about half a
  second after the pause. This is the first kind built.
- **Realtime APIs**, each a WebSocket of its own: Mistral's Voxtral Realtime, ElevenLabs', Deepgram's, AssemblyAI's,
  OpenAI's. They give `volatile` and `final` words as Apple's recognition does, so the strip shows grey words. Each is an
  adapter of its own, so only a few are built, later: Voxtral Realtime first, as Mistral is European and cheap, then
  ElevenLabs, the quickest; both are good in German.

The key is the speech provider's own, kept as the AI key is (`setSecret('speech:groq', key)`, sealed with
`safeStorage`, shown as "gsk_…4f2a" with *Check*, *Replace* and *Remove*, never given back to the page). An OpenAI or
Gemini key already in Settings → AI is offered instead of asking for it again. The page never talks to the provider:
audio goes to the local server, which sends it on, as AI's requests do.

**Recommendation: Apple's recognition on the Mac, Whisper on Windows and Linux, and a speech provider with the user's
own key as the choice beside them on all three,** behind one engine interface, with the audio taken in the page on
every system. The first two keep what Dispatch promises, that nothing leaves the computer unless the
user sends it somewhere, and both work offline. On the Mac, Apple's costs nothing to package or download and is as
good as Whisper in German; off it, Whisper is the only engine that is private, offline, punctuated and good enough.
A provider is never the default, as a dictated draft is mail not yet sent, but on a slow PC it is the better choice:
Groq costs a few cents a month, is faster and more accurate than Whisper on a laptop's CPU, and needs no download. So the
first `Ctrl+D` on Windows and Linux offers both.

That makes Whisper a second engine on the Mac at no further cost: Settings offers it there for people who mix
languages. The fallbacks:

1. **macOS 12 to 15:** the helper with `SFSpeechRecognizer` and `requiresOnDeviceRecognition`, starting a new task at
   each pause. Where the language's on-device model is missing, it says so and offers to open System Settings →
   Keyboard → Dictation, where macOS downloads it, or Whisper instead; it never quietly falls back to Apple's servers.
2. **A slow PC:** Whisper's `small` model in place of `turbo`. Where an answer takes over twice as long as what was
   said, the strip says so once and offers Settings → Writing, where the smaller model is picked.
3. **A speech provider, by choice,** on any system: Settings → Writing → Dictation → *Recognise speech with* →
   *A speech provider*, with the provider, its key and a line saying the voice then goes there.

### One path for the audio

The page takes the microphone with `getUserMedia({ audio: true })` on every system, makes it 16 kHz mono PCM in an
`AudioWorklet` (which also gives the loudness the strip shows), and posts it to the local server a quarter second at a
time, one post after another, with the token the page was opened with, which `connect-src 'self'` already allows; a
WebSocket would have needed a dependency for no gain on a connection to the same computer. The server hands it
to the engine: the Swift helper on its stdin, Whisper in a process of its own, or a provider, phrase by phrase or live.
Neither helper touches the microphone itself, so on the Mac only Dispatch is ever asked for it, and an engine can be
swapped without the page knowing.

Each engine gives the same lines back, which `/api/voice/listen` streams to the page: `volatile` (the phrase so far, which may
change), `final` (a phrase that won't), `error` and `stopped`. Whisper makes `volatile` lines by hearing the phrase so far
again about every second, and a `final` one when its voice-activity detection hears a pause.

## What the user sees

- **Starting and stopping.** `⌘D` in the composer starts listening where the caret is; `⌘D` again, or `Esc`, stops.
  Holding `⌘D` talks while it is held. On the Mac, letting go of `⌘` stops, since macOS swallows the key-up of `D` while
  `⌘` is down but not `⌘`'s own; on Windows and Linux, letting go of either key does. A hold is told from a tap by the
  key repeating, after about 300 ms. A tap toggles, a hold is push-to-talk, and neither needs a setting. Typing while
  listening goes on working: what is typed goes in at the caret, and what is said after it follows it.
- **A reply by voice.** `⌘D` reading a conversation opens a reply, as `R` does, already listening. ⌘K → Dictate a reply
  does the same; ⌘K → Dictate a message starts a new one.
- **The strip.** While listening, a strip at the composer's foot, above Send, shows a dot that follows the voice's
  loudness, the language (`DE` or `EN`), the words not yet final in grey, and the keys: `⌘D` stops, `⌘⇧D` switches the
  language. Only final words go into the message, at the caret, so its undo, its autosave to Drafts and the
  forgotten-attachment check see only what stays.
- **The language** is the conversation's: the one the message replied to is written in (a count of common German and
  English words, as `forgotten.ts` matches both), else the last one used for its recipient, else the language Dispatch
  shows in. `⌘⇧D` switches between the two set in Settings, and the switch is kept for that recipient. With Whisper,
  which hears either, the language is only a hint, and mixed sentences come out right. (`⌘⇧D` rather than `⌥⌘D`, which
  is `Ctrl+Alt+D` off the Mac: on a German Windows keyboard, Ctrl+Alt is AltGr.)
- **Punctuation** comes from the engine, which adds full stops, commas, question marks and capitals.
- **Names** are what recognisers get wrong most, so Dispatch gathers those of everyone in the message and the
  conversation it answers: the recipients (a bare address that reads as a name, `kathrin.schmidt@…`, counts), the
  people in the quoted conversation's headers ("On …, Anna Weber <…> wrote:", "Am … schrieb …:", a forward's From, To
  and Cc), and the user. They go to the engine as words to expect, and every phrase heard is then spelled with them:
  a word that sounds like one of them (`soundOf` in `spoken.ts`, a rough key for English and German alike) becomes it,
  so "Finn" is Fynn, "Catherine Smith" Kathrin Schmidt, "Meyer" Meier and "Grazeggers" or "Greg Eggers" Grzegorz.
  Only capitalised words are looked at, never the commonest ones, and a sound two of the names share is left alone.
  Tidy up gets the same names. This matters most on the Mac: tried with `say`, Apple's SpeechTranscriber ignores words
  to expect however they are given (in the analysis context before or after preparing, or when the analyzer is made);
  DictationTranscriber takes them, and a custom language model built from them in under a second reliably got
  "Grzegorz", but it drops sentences' full stops and question marks, so the spelling is done in Dispatch instead. Names
  spelled far from their sound, as Irish ones are ("Niamh" heard as "Need"), still come out wrong.
- **Commands.** A pause, then one of these said alone, then a pause, does it instead of writing it; the same words in a
  sentence are written:

  | English | German | Does |
  |---|---|---|
  | new line | neue Zeile | a line break |
  | new paragraph | neuer Absatz | an empty line |
  | bullet / next bullet | Aufzählung / nächster Punkt | `- ` on a new line, as `⌘⇧8` would |
  | quote | Zitat | `> ` on a new line |
  | delete that | lösch das | takes out what was said last, up to the previous pause |
  | stop listening | Diktat beenden | stops |

  Bold, italics and links stay the keys' work; saying them is slower than `⌘B`.
- **Undo.** While listening, "delete that" takes back the last phrase. Once stopped, `⌘Z` takes back all of what was
  dictated in one step, as it does what Write with AI wrote.
- **Tidying up with AI.** With AI on, stopping shows *Tidy up  ⌘J* in the strip for a few seconds. `⌘J` then sends only
  what was just dictated to Write with AI, as a selection to rewrite: take out "äh", "ähm", "um" and words said twice,
  mend the punctuation and capitals, keep every word that means something, and write it as the lines under *How you
  write* say. It streams in over the dictated text, and `⌘Z` puts back what was said. Settings can make it happen on
  every stop. It obeys the accounts AI may send from: in a draft from a left-out account it isn't offered.
- **Speaking to AI.** In the ⌘J line, `⌘D` fills the line with what is said. Tapped, the words wait there for `↵`; held,
  letting go asks at once, as it is the instruction, not the message, and the message is still read before it is sent.
- **The first time, off the Mac,** `⌘D` asks how before it starts, with two ways side by side:
  - *Download Whisper*: "A speech model, 574 MB, downloaded once. Works offline, and nothing you say leaves this
    computer." It shows how far it has come, and starts listening once the model is in.
  - *Use a speech provider*: "Your voice goes to your provider with your key, only while you dictate, with the names of the people in the conversation so they come out right. None of the mail goes with it."
    It opens Settings → Writing → Dictation, where the provider and its key are set.

  *Not now* closes it, and the next `⌘D` asks again. On the Mac, Apple's recognition needs no such question.
- **Errors**, said where it was asked, in the strip:
  - *No microphone*: "No microphone. Connect one, or pick it in the system's sound settings."
  - *The microphone not allowed*: "Dispatch may not use the microphone." with *Open settings*, which opens the
    system's place for it (below).
  - *The language not there*: on the Mac, "German needs a download, once, before this Mac can hear it." with
    *Download*, which then listens in German; with Whisper, the model's download as above. macOS reserves a language's
    model per app, so Dispatch asks the helper how each stands as the microphone is asked for, and says so before it
    listens, `⌘⇧D` to a language not there included, rather than listening to nothing.
  - *The engine stopped by itself*, as the helper does when it can't go on: the session ends then, and the strip says
    why at once; an error while listening shows in the strip as it happens, and goes once words are heard again.
  - *Too slow*: Whisper falling behind what is said, by more than a few seconds, says "This computer can't keep up.
    Try the smaller model in Settings → Writing." and keeps what it has.
  - *Silence*: after 20 seconds without a word it stops by itself, and says so.
  - *The engine stopped*: "Dictation stopped." with what was final kept, and `⌘D` starts it again.
  - *The provider*, where the voice goes to one: a wrong key, no credit, a limit reached or no connection, in words,
    as AI's are; offline, it says that dictation needs the connection with this provider and offers the engine on the
    computer for now. What was final is kept.
- **The microphone among the icons beside Send**, before Write with AI, with `⌘D` in its tooltip, so the feature can be found
  by pointer too. While listening it is lit.

## Permissions

Asked for only the first time `⌘D` is pressed, never at start.

| | Mac | Windows | Linux |
|---|---|---|---|
| Microphone | macOS asks once. `NSMicrophoneUsageDescription` in `Info.plist`: "Dispatch listens only while you dictate, after you press ⌘D. What you say is turned into text on this Mac." main.js asks with `systemPreferences.askForMediaAccess('microphone')` when `getMediaAccessStatus` is `not-determined` | No question: desktop apps all have the microphone or none, by *Let desktop apps access your microphone* in Settings → Privacy & security → Microphone. `getMediaAccessStatus('microphone')` reads it | No question for an AppImage or a `.deb`; PipeWire or PulseAudio give the page the microphone |
| Speech recognition | `NSSpeechRecognitionUsageDescription`: "Speech is recognised on this Mac, so you can dictate mail. Nothing you say leaves it." asked by the helper with `requestAuthorization` right after the microphone, on macOS 12 to 15 only: `SFSpeechRecognizer` needs it, and `SpeechTranscriber` doesn't (tried on macOS 27: it heard speech with the permission never asked), so from macOS 26 the microphone is the one question | None: Whisper is Dispatch's own | None |
| Refused | The strip's error with *Open settings* (`x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone`). macOS doesn't ask twice; once allowed there, Dispatch must be restarted, which the strip says | *Open settings* opens `ms-settings:privacy-microphone` | The error names the sound settings; there is no permission to open |

On every system, the page's `getUserMedia` also passes Electron's permission handler: main.js allows `media` with audio
only, to the app's own page, and nothing else, as the printing window's handler refuses all. Restricted by an
organisation's profile or policy, the strip says that instead, without the button.

## Packaging

- **Mac:** `scripts/package.sh` passes both strings with electron-packager's `--extend-info`, and builds the helper with
  `swiftc` into `Contents/Resources/`. Signed ad hoc or with an Apple Development certificate, as now, nothing more is
  needed; once Dispatch is notarised with the hardened runtime, it needs the `com.apple.security.device.audio-input`
  entitlement as well. Whisper on the Mac, as the mixed-language choice, uses a Metal build of the same binary.
- **Windows and Linux:** electron-builder's `extraResources` carries whisper.cpp's binary, built in
  `.github/workflows/ci.yml` beside the installers (x64; a Vulkan build where it can be tested), a few megabytes. The
  models are not in the installers: they come from whisper.cpp's own listing on Hugging Face, checked against a SHA-256
  kept in Dispatch, into the app data's `models/`, which stays out of backups as the cache does, and Settings can remove
  them.

## Privacy

- Audio is never written to disk, and kept in memory only while it is being recognised. Nothing of it is kept after.
- On Apple's recognition and on Whisper, nothing leaves the computer, offline or not. One of them is the default on every
  system and stays so.
- The only download is Whisper's model, from Hugging Face, asked for first and saying so; it sends nothing of the user's.
- Sending the voice to a speech provider is a choice in Settings or at the first `Ctrl+D`, never a fallback that happens
  on its own, and it says where the voice then goes. Only audio goes: neither the draft nor the conversation, beyond the
  names given as a prompt. `site/privacy.html` names it as one more place the user's data
  may go, at their request and with their key, under their own agreement with the provider.
- The log names the engine, the model, the language, how many seconds were heard and why it stopped; never what was said.
- Listening shows: the strip, the lit microphone, and the system's own sign where it has one (macOS's orange dot,
  Windows' microphone in the taskbar).

## Settings

A part of its own in **Settings → Writing**, under Spelling, as dictation belongs to writing as spelling does:

1. **Dictation** on or off, on to begin with. Off, `⌘D` does nothing, the microphone leaves the composer, and the
   palette's commands go.
2. **Languages:** the two `⌘⇧D` switches between, English and German to begin with when the system has both among its
   languages; on the Mac, each with whether its model is there and *Download* if not.
3. **Recognise speech with:** on the Mac *This Mac* (Apple's, the default) or *Whisper, also for mixed languages*;
   elsewhere *Whisper on this computer*; on all, *A speech provider*, with the line that says the voice goes there.
4. **The speech provider**, where it is picked: Groq, Mistral, OpenAI, or *Other (OpenAI-compatible)* with its
   address; the model, with *Check* listing them; the key, or for OpenAI the one Settings → AI keeps, unless it has one
   of its own; and this month's minutes. The names in the conversation always go with the voice: they were a switch,
   and leaving it off made dictation worse at what people dictate most.
5. **Whisper's model**, where Whisper is picked: *Accurate* (`turbo`, 574 MB) or *Fast* (`small`, 190 MB), with the size
   on disk and *Remove*.
6. **Tidy up what I dictate with AI:** *When I press ⌘J* (the default) or *Every time I stop*. Shown only with AI on.
7. **Spoken commands** on or off, for people who say "new paragraph" meaning it.

Push-to-talk against a toggle is not a setting, as both work on the same key.

## Where the code goes

| Part | Native and main | Server | UI |
|---|---|---|---|
| Taking the audio | `main.js`: `hearOnlyHere` (the page's permission handler), `microphone` (`askForMediaAccess` on the Mac, Windows' setting) and `microphoneSettings`, given to the server in `desktop` | `/api/voice/:id/audio` takes it, a quarter second a post | `voice.ts` (`getUserMedia`, the session), `pcm-worklet.js` (16 kHz PCM and loudness, a file of its own: the page's `script-src 'self'` refuses it inlined) |
| Engines | `native/speech/main.swift` (PCM on stdin into `SpeechAnalyzer`, or `SFSpeechRecognizer` before macOS 26), built by `scripts/build-speech.sh`; whisper.cpp's `whisper-server`, built in CI | `voice.js` (settings, the engine interface, sessions), `phrases.js` (cutting at pauses, WAV in memory), `whisper.js` (the server, its models, downloads and checksums) | |
| Speech providers | | `speech.js`: the providers and their keys, as `ai.js` has AI's; `transcribe(wav, { prompt, language })` over OpenAI's API, phrase by phrase | |
| Routes | | `GET`/`PUT /api/voice`, `/api/voice/check`, `/microphone`, `/system-settings`, `/download` (lines of progress), `DELETE /api/voice/models/:model`, `/api/voice/listen` (lines of JSON, as `/api/ai/write` streams), `/:id/audio`, `/:id/stop` | `api.ts` (`apiLines`, `apiBytes`) |
| Composer | | | `Dictation.tsx` (`useDictation`, `DictationStrip`, `MicButton`, `Dictated`), `Composer.tsx` (`hear`, `obey`, `tidy`, ⌘D and ⌘Z) |
| Commands and language | | | `spoken.ts` (the commands in both languages, `languageOf`, `fitted`, `commandEdit`, `namesIn`); not `dictation.ts`, which a Mac's disk can't tell from `Dictation.tsx` |
| The ⌘J lines | | | `Ai.tsx` (`WriteBar`, `ConversationAsk`, `AskMail`, with `useSpokenLine`) |
| Tidy up | | `write.js`: `tidy` | `Composer.tsx` (`tidy`) |
| Reply by voice | | | `keys.ts` (`dictate-reply`, `⌘D`, in `reading`), `app/shortcuts.ts` (`shortcut`), `app/commands.tsx` (the palette's commands) |
| Settings | | `accounts.js` (`settings.voice`) | `DictationSettings` in `Dictation.tsx`, in `Writing.tsx` |
| Packaging | `scripts/package.sh` (the helper, `assets/Info.plist` with the two strings); `build.extraResources` in `package.json` and `ci.yml` (whisper.cpp) | | |
| Words | | | `locales/de/Dictation.ts`, `locales/de/voice.ts`, and the other files' tables. macOS's two questions are in English only: electron-packager writes no `InfoPlist.strings` |

## Testing

- `spoken.test.ts`: each command in both languages said alone and inside a sentence, where a command puts its line
  break, spacing and capitals around a phrase, and `languageOf` on German and English.
- `voice.test.js`: cutting at pauses (a cough dropped, a breath not cut, 25 seconds at most, the room's hum not taken
  for speech, partials), the WAV, the providers against `test/ai-stub.js`, which speaks OpenAI's transcription API and
  whisper.cpp's server (`/inference`), with the model, language, names and key sent and refusals in words; sessions with
  phrases answered out of order coming out in order, an error that doesn't end them, the seconds counted; Whisper's
  partials; models downloaded, checked and refused when changed; and a stand-in for the Swift helper (a script that
  answers its commands), for Apple's engine. These run on all three systems in CI.
- `index.app.test.js`: a whole session over HTTP, and what is refused before one starts. `main.system.test.js`: the microphone
  asked for on a Mac and read on Windows, and the page alone allowed audio.
- `Dictation.test.tsx` and `App.dictation.test.tsx`, with the audio layer standing in for itself: what is final goes in
  at the caret and what is volatile doesn't, the commands, `⌘Z`, `Esc`, a held `⌘D`, the language and `⌘⇧D`, reply by
  voice, the first-run choice, refusals, Tidy up, and `⌘D` in the ⌘J line.
- The Swift helper was tried by hand on this Mac (macOS 27), in an app bundle of its own launched with `open`, so that
  macOS counted it as its own app and not the terminal's: `say` made 5.9 seconds of English, piped in, and it heard
  every word ("Hi Anna. Thursday works for me, but only after four. I will bring the slides from last time.").
  Fed at speaking pace, words came about a second behind the voice with `.fastResults`, and four seconds behind
  without, which is why the helper asks for it. Two things learned: SpeechTranscriber needs no speech-recognition
  permission, and a language's model is reserved per app, so Dispatch downloads (reserves) it itself even where macOS
  has it already, which takes a moment then. German was not tried.
- `scripts/demo/examples/dictation.js`: a German reply by voice, "Neuer Absatz", "Lösch das", stopping, and `⌘J`
  tidying it up, sent to Mailpit. The page hears a tone `speak()` sounds in place of a microphone, and the AI stub,
  standing in for Whisper, hears each phrase as the seed's next.

## Phases

Phases 1 to 3 are built, with these differences from the plan: the audio goes by post rather than a WebSocket; a slow PC
is told so rather than tested on a phrase; said punctuation ("comma") is left to the engine; speech providers are Groq,
Mistral, OpenAI and any OpenAI-compatible server, without ElevenLabs or Gemini, which speak other APIs; and the subject
takes dictation where the caret is in it, as the message does.

1. **Dictating into the message, on the Mac.** The audio path, the engine interface, the Swift helper on macOS 26 and
   `SFSpeechRecognizer` before it, the permissions, the strip, `⌘D` tapped and held, a reply by voice, the commands,
   undo, the language of the conversation, and Settings → Writing → Dictation without the providers. Off the Mac the
   feature is hidden until phase 2.
2. **Whisper and speech providers, for Windows and Linux.** `whisper.js`, the binary in the installers, the model's
   download and choice, and the same on the Mac as the mixed-language engine. Speech providers over OpenAI's
   transcription API, phrase by phrase, with their keys, on all three systems, and the choice at the first `Ctrl+D`: on
   Windows and Linux they and Whisper arrive together.
3. **Speaking to AI.** `⌘D` in the ⌘J lines, Tidy up, and the subject.
4. **Live providers, and the rest.** Realtime adapters for Voxtral and ElevenLabs, then others if asked for;
   recipients by voice, and search.

Each phase adds what it brings to the README, `site/reference.html` and [MAP.md](../MAP.md).

## What else changed

- **README:** a Dictation bullet after Ask AI about mail, `Ctrl+D` in Windows and Linux, a line in Security, and the
  helper and whisper.cpp under Build.
- **`site/reference.html`:** Dictation under Writing, `⌘D` and `⌘⇧D` in the composer's table, `⌘D` in Acting's
  (*Reply by voice*), Dictate a message and a reply and Dictation settings in the palette list, and Your data. The
  composer's screenshots there predate the microphone in its foot; `site-screens.js` takes them again.
- **`site/privacy.html`:** the microphone, Whisper's download from Hugging Face, and a speech provider, which gets
  the voice and the recipients' names only when the user picks one.

## Open questions

- **Is Whisper fast enough on the PCs people have?** `turbo` on a laptop's CPU alone may not keep up with speech, and
  CI builds whisper.cpp for the CPU only. Which model should be the first one, and is a Vulkan build worth it? Needs
  measuring on a few real machines, which CI's runners are not.
- **Mixed German and English on the Mac.** Apple's transcriber takes one language at a time. Is the conversation's
  language with `⌘⇧D` enough, or should Whisper be the Mac's default too, at the cost of its download?
- **How large is each language's model on the Mac?** English was already on this Mac and only had to be reserved for the
  helper, at once; a Mac without it downloads it, and the strip's line says "a download, once" without a size. How many
  languages an app may reserve (`AssetInventory.maximumReservedLocales`) is to be checked with German beside English.
- **`⌘D` or another key.** `⌘D` reads as *dictate* and is free in the composer and reading on all three systems, but
  the calendar uses it to duplicate an event. The other way is to leave the message to the systems' own dictation
  (`Fn Fn`, `Win+H`) and add keys only for replies and AI, which would leave Linux with nothing.
- **Should a held `⌘D` in the ⌘J line ask at once,** or should every instruction wait for `↵`, as typed ones do? It
  asks at once now.
- **Which providers, live.** Voxtral Realtime and ElevenLabs are the plan; Deepgram and AssemblyAI are as good, and
  each costs an adapter and a stand-in for the tests. Are two enough, with the rest phrase by phrase?
- **Phrase by phrase, or a fall-back to grey words?** Over OpenAI's file API nothing shows until a pause. Whisper on the
  computer could show grey words meanwhile and the provider's phrase replace them, but that runs both at once. Is the
  half second after each pause acceptable?
- **Groq's ten seconds.** Groq counts each request as at least ten seconds, so short phrases cost more than they last;
  at its price that hardly matters, but sending a few phrases together would halve the requests at the cost of waiting.
- **Where the models come from.** Hugging Face is where whisper.cpp keeps them; a copy on Dispatch's own site would not
  depend on it, but costs hosting half a gigabyte per download.
- **The settings' place.** Writing grows with spelling, signatures, snippets, templates and now dictation; Dictation may
  want a section of its own, as AI got.

## Sources

- Electron, [systemPreferences](https://www.electronjs.org/docs/latest/api/system-preferences):
  `getMediaAccessStatus`, `askForMediaAccess`, the `Info.plist` strings, and that macOS asks only once.
- Apple, [SFSpeechRecognitionRequest.requiresOnDeviceRecognition](https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresondevicerecognition)
  and the [SpeechTranscriber reference](https://developer.apple.com/documentation/speech/speechtranscriber); the
  [WWDC19 session on on-device recognition](https://devstreaming-cdn.apple.com/videos/wwdc/2019/256p7m9z4yst71ai/256/256_advances_in_speech_recognition.pdf?dl=1).
- Apple Developer Forums, [error 1101 when on-device models are missing](https://developer.apple.com/forums/thread/731230).
- Apple, [Use Dictation on Mac](https://support.apple.com/guide/mac-help/use-dictation-mh40584/14.0/mac/14.0): offline
  Dictation, and speech sent to Apple's servers otherwise.
- addpipe, [A quick look at Apple's SpeechAnalyzer API](https://blog.addpipe.com/apple-speechanalyzer-api/): platforms,
  the first ten languages, `DictationTranscriber`, no network in the path, no binding for JavaScript.
- Rohit Raj, [SpeechAnalyzer against Whisper on device, 2026](https://rohitraj.tech/de/notes/apple-speechanalyzer-vs-whisper-on-device-stt-2026):
  German word error rates. A single independent benchmark; to be checked on the user's own mail.
- Microsoft, [Speech recognition in Windows apps](https://learn.microsoft.com/windows/apps/design/input/speech-recognition)
  (dictation needs *Online speech recognition*), [Speech, voice activation, inking, typing, and privacy](https://support.microsoft.com/en-us/windows/privacy/speech-voice-activation-inking-typing-and-privacy)
  and [Use voice typing](https://support.microsoft.com/en-us/windows/use-voice-typing-to-talk-instead-of-type-on-your-pc-fec94565-c4bd-329d-e59a-af033fa5689f)
  (online, through Azure's speech services).
- Alpha Cephei, [Vosk's models](https://alphacephei.com/vosk/models): sizes, word error rates, and the separate
  punctuation model for German.
- whisper.cpp's [models on Hugging Face](https://huggingface.co/ggerganov/whisper.cpp/tree/main) (the sizes above), its
  [releases](https://github.com/ggml-org/whisper.cpp/releases), and the [README](https://huggingface.co/spaces/natasa365/whisper.cpp/blob/e58e7a98934e8fa39cb7e451d9f14a034c42a972/README.md)
  on Core ML; Simon Willison on [large-v3-turbo](https://www.simonwillison.net/2024/Oct/1/whisper-large-v3-turbo-model).
- MDN, [Using the Web Speech API](https://developer.mozilla.org/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API)
  (Chrome's recognition is server-based), [`processLocally`](https://developer.mozilla.org/docs/Web/API/SpeechRecognition/processLocally)
  and [`available()`](https://developer.mozilla.org/docs/Web/API/SpeechRecognition/available_static).
- The [W3C speech list on Electron's network error](https://lists.w3.org/Archives/Public/public-speech-api/2018Feb/0000.html),
  [electron-speech](https://github.com/jrichardsz/electron-speech) (Google's speech service shut to shells such as
  Electron), and [Brave's language packs that never arrive](https://github.com/brave/brave-browser/issues/55414).
- Speech providers' prices: [Soniox's comparison](https://soniox.com/compare/stt/pricing),
  [CometAPI's](https://www.cometapi.com/best-speech-to-text-apis/) and
  [futureagi's benchmarks](https://futureagi.com/blog/speech-to-text-apis-in-2026-benchmarks-pricing-developer-s-decision-guide)
  (which disagree); Groq on [Whisper large-v3-turbo](https://groq.com/whisper-large-v3-turbo-now-available-on-groq-combining-speed-quality-for-speech-recognition/)
  and a [summary of its prices](https://www.morphllm.com/groq-pricing); Mistral on
  [Voxtral Transcribe 2](https://mistral.ai/news/voxtral-transcribe-2) and
  [The Decoder on its price](https://the-decoder.com/voxtral-transcribe-2-offers-speech-recognition-at-0-003-per-minute/).
- OpenAI, [speech to text](https://developers.openai.com/api/docs/guides/speech-to-text): `gpt-transcribe`,
  `gpt-live-transcribe` for live audio, prompts and keywords, and the older models' shutdown in February 2027.
- Google, [Gemini audio understanding](https://ai.google.dev/gemini-api/docs/audio).
