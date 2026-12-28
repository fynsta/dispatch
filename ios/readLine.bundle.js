var dispatchLine = (function(exports) {
	Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
	const MINUTE_MS = 6e4;
	const HOUR_MS = 60 * MINUTE_MS;
	const DAY_MS = 24 * HOUR_MS;
	const daysIn$1 = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
	const isDayOf = (year, month, day) => Number.isInteger(month) && Number.isInteger(day) && month >= 1 && month <= 12 && day >= 1 && day <= daysIn$1(year ?? 2e3, month - 1);
	const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
	const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
	function on(base, days, hour, minute = 0) {
		const date = addDays(base, days);
		date.setHours(hour, minute, 0, 0);
		return date;
	}
	const startOfWeek = (date, first = 1) => addDays(startOfDay(date), -((date.getDay() - first + 7) % 7));
	const ahead = (now, weekday) => (weekday - now.getDay() + 7) % 7 || 7;
	const weekendDay = (now, hour) => on(now, now.getDay() % 6 === 0 ? 0 : ahead(now, 6), hour);
	const nextWeek = (now, first, hour) => on(startOfWeek(now, first), 7, hour);
	function addMonths(date, months, day = date.getDate()) {
		const moved = new Date(date);
		moved.setFullYear(date.getFullYear(), date.getMonth() + months, Math.min(day, new Date(date.getFullYear(), date.getMonth() + months + 1, 0).getDate()));
		return moved;
	}
	new RegExp(`^[-*+•]\\s+([☐☑])`, "u");
	const joinsBatch = (todo) => !todo.repeat && todo.minutes <= 5;
	const isAppointment = (line) => Boolean(line.location) || Boolean(line.repeat && line.timed);
	function whatLineMakes(line, { plan, other, flipped }, now = /* @__PURE__ */ new Date()) {
		const timed = Boolean(line.start) && !line.allDay;
		const atClock = timed && !line.around;
		const todo = Boolean(plan) && isAppointment({
			...line,
			timed: atClock
		}) === flipped;
		const minutes = line.length ? Math.round(line.length / MINUTE_MS) : 5;
		const placed = todo && !line.location && minutes <= 720 && (line.repeat ? !atClock : !timed) ? {
			day: (line.repeat && !line.dated ? null : line.start) ?? now,
			from: timed ? line.start : null,
			minutes,
			repeat: line.repeat,
			joinsBatch: joinsBatch({
				minutes,
				repeat: line.repeat
			})
		} : null;
		const needs = !line.summary.trim() ? "name" : !placed && !line.start ? "time" : null;
		return {
			todo,
			calendar: todo ? plan : other ?? plan,
			placed,
			needs
		};
	}
	const TRANSLATED = ["en", "de"];
	const isLanguage = (value) => TRANSLATED.includes(value);
	function systemLanguage(preferred = []) {
		return preferred.map((tag) => tag?.toLowerCase().split("-")[0]).find(isLanguage) ?? "en";
	}
	const NAMES = {
		"en": {
			"weekday": [
				["sunday", 0],
				["monday", 1],
				["tuesday", 2],
				["wednesday", 3],
				["thursday", 4],
				["friday", 5],
				["saturday", 6],
				["sun", 0],
				["mon", 1],
				["tue", 2],
				["wed", 3],
				["thu", 4],
				["fri", 5],
				["sat", 6],
				["tues", 2],
				["weds", 3],
				["thur", 4],
				["thurs", 4]
			],
			"month": [
				["january", 0],
				["february", 1],
				["march", 2],
				["april", 3],
				["may", 4],
				["june", 5],
				["july", 6],
				["august", 7],
				["september", 8],
				["october", 9],
				["november", 10],
				["december", 11],
				["jan", 0],
				["feb", 1],
				["mar", 2],
				["apr", 3],
				["jun", 5],
				["jul", 6],
				["aug", 7],
				["sep", 8],
				["oct", 9],
				["nov", 10],
				["dec", 11],
				["sept", 8]
			]
		},
		"de": {
			"weekday": [
				["sonntag", 0],
				["montag", 1],
				["dienstag", 2],
				["mittwoch", 3],
				["donnerstag", 4],
				["freitag", 5],
				["samstag", 6],
				["so", 0],
				["mo", 1],
				["di", 2],
				["mi", 3],
				["do", 4],
				["fr", 5],
				["sa", 6]
			],
			"month": [
				["januar", 0],
				["februar", 1],
				["märz", 2],
				["april", 3],
				["mai", 4],
				["juni", 5],
				["juli", 6],
				["august", 7],
				["september", 8],
				["oktober", 9],
				["november", 10],
				["dezember", 11],
				["jan", 0],
				["feb", 1],
				["mär", 2],
				["apr", 3],
				["jun", 5],
				["jul", 6],
				["aug", 7],
				["sep", 8],
				["okt", 9],
				["nov", 10],
				["dez", 11],
				["sept", 8],
				["mrz", 2]
			]
		}
	};
	const namesIn = (language, kind) => new Map(NAMES[language][kind]);
	const TIME_WORDS = {
		en: {
			in: "in",
			one: "an?|one",
			half: "half an?",
			minute: "m|min|mins?|minutes?",
			hour: "h|hrs?|hours?",
			day: "d|days?",
			week: "w|wks?|weeks?",
			month: "months?",
			year: "y|yrs?|years?",
			numbers: {
				two: 2,
				three: 3,
				four: 4,
				five: 5,
				six: 6,
				seven: 7,
				eight: 8,
				nine: 9,
				ten: 10,
				eleven: 11,
				twelve: 12
			},
			today: "today",
			tomorrow: "tomorrow|tmrw?",
			yesterday: "yesterday",
			last: "last|previous",
			next: "next",
			coming: "coming|upcoming",
			this: "this|current",
			nextWeek: "next week",
			weekend: "(?:this )?weekend",
			nextMonth: "next month",
			beforeWeekday: "next|on",
			beforeHour: "at",
			am: "am",
			pm: "pm",
			ordinal: "st|nd|rd|th",
			parts: {
				morning: 8,
				noon: 12,
				afternoon: 13,
				evening: 18,
				tonight: 20,
				night: 20
			},
			beforePart: "in the|this",
			tonight: "tonight",
			filler: "at|on|in",
			for: "for",
			allDay: "all[ -]day",
			from: "from",
			through: "to|until|till|through|thru",
			joins: "at|on|in|by|due|until|till",
			place: "at",
			every: "every",
			other: "other",
			daily: "daily",
			weekly: "weekly",
			monthly: "monthly",
			yearly: "yearly|annually",
			weekdays: {
				tues: 2,
				weds: 3,
				thur: 4,
				thurs: 4
			},
			months: { sept: 8 }
		},
		de: {
			in: "in",
			one: "eine[mnr]?|ein",
			half: "(?:eine )?halbe",
			minute: "m|min|minuten?",
			hour: "h|std|stunden?",
			day: "d|tage?n?|tages",
			week: "w|wochen?",
			month: "monate?n?|monats",
			year: "jahre?n?|jahres",
			numbers: {
				zwei: 2,
				drei: 3,
				vier: 4,
				fünf: 5,
				sechs: 6,
				sieben: 7,
				acht: 8,
				neun: 9,
				zehn: 10,
				elf: 11,
				zwölf: 12
			},
			today: "heute",
			tomorrow: "morgen",
			dayAfterTomorrow: "übermorgen",
			yesterday: "gestern",
			dayBeforeYesterday: "vorgestern",
			last: "letzte[mnrs]?|vergangene[mnrs]?|vorige[mnrs]?",
			next: "nächste[mnrs]?",
			coming: "kommende[mnrs]?|bevorstehende[mnrs]?|anstehende[mnrs]?",
			this: "diese[mnrs]?",
			nextWeek: "(?:nächste|kommende) woche",
			weekend: "(?:am |dieses |(?:am )?kommenden )?wochenende",
			nextMonth: "(?:nächsten|nächster|kommenden) monat",
			beforeWeekday: "nächste[nr]?|kommenden|am",
			beforeHour: "um",
			oclock: "uhr",
			ordinal: "\\.",
			parts: {
				morgens: 8,
				früh: 8,
				vormittag: 10,
				vormittags: 10,
				mittag: 12,
				mittags: 12,
				nachmittag: 13,
				nachmittags: 13,
				abend: 18,
				abends: 18,
				nacht: 20
			},
			beforePart: "am",
			filler: "um|am|in",
			for: "für",
			allDay: "ganztägig|den ganzen tag",
			from: "von",
			through: "bis",
			joins: "um|am|in|bis",
			place: "bei",
			every: "jede[nsr]?|alle",
			other: "zweite[nr]?",
			daily: "täglich",
			weekly: "wöchentlich",
			monthly: "monatlich",
			yearly: "jährlich",
			months: { mrz: 2 }
		}
	};
	const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const anyOf = (names) => [...names].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
	function monthComesFirst(first, second, english) {
		if (first > 12 || second > 12) return second > 12;
		return english ? null : false;
	}
	new RegExp(`(?<![\\d:])([01]?\\d|2[0-3]):([0-5]\\d)(?!\\d)(?:\\s?([AaPp])\\.?\\s?[Mm]\\.?)?`, "g");
	const MONTH = "(\\p{L}{3,20})\\.?";
	new RegExp(`(?<![\\p{L}\\p{N}])(\\d{1,2})(?:\\.|st|nd|rd|th)? ${MONTH},? ?(\\d{4}|\\d{2}(?![\\d:]))?`, "gu"), new RegExp(`(?<![\\p{L}\\p{N}])${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?![\\d:.])(?:,? (\\d{4}))?`, "gu");
	const DASH = "[-–—]";
	const whole = (source) => new RegExp(`^(?:${source})$`, "u");
	const spaced = (source) => new RegExp(` (?:${source}) `, "u");
	const compiled = /* @__PURE__ */ new Map();
	function wordsOf({ language: tongue }) {
		if (!compiled.has(tongue)) compiled.set(tongue, compile(tongue));
		return compiled.get(tongue);
	}
	function compile(tongue) {
		const words = TIME_WORDS[tongue];
		const weekdays = namesIn(tongue, "weekday");
		const months = namesIn(tongue, "month");
		const month = anyOf(months.keys());
		const unit = [
			words.minute,
			words.hour,
			words.day,
			words.week
		].join("|");
		const suffix = [
			words.am,
			words.pm,
			words.oclock,
			"(?<=\\d\\d ?)h"
		].filter(Boolean).join("|");
		const clock = `\\d{1,2}(?::\\d{2})? ?(?:${suffix})?`;
		return {
			vocabulary: words,
			weekdays,
			months,
			units: [
				[whole(words.minute), MINUTE_MS],
				[whole(words.hour), HOUR_MS],
				[whole(words.day), DAY_MS],
				[whole(words.week), 7 * DAY_MS]
			],
			one: whole(words.one),
			half: whole(words.half),
			am: words.am ? whole(words.am) : null,
			pm: words.pm ? whole(words.pm) : null,
			relative: new RegExp(`^ (?:${words.in} )?(\\d+(?:\\.\\d+)?|${words.one}) ?(\\p{L}+) $`, "u"),
			ahead: new RegExp(` (?:${words.in} )?(\\d+|${words.one}) ?(${words.day}|${words.week}) `, "u"),
			dayMonth: new RegExp(` (\\d{1,2})(?:${words.ordinal})? (${month})\\.?(?: (\\d{4}))? `, "u"),
			monthDay: new RegExp(` (${month})\\.? (\\d{1,2})(?:${words.ordinal})?(?: (\\d{4}))? `, "u"),
			today: spaced(words.today),
			dayAfterTomorrow: words.dayAfterTomorrow ? spaced(words.dayAfterTomorrow) : null,
			tomorrow: spaced(words.tomorrow),
			nextWeek: spaced(words.nextWeek),
			weekend: spaced(words.weekend),
			nextMonth: spaced(words.nextMonth),
			weekday: new RegExp(` (?:(?:${words.beforeWeekday}) )?(${anyOf(weekdays.keys())})\\.? `, "u"),
			hour: new RegExp(` (?:(?:${words.beforeHour}) )?(\\d{1,2})(?::(\\d{2}))? ?(${suffix})? `, "u"),
			part: new RegExp(` (?:(?:${words.beforePart}) )?(${anyOf(Object.keys(words.parts))}) `, "u"),
			filler: new RegExp(`(?<!\\p{L})(?:${words.filler})(?!\\p{L})`, "gu"),
			length: new RegExp(` (?:${words.for}) (\\d+(?:[.,]\\d+)?|${words.half}|${words.one}) ?(${unit})\\.?(?= |$)`, "u"),
			lengthOnNumber: new RegExp(`(?<! (?:${words.in})) (?:(\\d(?:[.,]\\d+)?)(${words.hour})|(\\d{1,3})(${words.minute}))(?= |$)`, "u"),
			allDay: new RegExp(` (?:${words.allDay})(?= |$)`, "u"),
			range: new RegExp(` (?:(${words.from}) )?(${clock}) ?(?:${words.through}|${DASH}) ?(${clock})(?= |$)`, "u"),
			through: whole(`${words.through}|${DASH}`),
			beforeHour: whole(words.beforeHour),
			joins: whole(words.joins),
			place: whole(words.place),
			every: whole(words.every),
			other: whole(words.other),
			alone: whole([
				words.daily,
				words.weekly,
				words.monthly,
				words.yearly
			].join("|")),
			freqs: [
				[whole(`${words.day}|${words.daily}`), "DAILY"],
				[whole(`${words.week}|${words.weekly}`), "WEEKLY"],
				[whole(`${words.month}|${words.monthly}`), "MONTHLY"],
				[whole(`${words.year}|${words.yearly}`), "YEARLY"]
			]
		};
	}
	function read(input, by, now = /* @__PURE__ */ new Date(), { past = false, afternoon = false } = {}) {
		const here = wordsOf(by);
		const { morning } = by;
		let text = ` ${input.toLowerCase().replace(/,/g, " ").replace(/\s+/g, " ")} `;
		const relative = text.match(here.relative);
		const unit = relative && here.units.find(([pattern]) => pattern.test(relative[2]))?.[1];
		if (relative && unit) {
			const count = here.one.test(relative[1]) ? 1 : Number(relative[1]);
			const days = count * unit / DAY_MS;
			return Number.isInteger(days) ? {
				at: on(now, days, now.getHours(), now.getMinutes()),
				timed: false,
				dated: true
			} : {
				at: new Date(now.getTime() + count * unit),
				timed: true
			};
		}
		const got = {
			day: null,
			hour: null,
			minute: 0
		};
		const take = (pattern, use) => {
			const match = text.match(pattern);
			if (!match) return;
			use(match);
			text = text.replace(match[0], " ");
		};
		const date = (year, month, day, yearGiven) => {
			const make = (y) => isDayOf(y, month + 1, day) ? new Date(y, month, day, morning) : null;
			let found = make(year);
			if (!yearGiven) {
				found = null;
				for (let y = year; y <= year + 8 && !found; y++) {
					const candidate = make(y);
					if (candidate && (y > year || on(candidate, past ? 8 : 1, 0) > now)) found = candidate;
				}
			}
			if (!found) return void (got.wrong = true);
			got.day = found;
		};
		const fullYear = (y) => !y ? now.getFullYear() : y.length === 2 ? 2e3 + Number(y) : Number(y);
		take(here.ahead, (m) => {
			const unit = here.units.find(([pattern]) => pattern.test(m[2]))[1];
			const count = here.one.test(m[1]) ? 1 : Number(m[1]);
			got.day = on(now, count * unit / DAY_MS, morning);
		});
		take(/ (\d{4})-(\d{1,2})-(\d{1,2}) /, (m) => date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), true));
		take(/ (\d{1,2})\.(\d{1,2})(?:\.(\d{4}|\d{2})?)? /, (m) => date(fullYear(m[3]), Number(m[2]) - 1, Number(m[1]), Boolean(m[3])));
		take(/ (\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))? /, (m) => {
			const monthFirst = monthComesFirst(Number(m[1]), Number(m[2]), by.language === "en") ?? by.monthFirst;
			date(fullYear(m[3]), Number(monthFirst ? m[1] : m[2]) - 1, Number(monthFirst ? m[2] : m[1]), Boolean(m[3]));
		});
		take(here.dayMonth, (m) => date(fullYear(m[3]), here.months.get(m[2]), Number(m[1]), Boolean(m[3])));
		take(here.monthDay, (m) => date(fullYear(m[3]), here.months.get(m[1]), Number(m[2]), Boolean(m[3])));
		take(here.today, () => got.day = on(now, 0, morning));
		if (here.dayAfterTomorrow) take(here.dayAfterTomorrow, () => got.day = on(now, 2, morning));
		take(here.tomorrow, () => got.day = on(now, 1, morning));
		take(here.nextWeek, () => got.day = nextWeek(now, by.weekStart, morning));
		take(here.weekend, () => got.day = weekendDay(now, morning));
		take(here.nextMonth, () => got.day = addMonths(on(now, 0, morning), 1));
		take(here.weekday, (m) => got.day = on(now, ahead(now, here.weekdays.get(m[1])), morning));
		take(here.hour, (m) => {
			const hour = Number(m[1]);
			const twelve = !m[3] ? null : here.am?.test(m[3]) ? 0 : here.pm?.test(m[3]) ? 12 : null;
			const later = afternoon && !m[3] && m[2] === void 0 && !m[1].startsWith("0") && hour >= 1 && hour <= 7;
			got.hour = later ? hour + 12 : twelve === null ? hour : hour > 12 ? 24 : hour % 12 + twelve;
			got.minute = Number(m[2] ?? 0);
			got.exact = Boolean(m[3]) || m[1].startsWith("0");
		});
		take(here.part, (m) => {
			const part = here.vocabulary.parts[m[1]];
			if (got.hour !== null && !got.exact && part >= 13 && got.hour >= (part >= 20 ? 6 : 1) && got.hour <= 11) got.hour += 12;
			got.around = got.hour === null;
			got.hour ??= part;
			if (m[1] === here.vocabulary.tonight) got.day ??= on(now, 0, morning);
		});
		const { day, hour, minute, wrong, around = false } = got;
		if (wrong || text.replace(here.filler, "").trim() || !day && hour === null || minute > 59 || (hour ?? 0) > 23) return null;
		if (!day) {
			const today = on(now, 0, hour, minute);
			return {
				at: today > now ? today : on(now, 1, hour, minute),
				timed: true,
				around,
				dated: false
			};
		}
		const result = new Date(day);
		if (hour !== null) result.setHours(hour, minute, 0, 0);
		return result > now || past ? {
			at: result,
			timed: hour !== null,
			around,
			dated: true
		} : null;
	}
	function parseEvent(input, by, now = /* @__PURE__ */ new Date()) {
		const here = wordsOf(by);
		const typed = input.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
		const found = repeatIn(typed, by);
		const repeat = found.repeat && !(found.rest.length === typed.length - 1 && found.rest.join(" ") === typed.slice(1).join(" ") && !here.every.test(typed[0].toLowerCase())) ? found.repeat : null;
		let text = ` ${(repeat ? found.rest : typed).join(" ")} `;
		let length = null;
		let until = null;
		let allDay = false;
		const lower = () => text.toLowerCase();
		const cut = (match, keep = " ") => text = text.slice(0, match.index) + keep + text.slice(match.index + match[0].length);
		const lasts = lower().match(here.length) ?? lower().match(here.lengthOnNumber);
		if (lasts) {
			const [amount, unit] = lasts.slice(1).filter(Boolean);
			length = (here.half.test(amount) ? .5 : here.one.test(amount) ? 1 : Number(amount.replace(",", "."))) * here.units.find(([pattern]) => pattern.test(unit))[1];
			cut(lasts);
		}
		const wholeDay = lower().match(here.allDay);
		if (wholeDay) allDay = true, cut(wholeDay);
		const range = lower().match(here.range);
		if (range && (/[^\d\s]/.test(range[2] + range[3]) || range[1])) {
			until = range[3];
			cut(range, ` ${range[2]} `);
		}
		const words = text.trim().split(" ").filter(Boolean);
		const days = daysIn(words, by, now);
		const best = !days && timeIn(words, by, now, Boolean(until));
		let rest = words;
		let start = null;
		let end = null;
		if (days) {
			({rest, start, end} = days);
			allDay = true;
		} else if (best) {
			rest = best.rest;
			start = best.at;
			allDay ||= !best.timed;
			if (allDay) {
				start = startOfDay(start);
				end = addDays(start, Math.max(1, Math.round((length ?? 864e5) / DAY_MS)));
			} else {
				const ends = until && read(until, by, start, { past: true });
				end = ends ? on(start, 0, ends.at.getHours(), ends.at.getMinutes()) : new Date(start.getTime() + (length ?? 36e5));
				const later = new Date(end.getTime() + 12 * HOUR_MS);
				if (end <= start && /^\d{1,2}(:\d{2})?$/.test(until.trim()) && end.getHours() < 12 && later > start && later.getDate() === start.getDate()) end = later;
				if (end <= start) end = new Date(end.getTime() + DAY_MS);
			}
		}
		const placeIndex = rest.findLastIndex((w, i) => i > 0 && (here.place.test(w.toLowerCase()) || w === "@" || w.startsWith("@") && w.length > 1));
		const place = placeIndex < 0 ? [] : rest[placeIndex].length > 1 && rest[placeIndex].startsWith("@") ? [rest[placeIndex].slice(1), ...rest.slice(placeIndex + 1)] : rest.slice(placeIndex + 1);
		return {
			summary: (placeIndex < 0 ? rest : rest.slice(0, placeIndex)).join(" "),
			location: place.join(" "),
			start,
			end,
			allDay,
			repeat,
			length,
			around: Boolean(best && best.around && !allDay),
			dated: Boolean(days || best && best.dated)
		};
	}
	function timeIn(words, by, now, range = false) {
		const here = wordsOf(by);
		let best = null;
		for (let from = 0; from < words.length; from++) for (let to = words.length; to > from; to--) {
			if (best && to - from <= best.to - best.from) break;
			const run = words.slice(from, to);
			if (run.length === 1 && /^\d{1,2}$/.test(run[0]) && !range && !here.beforeHour.test(words[from - 1]?.toLowerCase() ?? "")) continue;
			if (joinsAtEdge(run, by)) continue;
			const found = read(run.join(" "), by, now, {
				past: true,
				afternoon: true
			});
			if (found) best = {
				from,
				to,
				...found
			};
		}
		if (!best) return null;
		return {
			at: best.at,
			timed: best.timed,
			around: best.around,
			dated: best.dated,
			rest: [...words.slice(0, best.from - joinedBefore(words, best.from, by)), ...words.slice(best.to)]
		};
	}
	const joins = (word, by) => wordsOf(by).joins.test(word.toLowerCase());
	const joinsAtEdge = (run, by) => joins(run[0], by) || joins(run.at(-1), by);
	const joinedBefore = (words, from, by) => from > 0 && joins(words[from - 1], by) ? 1 : 0;
	function daysIn(typed, by, now) {
		const pieces = typed.flatMap((word, source) => (read(word, by, now, { past: true }) ? [word] : word.split(new RegExp(`(${DASH})`, "u")).filter(Boolean)).map((piece) => ({
			piece,
			source
		})));
		const words = pieces.map(({ piece }) => piece);
		const day = (run, from, past) => {
			if (joinsAtEdge(run, by)) return null;
			const found = read(run.join(" "), by, from, { past });
			return found && !found.timed ? found.at : null;
		};
		const wholeFrom = (i) => pieces[i - 1]?.source !== pieces[i].source;
		const wholeTo = (i) => pieces[i]?.source !== pieces[i - 1].source;
		for (let through = 1; through < words.length - 1; through++) {
			if (!wordsOf(by).through.test(words[through].toLowerCase())) continue;
			for (let from = 0; from < through; from++) {
				const first = wholeFrom(from) && day(words.slice(from, through), now, true);
				if (!first) continue;
				for (let to = words.length; to > through + 1; to--) {
					const last = wholeTo(to) && day(words.slice(through + 1, to), first, false);
					if (!last) continue;
					const before = pieces[from].source;
					return {
						start: startOfDay(first),
						end: addDays(last, 1),
						rest: [...typed.slice(0, before - joinedBefore(typed, before, by)), ...typed.slice(pieces[to - 1].source + 1)]
					};
				}
			}
		}
		return null;
	}
	function repeatIn(words, by) {
		const here = wordsOf(by);
		for (let i = 0; i < words.length; i++) {
			const word = words[i].toLowerCase();
			const alone = here.alone.test(word) && here.freqs.find(([p]) => p.test(word));
			if (alone) return {
				repeat: `FREQ=${alone[1]}`,
				rest: words.filter((_, j) => j !== i)
			};
			if (!here.every.test(word)) continue;
			const found = everyFrom(words, i + 1, by);
			if (found) return {
				repeat: found.repeat,
				rest: [...words.slice(0, i), ...words.slice(found.end)]
			};
		}
		return {
			repeat: null,
			rest: words
		};
	}
	function everyFrom(words, at, by) {
		const here = wordsOf(by);
		const next = words[at]?.toLowerCase() ?? "";
		const counted = /^\d+$/.test(next);
		const count = counted ? Number(next) : here.other.test(next) ? 2 : 1;
		const unitAt = counted || here.other.test(next) ? at + 1 : at;
		const unit = words[unitAt]?.toLowerCase() ?? "";
		const rule = (freq) => `FREQ=${freq}${count > 1 ? `;INTERVAL=${count}` : ""}`;
		const freq = here.freqs.find(([p]) => p.test(unit))?.[1];
		if (freq) return {
			repeat: rule(freq),
			end: unitAt + 1
		};
		if (here.weekdays.has(unit)) return {
			repeat: rule("WEEKLY"),
			end: unitAt
		};
		return null;
	}
	function readLine(text, { language, ...by }, where, at) {
		const now = at ?? /* @__PURE__ */ new Date();
		const line = parseEvent(text, {
			...by,
			language: systemLanguage([language])
		}, now);
		return {
			...line,
			...whatLineMakes(line, where, now)
		};
	}
	exports.readLine = readLine;
	return exports;
})({});
