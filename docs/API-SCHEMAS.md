# Plan: API contracts as schemas, answers as classes

Status: stages 0, 1 and 2 done, uncommitted (2026-12-14). Every area is a schema; `call`, stream lines, server events and the server's bodies and queries are parsed. Left: `handing.ts` types six stored things with `unchecked`. `server/cli.ts` and the Mac-to-server caller in `server/link.ts` parse answers too, through `serverCaller`. Stage 3 done too: the route handlers' own type checks and coercions are gone. Stage 4a, the survey, is at the end. Stage 4b done: `Thread`, `CalendarEvent` and `Occurrence` on a `Timed` base, `Task`, `TaskList` and `Folders` are classes, and settings defaults are in the schema. `Invite` and `Folder` stayed data. Stage 5 done: each route file gets its `app` from `serving`, names are alike across the contracts, AGENTS.md and MAP.md describe it.

Stage 0 measured: checking a 766 KB message page against its schema takes about 2.5 ms (JSON.parse alone about 2 ms);
type-check time is unchanged with three of nineteen areas converted. Found on the way: strict parsing makes every
test fixture a complete answer, and code that bolts fields onto an occurrence by spread (bookings, reminders) has to
say it holds plain data. Both grow with each area and each class.

## Goal

A route's contract is written once, as a schema. The types, the parsing in `call()`, the server's check of what it is
sent, and the classes the window works with all follow from it. That is the means; the point is that logic about a type lives on the type, as class methods,
rather than in functions scattered across the app (stage 4). `Occurrence` is the first class; its first method is
`isAllDay(day)`, which the status chip uses in place of `lastsAllDay`.

## Where things stand

- 277 routes in 19 type-only files, `server/api/*.d.ts`, plus `server/events.d.ts`. About 450 files import types from them.
- `call()` (`ui/src/api.ts`) returns `response.json()` unparsed. Streams (`apiStream`, `apiLines`) and server events
  (`useServerEvents.ts`) are read the same way.
- The server checks bodies by hand: 16 `misfit()` calls and a few `typeof` checks in `server/routes/`.
- No schema library is installed. valibot is at 1.6.0.
- The contract files import each other in cycles (mail ↔ calendar, mail ↔ settings, compose ↔ files,
  settings → ai → mail → settings). Types allow that; runtime modules don't, and `imports.mjs cycles` forbids it.

## Design

1. **Contract modules.** Each `server/api/<area>.d.ts` becomes `server/api/<area>.ts`: valibot schemas, the types
   inferred from them and exported under today's names, and one `routes` table per area
   (`'GET /api/occurrences': { query, answer: v.array(Occurrence) }`). They import only valibot, each other and pure
   modules, as `server/text/fold.ts` does. Field docs stay, on the schema's fields.
2. **No cycles.** A type two areas share moves to the area it is about, or to a module below both. `v.lazy` is not
   used to paper over a cycle.
3. **Route types.** `All`, `Answer`, `Args`, `Body`, `App` in `routes.ts` are derived from the tables. A handler
   answers with a schema's input (plain data or an instance); the window receives its output (instances).
4. **The window.** `call()` parses each answer with its route's schema; `apiStream` and `apiLines` parse each line;
   `useServerEvents` parses each event (`server/events.ts`). An answer that doesn't fit throws.
5. **The server.** Routes are registered through one wrapper that parses `req.body` and `req.query` with the route's
   schema and refuses with `misfit()`. The hand checks it covers are deleted.
6. **Classes.** A class is declared beside its schema and merges the schema's fields, so they are listed once. It is
   immutable: `with(change)` returns a new instance and replaces `{ ...o, change }`. The schema builds instances with
   a transform. The server builds instances too where it makes the data, so both sides hold one type. Functions that
   take the type as their subject move onto it.

## Decisions to confirm

- **valibot** over zod: smaller in the window's bundle, same abilities here.
- **One class on both sides** (point 6), rather than plain data on the server and instances only in the window.
- **Which types become classes after `Occurrence`.** Proposed after the pilot, with what each would gain; not decided
  here.

## Risks, checked first

- **Parsing time.** Stage 0 measures a full `GET /api/messages` page and a month of occurrences. If parsing a page
  costs more than about 5 ms, we stop and decide before converting further.
- **Untangling the cycles** may move types between areas; that changes where ~450 files import from.
- **Type-check speed** with 277 inferred routes. Measured in stage 0 too.

## Stages

Conductor: the main session (Fable). It does stage 0 itself, briefs each agent, reviews every diff against AGENTS.md
before it is committed, and runs the checks. Agents run on Sonnet, each in its own worktree; their commits are
rebased onto the branch one at a time, never merged.

| Stage | Who | What | Done when |
| --- | --- | --- | --- |
| 0. Foundation and pilot | Conductor | Add valibot (docs checked first). Route kit in `routes.ts`, parsing in `call()`, the server wrapper, the class base. Map the cycles and decide where each shared type goes. Convert `accounts`, `tasks` and `calendar`. `Occurrence` class with `isAllDay` and `with`; chip uses it. Measure parsing and type-check time. | Tests and typecheck pass; timings reported; you approve the pattern |
| 1. Contracts | Agents, in waves by dependency | One agent per area file. Wave A: `session`, `voice`, `feeds`, `extensions`, `files`+`compose`. Wave B: `mail`+`settings`+`trust`+`ai` (one agent: they are tangled). Wave C: `people`, `link`, `handing`, `later`, `desktop`, `events`. | Every route has a schema; the pass-through for unconverted routes is deleted |
| 2. Import paths | One agent | Importers name `.ts` instead of `.js`. Mechanical. | Typecheck passes |
| 3. Server checks | Agents, per route file | Delete hand checks the schemas now make. | Route tests pass |
| 4a. Survey | Conductor, with read-only agents per area | Go through `ui/src` and `server` for logic that belongs to a type: functions whose subject is one contract type, rules about it repeated in several places, copies made by spread. Report per type what would move onto a class and what stays a function. | You pick the classes from the report |
| 4b. Classes | Agents, one class each | Schema transform, the surveyed logic moved onto the class, spreads replaced, fixtures updated. | Per class: tests and typecheck pass |
| 5. Wrap-up | Conductor | `code-simplifier` over the whole diff, AGENTS.md and MAP.md updated (`server/api/*.d.ts` mentions), full `npm test`. | All green |

During stages 0 and 1 the branch holds both kinds of contract: `call()` parses routes that have a schema and passes
the rest through. That path exists only on the branch and is deleted at the end of stage 1.

## What a user would notice

- The status chip no longer shows an event on days it covers whole.
- Nothing else. A server answer that doesn't fit its contract would now fail loudly in the window instead of
  showing wrong data.

## Not in this plan

- Schemas for what the window stores locally.
- The extension API (`extensions/dispatch.d.ts`) beyond following renamed types.

## Stage 4a: what should be class logic (survey, 2026-12-14)

Four read-only agents went through the code by type family; the conductor spot-checked the claims below in the code.

What holds for every class:
- The window gets instances from `call`; the server gets them only in bodies. What the server builds itself and wants
  methods on, it makes with `new` (as `copy.ts` does for `Occurrence`).
- The server reaches Electron's main process by structured clone (`desktop/server.ts`), so what goes to `desktop/`
  (reminders, notifications) arrives plain. `desktop/` keeps free functions or makes the instance on arrival.
- A `made` schema has no `.entries`; where a type's fields are spread into other schemas, the fields schema stays
  beside the class (`OccurrenceFields`).
- What is kept outside the API as JSON (kept drafts, `schedule.json`, `templates.json`, `accounts.json`,
  `settings.json`, the folder list in sqlite) comes back plain unless it is parsed on reading.

Do, in this order:
1. `Thread` (ui/src/mail/threads.ts), window only: one builder, about 40 call sites of free functions over it
   (`conversationOf`, `idsOf`, `mailOf`, `labelsOn`, `filesOf`, `sizeKey`, `face`, `namesOf`, `newestFromOthers`).
   `latest`, `seen`, `starred`, `date`, `woke` become getters over `messages`, which ends copies with stale ones
   (`useLabels.ts:169`).
2. Settings defaults in the schema, no class: `v.optional(schema, default)` in `Settings`, `Appearance` and
   `Notifications`, the server parsing `settings.json` with it on reading, and a partial schema without defaults for
   what the window saves. About 25 `settings.x ?? default` sites in window and server go (`undoSend ?? 5` is in
   `Writing.tsx`, `useCompose.ts` and `cli.ts`; `feedOrder` has a default in one place and none in another).
3. Calendar: `CalendarEvent` onto `holding(EventData)` with `mayDelete` (the rule is in `EventMenu.tsx`, `Events.tsx`
   and `writing.ts`) and `isChangeable`; one timed base for `Occurrence`, `Invite`, `EventData` and spans
   (`startMs`, `endMs`, `overlaps`, `onDay`, `isOver`, `byStart`) for the 40-odd inline `msOf(x.start)`; on
   `Occurrence` also `isLive` (not cancelled, not declined).
4. `Task` and `TaskList`: `isLate`, `dueDay`, `isDueBy`, `isStep`, `listIn`, `canHave`, comparators; `ownName`,
   `isLocal`, `isReminders`. About 50 sites, 4 copies to turn into `with`. `timed` stays a function of the `due`
   text, which `desktop/` and the task editor call without a task.
5. A folder list (`byRole`, `at`, `roleOf`) shared by server and window, for the four role lookups
   (`folderFor`, `keptFolderFor`, `withRole`, `folderAt`) and three `roleOf`s; `Folder` itself keeps the functions
   in `foldernames.ts`.

Decide separately:
- `Summary`: the identity helpers (`ids`, `item`, `asked`, `taskMail`, the date order) are written 4 to 6 times
  each and would be methods, but the server's summary holds more than the contract's, five places build one, and
  about 139 test literals do. Shared functions first; a class once the server's builders are one.
- `Account`: the most scattered checks (about 43 on `kind`, 30 on `via`) and the dearest: most of the logic is on
  the stored account, plain in `accounts.json` and handed between servers, with 44 `Pick<Account, …>` parameter
  types and 220 test literals. It belongs with giving stored data schemas (the `unchecked` in `handing.ts`).

Leave as data: `Message`, `Page`, `Draft` (edited by spread at about 65 sites and kept as JSON in three files;
`recipients`, the sending address and `isAnswering` as shared functions), `Attachment`, `Template`, `View` (one key
function for the four there are), `Filter`, `Person` (`displayName` is shared already), `Correspondent` and
`PersonInfo` (shared address functions), `Feed`, `Favorite`, `FreeBusy`, `Booking`, the booking kinds, `Identity`,
certificates, `ServerEvent`.

Small things found on the way: `cli.ts:239` orders events by comparing `start` as text, which is wrong across
all-day days and offsets; two `flightNumber`s format differently (`bookingText.ts`, `airports.ts`); `useTriage.ts`
writes one flag update twice; the chip rounds minutes up and reminders round to the nearest; `GET /api/feeds` has
no caller in the window.
