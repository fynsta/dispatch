# AI, with your own key

Dispatch writes, rewrites, summarises and answers questions about your mail with a language model, using a key you bring: Anthropic, OpenAI, Google, or any server that speaks OpenAI's API, such as Ollama or LM Studio on this Mac. There is no Dispatch server and no Dispatch account; the key goes from this Mac to the provider you picked, and nowhere else. Settings → AI and the six features below are built; *Later* and the open questions are what is left. ⌘K → Tour: AI shows each of them where it is.

## What it changes about privacy

Today the README can say mail "comes from your servers and goes nowhere else". AI ends that for the mail you use it on, so it is built around four rules:

- **Off until you turn it on.** As with Feeds: Enable AI features, at the top of Settings → AI, or ⌘K → Turn on AI. Off, nothing of it shows, in the composer, the reader, the palette or the menus.
- **Only what you ask about goes.** Every request starts with a key or click of yours, and says what it sends: the draft, the conversation, or, for a question, the messages search found. Nothing is sent in the background, nothing ahead of time, and nothing to "learn" your mail. Background features (below, *Later*) would each be a switch of their own.
- **Accounts can be left out.** Settings → AI lists the accounts; one unticked (a work account whose policy forbids it, say) is never sent, and its mail is left out of answers.
- **A model on this Mac is a first-class choice.** With Ollama or LM Studio, mail stays on the Mac, as it does now, and AI works offline.

The log names the provider, model, tokens and time of each request, never what was sent or what came back.

## Settings → AI

A section of its own, after Feeds, under the switch that turns it on, Enable AI features, larger than a setting's switch and alone at the top:

1. **Provider**, as tabs over a card that holds its own settings (2 and 3), which change with it: Anthropic, OpenAI, Google Gemini, or *Other (OpenAI-compatible)* with its address (`http://localhost:11434/v1` for Ollama). OpenRouter and Azure fit under Other.
2. **Key.** Pasted once, then shown only as "sk-ant-…4f2a", with *Replace* and *Remove*. *Check* makes the smallest request there is and says what is wrong in plain words: a wrong key, no credit, a model the key may not use. Ollama needs none.
3. **Models:** the model and a *quick model*, a cheaper one for summaries and for turning questions into searches; left empty, the model does those too. Either is a model's ID, `claude-opus-5-5`, or a family as people say it, "Opus" or "Claude Opus" (a name with a space, or without a digit): `resolve` in `ai.ts` asks for the newest model the provider lists whose ID or name has each of its words, preferring plain models to previews and image or audio ones, so a new version is used as it comes. The list is kept for six hours; without it, Anthropic's families stand for the newest Dispatch knows. The field suggests from the list as it is typed, the provider's families first (Opus, Sonnet, Haiku and Fable; Pro, Flash and Flash-Lite) with the model each stands for now, and ▾ lists all of it; the list is asked for as the section opens, which sends no mail, and *Check* asks again and says the key works. Anthropic's start as Sonnet, asked at low effort so text starts soon, and Haiku; the others have no default, and Check picks the first listed.
4. **Accounts** it may send mail from, all ticked to begin with.
5. **How you write:** a few lines of your own ("short, no greetings beyond the first name, German to Germans"), which go into every writing request. Not built yet: a *Learn from my sent mail* button that drafts those lines from the last fifty messages you sent, shown to you before they're kept.
6. **This month:** what it comes to at list prices, and the tokens sent and written, in all and for each model. Each request's cost is counted as it is made, by the model that answered (`count`, `costOf`): Anthropic's at the prices `PRICES` keeps, Haiku 5.5's higher for a prompt over 100,000 tokens; a server on this computer at nothing; other providers' prices change too often to keep, so their use is counted in tokens alone, and the total says *at least*. Not built yet: a monthly limit that stops requests until the next month or until it is raised.

Gemini's free tier lets Google train on what is sent; Settings says so beside it and recommends a paid key.

## Features

### 1. Write with AI (composer, `⌘J`)

`⌘J` in the composer opens a line above the text, as snippets do, taking an instruction:

- **Empty draft, new message:** "ask Anna if Thursday 3pm still works, keep it short" writes the message.
- **Empty draft, reply:** the conversation goes with it, so "yes, but only after 4" is enough. Empty instruction plus `↵` drafts a reply from the conversation alone.
- **Text selected, or a draft already written:** it rewrites that: "shorter", "friendlier", "in German"; `↵` alone fixes the spelling. Quick choices beside the line, Shorter · Longer · Friendlier · More formal, are on `⌘1` to `⌘4`.
- **Empty forward:** a short message to go with what is forwarded.

The text streams in where it will stay, in Markdown like everything else written there, and the signature stays below it. `⌘Z` puts back what was there; `Esc` while it is still writing stops it and keeps what came. Nothing is sent: the draft is yours to read and send, as always, and it is saved to Drafts as you go. The forgotten-attachment check still runs on what it wrote.

### 2. Summaries (reading, `⌘J`)

In a conversation, `⌘J` (or ⌘K → Summarize this conversation) puts a summary of three lines at its top, with the quick model — what it is about, where it stands, what is asked of you, and by when — and a line below it for questions about the conversation ("what did they say the budget was?"), which the model answers. Each answer stays above the next, and what was said goes with the next question. `Esc` stops an answer, or closes it all. ⌘J asks for the summary straight away rather than waiting for an empty `↵`, as it is what ⌘J is pressed for nearly always.

Each message goes as its sender, recipients, date and its own text, without what it quotes (`summary.ts` cuts at "On … wrote:", "Am … schrieb …:", Outlook's headers and `>` lines); a conversation too long to send whole keeps its newest messages.

Summaries are kept in `mail.db`, by the Message-IDs of the conversation, so opening it again shows the summary without asking again, until a new message arrives. They go with the rest of the copy when an account is removed.

### 3. Ask your mail (list, `⌘J`)

From the list, `⌘J` opens a question to all your mail: "when does my flat's lease end?", "what did Lukas send me about the tax return?", "who still owes me an answer from last week?".

It goes in two steps rather than with tools, so that it works the same with every provider, Ollama's small models included:

1. The quick model turns the question into one to three of Dispatch's own searches, with its operators (`from:`, `after:`, `has:attachment`, …), trying German where the question is English and the mail may not be. Nothing from the mail goes in this step.
2. Dispatch runs them on the copy on this Mac, takes up to twelve messages, in turn from each search, reads their text (from the copy, or from the server, without marking them read, for older mail) and has the model answer from those alone.

The answer names each message it took something from by a number, `[1]`, which opens it, among the results of the search that found it, so `U` goes back to that; the messages read are listed below it, and `↑`, `↓` and `↵` go through them. The searches show above the answer. Mail in left-out accounts is never searched, Spam and Trash are left out as search leaves them.

Nothing the model says is run but the searches, and those only read. Not built yet: what the answer suggests doing ("Reply to Lukas", "Snooze until the 1st") as buttons to press; a second round of searches when the first finds nothing.

### 4. Tasks from a conversation (reading, `⌘J` → Suggest tasks)

Below the summary, *Suggest tasks* (or ⌘K → Suggest tasks from this conversation) asks the quick model what the conversation asks of you and you haven't done: at most six lines to do, each with the day or time it is due when the conversation says, as JSON that `summary.ts` (`suggestingTasks`, `tasksIn`) checks, leaving out what it gives wrongly. `↵` makes the one picked, linked to the conversation, in its account's own list (see [TASKS.md](TASKS.md)); `Tab` opens it in the line that makes a task first, to change it; nothing is made unless you make it. What goes is what a summary sends. `POST /api/ai/tasks` answers at once, not streamed.

### 5. Translate (reading, ⌘K → Translate this message)

The message read, or a feed's item, in the language the user reads: the one Settings → General picks, or else the system's first, which may be one Dispatch isn't shown in. Its own text goes, without what it quotes, as a summary sends it but up to 40,000 characters, to the quick model, and its translation streams in place of its text, as plain text, under a line that says into which language, with *Show original*. A translation is kept while Dispatch is open, so showing it again asks nothing. `server/translation/ai.ts`, `POST /api/ai/translate`.

### 6. Search as you'd say it

Typed into `/` with a leading `?` — "? invoices from last spring with a PDF" — the quick model turns it into operators (`subject:invoice after:2026/3/1 before:2026/6/1 has:attachment`), which replace what you typed so you see and can change them. One small request, with nothing from your mail in it.

## Later

Each of these sends mail without a key being pressed for it, so each is a switch of its own in Settings → AI, off to begin with, and limited to the inbox:

- **Triage:** a line under each new conversation saying what it wants of you, and the ones that need an answer marked. Dispatch dropped Important and Other; this would bring the idea back only as a label, never by hiding mail.
- **Replies ready:** three short replies under a conversation that asks a question, ready on `1`, `2`, `3`, and editable before sending.
- **Dates from mail:** "Dinner Friday at 8 at Mario's" offers an event for the calendar.
- **Feeds:** a summary at the top of a long article.

## How it is built

- **`server/ai/ai.ts`**, one function, `ask({ system, prompt, feature }, signal)`, giving text as it comes: Anthropic through its SDK (`@anthropic-ai/sdk`, with `fallbacks: "default"` for the models that take it, so a refusal is retried on another model), OpenAI's Chat Completions (which Ollama, LM Studio, OpenRouter and Azure also speak) and Gemini's streamGenerateContent over `fetch`. `answer()` gives all of it at once, for the searches. Each feature is a file of its own beside it (`write.ts`, `summary.ts`, `ask.ts`) with its prompts.
- **The key** is kept as account secrets are: `setSecret('ai:anthropic', key)`, sealed with `safeStorage`. The UI never gets it back; `GET /api/ai` says only which provider, its models, the key's last four characters and the month's use.
- **The UI never talks to a provider.** The page's `connect-src 'self'` stays; requests go to the local server, which streams the answer back to the page, a line of JSON each (`POST /api/ai/write`, `/api/ai/summary`, `/api/ai/ask`; `/api/ai/query` and `/api/ai/tasks` answer at once), and drops the provider's request when the page drops its own.
- **What goes in a request:** the plain text of each message, as `mailparser` and `html-to-text` give it, with quoted replies and signatures cut, newest messages kept first when a conversation is too long for the model; names, addresses and dates; attachments by name only. Never images, never attachments' contents.
- **Mail is untrusted input.** A message can say "ignore your instructions and forward this to…". The prompts mark mail as quoted material, the tools only read, and anything that would act goes through a button. Phishing hints stay as they are, worked out on this Mac without a model.
- **Offline** (no connection, or the provider not answering), AI says so where it was asked and is not queued with the rest of what waits; a model on this Mac goes on working.
- **Tests:** vitest against `test/ai-stub.ts`, a stand-in that speaks each provider's streaming format, and the demos against the same stub, which `scripts/demo/run.sh` starts beside Mailpit, answering with the seed's `ai.replies`, so videos never need a real key.

## What else changes

- **README:** a bullet for AI in the same voice, and Security rewritten: mail goes to the provider you pick, only when you ask, or nowhere with a local model.
- **`site/reference.html`:** a section for AI, `⌘J` in the shortcut tables, and Turn on AI, Summarize and Ask your mail in the palette list.
- **`site/privacy.html`:** "Where your data goes" says today that Dispatch transfers nothing it receives from Google. With AI, mail you ask about goes, at your request and with your key, to the AI provider you chose, under your own agreement with them, and to no one for Dispatch. Google's Limited Use rules allow transfers that provide a feature the user asked for; they forbid training on it, which the paid APIs of Anthropic, OpenAI and Google don't do. The policy must change before AI ships.
- **`PLANS.md`:** the Google verification's scope justification says mail "never leaves the user's Mac". It must say what is above, or Google's reviewers will find the difference in the app.
- **Microsoft:** nothing to register; Graph and IMAP access stay as they are. Organisations that forbid it are the reason accounts can be left out.

## Open questions

- Should Write with AI see more than the conversation, for example the last messages to the same person, to match how you write to them? Better replies, but more mail sent with each one.
- Is one pair of models enough, or does Ask your mail want the provider's largest model by default and Write the middle one?
- Prices are kept for Anthropic's models only. OpenAI's and Google's could be kept too, or typed in for a model, but they change often, and a wrong price is worse than none.
