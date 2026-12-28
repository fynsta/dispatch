# iOS

## Reading a typed line

The iPhone reads a line such as "Study 2h tomorrow" with the Mac's own code, run by JavaScriptCore. `readLine.ts` puts
the parser (`server/text/typedTimes.ts`) and what a line makes (`whatLineMakes` in `server/calendar/plan.ts`) together,
and `readLine.bundle.js` is the two of them in one file, committed so that building the app needs no Node.

After a change to `readLine.ts` or anything it imports, bundle it again and commit the result with the change:

```bash
npm run bundle:ios
```

`npm run typecheck` fails while the bundle is out of date. Don't edit it by hand, and settle a conflict in it by bundling
again. The names of weekdays and months are written into it, so they are the Mac's whatever iOS calls them.

The bundle defines one global, `dispatchLine`:

```js
dispatchLine.readLine(text, { language, morning, weekStart, monthFirst }, { plan, other, flipped }, now)
```

- `language` is the phone's (`de`, `de-AT`), read as English where Dispatch does not speak it, `morning` the hour a day
  without a time starts at, `weekStart` the first weekday (0 is Sunday), and `monthFirst` whether 5/6 is May 6 in English.
- `plan` is the plan calendar's ID and `other` that of the calendar appointments go to, each left out when there is none.
  `flipped` turns a to-do into an event and back.
- `now` is a `Date`, the current time when `null` or left out.

It answers with the line (`summary`, `location`, `start`, `end`, `allDay`, `repeat`, `length` in milliseconds, …) and what
it makes: `todo`, the ID of its `calendar`, and `placed`, which is `null` for an event made as typed. Otherwise `placed`
holds the `day`, the time to look for free time `from`, the `minutes`, the `repeat`, and whether it `joinsBatch`.
`needs` is `'name'` or `'time'` where that is missing and nothing can be made yet, otherwise `null`.
