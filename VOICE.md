# Voice

A design for dictating mail in Dispatch: saying a message, a reply or an instruction to Write with AI instead of typing
it, in German or English, with the keyboard still in charge. Nothing is built yet. It builds on what is here: the
composer's Markdown body and its one-step undo of what AI wrote ([Composer.tsx](ui/src/Composer.tsx)), the ⌘J line
([Ai.tsx](ui/src/Ai.tsx), `WriteBar`) and the prompts in [write.js](server/write.js), the lines of JSON that AI streams to
the page, and permissions asked for when they are first wanted, as Save to contacts asks.

macOS already lets anyone dictate into Dispatch: Dictation, in System Settings → Keyboard, types into any text field,
the composer's included. What Dispatch can add is what Dictation can't know: a key that works the same everywhere in
the app, a reply started by voice from the conversation, spoken words that become an instruction to Write with AI or a
question to Ask your mail, the language of the conversation, commands that write Markdown, and a tidy-up in the user's
own tone. Dictation stays as it is beside it.

## Where dictation is used

| Where | What the words become | Phase |
|---|---|---|
| The composer's message | Text at the caret, above the signature, as typed text would be | 1 |
| A reply, from reading | The same, in a reply `⌘D` opens and starts listening in | 1 |
| The ⌘J line in the composer | The instruction to Write with AI: "reply that Thursday works, but only after four" | 2 |
| The ⌘J line in reading and in the list | A question about the conversation, or to Ask your mail | 2 |
| The subject | Text, without the commands, and without a full stop at the end | 2 |
| To, Cc and Bcc | Names, matched to the suggestions `AddressInput` already makes; a name that matches none stays typed out, never guessed into an address | 3 |
| Search (`/`) | Words, or with `?` first, a search said as you'd say it | 3 |

So the rule is short: **`⌘D` dictates into the line the caret is in.** Where no line has it, reading a conversation, it
opens a reply first. Spoken instructions to AI need nothing new: `⌘J`, then `⌘D`.

## How speech becomes text

| | Apple's on-device recognition (SpeechAnalyzer) | Web Speech API in Electron | Whisper on this Mac (whisper.cpp) | The AI provider set in Settings → AI |
|---|---|---|---|---|
| Where the audio goes | Nowhere: transcribed on the Mac, with no network call | To Google's servers, from Chromium; on-device only where the browser can install Google's language packs | Nowhere | To OpenAI or Google, with the user's key |
| Offline | Yes, once the language's model is on the Mac | No | Yes | No |
| German and English | Both, among the first ten languages; one language at a time | Both | Both, and either within one sentence | Both, and mixed |
| Accuracy | Close to Whisper's large models; best of those tested in German in one benchmark | Good, when it works | Best for English and for mixed speech with `large-v3-turbo`; smaller models fall off quickly in German | Best, with names given as a prompt |
| Live words while speaking | Yes: volatile results, then final ones | Yes | Not natively: in pieces every second or two | Yes, over the provider's realtime API |
| What it adds to Dispatch | A Swift helper of well under a megabyte; macOS downloads and keeps the models | Nothing | The helper or a native module, and a model of 0.5–1.6 GB downloaded on first use | Nothing to package; costs per minute |
| macOS | 26 and later; macOS 12–15 get its predecessor, `SFSpeechRecognizer`, on device | Any | Any Apple Silicon Mac | Any |

Notes on each:

- **The Web Speech API is ruled out.** Chromium sends the audio to a Google service for recognition, and Electron's
  builds have long met a `network` error there, as they don't carry Chrome's keys for it. Chrome's newer on-device mode
  (`processLocally`, with `SpeechRecognition.available()` and `install()`) depends on language packs Chrome installs
  through its own component updater; Brave, another Chromium without Google's services, reports them never arriving.
  Electron should be expected to behave the same, and would need a test before anything is built on it. Either way it
  would send mail to Google that the user never chose to send.
- **Apple's SpeechAnalyzer** (with `SpeechTranscriber`, new in macOS 26) runs on the Mac, is built for long dictation, and gives volatile results that firm up into final ones. Its models are
  system assets, fetched through `AssetInventory` on first use and shared with other apps, so Dispatch packages none.
  `DictationTranscriber` beside it covers languages `SpeechTranscriber` lacks. JavaScript can't reach it: it needs a
  small native helper.
- **Whisper** is the best at mixed German and English, and the only engine here that takes both in one sentence without
  being told. It costs a download the size of Dispatch several times over, and memory and battery while it runs.
- **The AI provider** is the most accurate and needs nothing packaged, but sends the user's voice to a cloud service,
  which AI.md's rules allow only when asked for. OpenAI transcribes files with `gpt-transcribe` and live audio with
  `gpt-live-transcribe`; Gemini takes audio in a request. Anthropic's API takes no audio, so with Claude set up this
  choice isn't offered. A server on this Mac that speaks OpenAI's transcription API (a Whisper server, say) fits here
  as *Other*, as Ollama does for text.

**Recommendation: Apple's on-device recognition, through a Swift helper.** It keeps what Dispatch promises, that mail
stays on the Mac unless the user sends it somewhere, works offline, costs nothing to package, and is as good as Whisper
in German. The fallbacks, in order:

1. **macOS 12 to 15:** the same helper with `SFSpeechRecognizer` and `requiresOnDeviceRecognition`, starting a new task
   at each pause, so a long dictation never meets a task's limits. Where the language's on-device model is missing, it says so and offers to open System Settings →
   Keyboard → Dictation, where macOS downloads it; it never quietly falls back to Apple's servers.
2. **The AI provider, by choice:** Settings → Writing → Dictation → *Recognise speech with* offers *OpenAI* or
   *Gemini* when one is set up, with a line saying the voice then goes there. For people who mix languages, or who want
   the provider's accuracy.
3. **Whisper, later and only if asked for:** a model downloaded on request, in place of Apple's, should mixed-language
   dictation prove the gap people feel. See the open questions.

## What the user sees

- **Starting and stopping.** `⌘D` in the composer starts listening where the caret is; `⌘D` again, or `Esc`, stops.
  Holding `⌘D` talks while it is held, and letting go of `⌘` stops: macOS swallows the key-up of `D` while `⌘` is down,
  but not `⌘`'s own, so a hold is told from a tap by the key repeating, after about 300 ms. A tap toggles; a hold is
  push-to-talk; neither needs a setting. Typing while listening goes on working: what is typed goes in at the caret,
  and what is said after it follows it.
- **A reply by voice.** `⌘D` reading a conversation opens a reply, as `R` does, already listening. ⌘K → Dictate a reply
  does the same; ⌘K → Dictate a message starts a new one.
- **The strip.** While listening, a strip at the composer's foot, above Send, shows a pulsing dot that follows the
  voice's loudness, the language (`DE` or `EN`), the words not yet final in grey, and the keys: `⌘D` stops, `⌥⌘D`
  switches the language. A word is final once the recogniser is sure of it, which comes a moment after a pause; only
  then does it go into the message, at the caret. The message itself never shows words that may still change, so its
  undo, its autosave to Drafts and the forgotten-attachment check see only what stays.
- **The language** is the conversation's: the one the message replied to is written in (a count of common German and
  English words, as `forgotten.ts` matches both), else the last one used for its recipient, else the language Dispatch
  shows in. `⌥⌘D` switches between the two set in Settings, and the switch is kept for that recipient.
- **Punctuation** comes from the recogniser, which adds full stops, commas, question marks and capitals. Said
  punctuation ("comma", "Fragezeichen") is written out as the sign, as Apple's own Dictation does.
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
- **Errors**, said where it was asked, in the strip:
  - *No microphone*: "No microphone. Connect one, or pick it in System Settings → Sound."
  - *The microphone not allowed*: "Dispatch may not use the microphone." with *Open System Settings*, which opens Privacy
    & Security → Microphone.
  - *The language not on this Mac*: "German needs a download of about 100 MB, once." with *Download*, which shows how
    far it has come and starts listening when done. (The size is to be measured; see the open questions.)
  - *Silence*: after 20 seconds without a word it stops by itself, and says so.
  - *The helper stopped*: "Dictation stopped." with what was final kept, and `⌘D` starts it again.
  - *The provider*, where the voice goes to one: AI's own errors, a wrong key or no credit, in its words.
- **The microphone in the composer's foot**, beside Write with AI, with `⌘D` in its tooltip, so the feature can be found
  by pointer too. While listening it is lit.

## Permissions

macOS asks for two things, each once, and only the first time `⌘D` is pressed, never at start:

- **The microphone.** Dispatch's `Info.plist` gets `NSMicrophoneUsageDescription`: "Dispatch listens only while you
  dictate, after you press ⌘D. What you say is turned into text on this Mac." main.js asks with
  `systemPreferences.askForMediaAccess('microphone')` when `getMediaAccessStatus` is `not-determined`, and the server
  learns the answer from a callback it is given, as `onBadge` is now. The helper is started by Dispatch from inside its
  bundle, so macOS counts its use of the microphone as Dispatch's and asks in Dispatch's name.
- **Speech recognition.** `NSSpeechRecognitionUsageDescription`: "Speech is recognised on this Mac, so you can dictate
  mail. Nothing you say leaves it." `SFSpeechRecognizer` needs this permission; whether `SpeechTranscriber` does too
  has to be tried (see the open questions). Either way the helper asks for it, through `requestAuthorization`, right
  after the microphone, so the two come together.

Refused, nothing else changes: `⌘D` shows the strip's error with *Open System Settings*
(`x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone`), and asks nothing more. macOS doesn't
show its question twice; once allowed in System Settings, Dispatch must be restarted for it to count, which the strip
says. Restricted by an organisation's profile, it says that instead, without the button.

For packaging: `scripts/package.sh` passes both strings with electron-packager's `--extend-info`, and builds and copies
the helper into `Contents/Resources/`. Signed ad hoc or with an Apple Development certificate, as now, nothing more is
needed; once Dispatch is notarised with the hardened runtime, it needs the `com.apple.security.device.audio-input`
entitlement as well.

## Privacy

- Audio is never written to disk, and kept in memory only while it is being recognised. Nothing of it is kept after.
- On the Mac's own recognition, nothing leaves the Mac, offline or not. That is the default and stays so.
- Sending the voice to an AI provider is a choice in Settings, never a fallback that happens on its own, and it says
  where the voice then goes. AI.md's privacy section and `site/privacy.html` name it as one more thing the provider may
  get, at the user's request and with their key.
- The log names the engine, the language, how many seconds were heard and why it stopped; never what was said.
- Listening shows: the strip, the lit microphone, and macOS's own orange dot in the menu bar.

## Settings

A part of its own in **Settings → Writing**, under Spelling, as dictation belongs to writing as spelling does:

1. **Dictation** on or off, on to begin with. Off, `⌘D` does nothing, the microphone leaves the composer, and the
   palette's commands go.
2. **Languages:** the two `⌥⌘D` switches between, English and German to begin with when the Mac has both among its
   languages, each with whether its model is on this Mac and *Download* if not.
3. **Recognise speech with:** *This Mac* (the default), or the AI provider when it is OpenAI or Gemini, with the line
   that says the voice goes there.
4. **Tidy up what I dictate with AI:** *When I press ⌘J* (the default) or *Every time I stop*. Shown only with AI on.
5. **Spoken commands** on or off, for people who say "new paragraph" meaning it.

Push-to-talk against a toggle is not a setting, as both work on the same key.

## Where the code goes

| Part | Native and main | Server | UI |
|---|---|---|---|
| Recognition | `native/speech/` (Swift: `AVAudioEngine` into `SpeechAnalyzer`, or `SFSpeechRecognizer` before macOS 26; lines of JSON on stdout: `level`, `volatile`, `final`, `error`, `stopped`) | `voice.js`: starts and stops the helper, picks the engine, turns commands into edits | |
| The provider | | `voice.js`, with OpenAI's realtime transcription and Gemini's audio in `ai.js`'s manner | |
| Permissions | `main.js`: `askForMediaAccess`, given to the server as `onMicrophone` | | |
| Routes | | `POST /api/voice` streams lines of JSON, as `/api/ai/write` does, and stops the helper when the page drops it; `GET /api/voice` says what is set up and downloaded; `POST /api/voice/models` downloads a language | `api.ts` |
| Composer | | | `Dictation.tsx` (the strip, `useDictation`), `Composer.tsx` (`⌘D`, the microphone button, inserting at the caret, the one-step undo) |
| Commands and language | | | `dictation.ts` (the commands in both languages, `languageOf`), beside `forgotten.ts` |
| The ⌘J line | | | `Ai.tsx` (`WriteBar`, `ConversationAsk`, `AskMail` take `useDictation`) |
| Tidy up | | `write.js`: a `tidy` mode with its own system line | `Composer.tsx` |
| Reply by voice | | | `keys.ts` (`dictate-reply`, `⌘D`, in `reading`), `App.tsx` (`runShortcut`, the palette's commands) |
| Settings | | `accounts.js` (`settings.voice`) | `Writing.tsx` |
| Packaging | `scripts/package.sh`: `swiftc` the helper, `--extend-info` with the two strings | | |
| Words | `server/words.js` for the permission strings' German | | `locales/de/Dictation.ts`, and the other files' tables |

## Testing

- Unit tests for `dictation.ts`: each command in both languages said alone and inside a sentence, "delete that"
  after a pause and without one, and `languageOf` on German, English and mixed mail.
- `voice.test.js` with a stand-in helper, `test/speech-stub.js`, which plays a script of `volatile` and `final` lines
  with pauses between, as `test/ai-stub.js` plays AI's answers. `DISPATCH_SPEECH=<stub>` points the server at it.
- `Composer.test.tsx`: what is final goes in at the caret, what is volatile doesn't, typing while listening, `⌘Z`
  taking back the whole of it, and each error's line.
- The helper itself is tried by hand on this Mac with a sound file in place of the microphone (`--file`), never by
  listening in a test: the tests must not ask for the microphone or take it.
- A demo driver, `dictation.js`, whose seed gives `voice.phrases` for the stub to "hear": a reply by voice from the
  conversation, "new paragraph", "delete that", stopping, and `⌘J` tidying it up, against the AI stub. The video shows
  the strip and its grey words; no sound is needed.

## Phases

1. **Dictating into the message.** The helper on macOS 26 and `SFSpeechRecognizer` before it, the permissions, the
   strip, `⌘D` tapped and held, a reply by voice, the commands, undo, the language of the conversation, and Settings →
   Writing → Dictation without the provider. Usable by everyone, sending nothing anywhere.
2. **Speaking to AI.** `⌘D` in the ⌘J lines, Tidy up, and the subject.
3. **The provider, and the rest.** OpenAI's and Gemini's transcription as a choice, recipients by voice, and search.
4. **Later, if wanted.** Whisper as a downloaded model, should mixed-language dictation be missed.

Each phase adds what it brings to the README, `site/reference.html` and [MAP.md](MAP.md).

## What else changes

- **README,** a bullet after Write with AI:

  > - **Dictation.** `⌘D` in a message listens and writes what you say where the caret is, in German or English, the
  >   conversation's language to begin with, and `⌥⌘D` switches; held, it listens until you let go. Reading, `⌘D`
  >   starts a reply that way. Words show grey at the foot until they're sure, and only then go in; "new paragraph",
  >   "bullet" and "delete that" (or "neuer Absatz", "Aufzählung", "lösch das") do what they say, and `⌘Z` takes back
  >   all of it. Speech is recognised on this Mac, also offline, and nothing you say leaves it, unless Settings → Writing
  >   sends it to your AI provider instead. With AI on, `⌘J` after dictating tidies it up in your own tone, and `⌘D` in
  >   the ⌘J line says what Write with AI should write. Dispatch asks for the microphone the first time you press `⌘D`.

- **`site/reference.html`:** a Dictation section in the same voice, after Write with AI; `⌘D` and `⌥⌘D` in the
  composer's shortcut table, `⌘D` in Reading's (*Reply by voice*); Dictate a message and Dictate a reply in the palette
  list; and a still of the strip, taken by `site-screens.js`.
- **`site/privacy.html` and AI.md:** the voice, when sent to the AI provider by choice, joins what may go there.
  `PLANS.md`'s scope justification for Google needs no change: nothing of Gmail's goes anywhere new.
- **Security in the README:** a line that the microphone is used only while dictating, and only on this Mac.

## Open questions

- **Mixed German and English.** Apple's transcriber takes one language at a time; someone who says "das Meeting ist
  am Thursday" gets one of the two wrong. Is the language of the conversation, with `⌥⌘D`, enough, or is this the gap
  that makes Whisper's download worth it?
- **Does `SpeechTranscriber` need the speech-recognition permission,** or only the microphone's? Apple's pages don't
  say plainly. If it needs none, Dispatch asks once instead of twice on macOS 26.
- **How large is each language's model,** and does a Mac with Apple's Dictation already on have it? The error lines
  above need the real numbers.
- **`⌘D` or another key.** `⌘D` reads as *dictate* and is free in the composer and reading, but the calendar uses it to
  duplicate an event. Alternatives are `⌘⇧D` or, closer to macOS, letting the Globe key's own Dictation stand and
  adding nothing for the message itself, only for replies and AI.
- **Should a held `⌘D` in the ⌘J line ask at once,** or should every instruction wait for `↵`, as typed ones do?
- **Custom words.** Names of people and places come out wrong most. Apple's recognisers take words to expect
  (`contextualStrings`); giving them the recipients' and the conversation's names would help, without sending anything anywhere. Worth it in phase 1?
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
- MDN, [Using the Web Speech API](https://developer.mozilla.org/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API)
  (Chrome's recognition is server-based), [`processLocally`](https://developer.mozilla.org/docs/Web/API/SpeechRecognition/processLocally)
  and [`available()`](https://developer.mozilla.org/docs/Web/API/SpeechRecognition/available_static).
- The [W3C speech list on Electron's network error](https://lists.w3.org/Archives/Public/public-speech-api/2018Feb/0000.html),
  [electron-speech](https://github.com/jrichardsz/electron-speech) (Google's speech service shut to shells such as
  Electron), and [Brave's language packs that never arrive](https://github.com/brave/brave-browser/issues/55414).
- OpenAI, [speech to text](https://developers.openai.com/api/docs/guides/speech-to-text): `gpt-transcribe`,
  `gpt-live-transcribe` for live audio, prompts and keywords, and the older models' shutdown in February 2027.
- Google, [Gemini audio understanding](https://ai.google.dev/gemini-api/docs/audio).
- Simon Willison, [Whisper large-v3-turbo](https://www.simonwillison.net/2024/Oct/1/whisper-large-v3-turbo-model): its
  size and speed; the [whisper.cpp README](https://huggingface.co/spaces/natasa365/whisper.cpp/blob/e58e7a98934e8fa39cb7e451d9f14a034c42a972/README.md)
  on Core ML.
