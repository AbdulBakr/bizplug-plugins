/** Hours: Square's periods, and what a shop types, as the kit's; and the kit's in the contract's and people's words. */
import { hhmm, type Day, type Hours } from "../../../kit/src/index.ts";
import type { Period } from "./square.ts";

/** The week as a shop reads it. */
export const WEEK: Day[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/** "07:30:00" as minutes since midnight; NaN when it is no time of day. */
const minutes = (t: unknown) => {
  const m = typeof t === "string" ? /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/.exec(t) : null;
  const v = m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  return v <= 1440 ? v : NaN;
};

/** A day of the week, and from which minute of it to which. */
type Span = [day: number, from: number, to: number];
/** From one time to another, and into the next day when that is not later. */
const across = (day: number, from: number, to: number): Span[] => (to > from ? [[day, from, to]] : ([[day, from, 1440], [(day + 1) % 7, 0, to]] as Span[]).filter(([, a, b]) => a < b));

/**
 * Periods as Square writes them, a location's hours or a menu's. Its Dashboard makes two of a bar's night, to 24:00 and
 * from 00:00 the next day. One that ends at or before its start is read the same way: no shop is open for less than
 * nothing. Null: no hours.
 */
export function hoursOf(periods: Period[] | undefined): Hours | null {
  const spans: Span[] = [];
  for (const p of Array.isArray(periods) ? periods : []) {
    const day = WEEK.indexOf(String(p?.day_of_week).toLowerCase() as Day);
    const from = minutes(p?.start_local_time);
    const to = minutes(p?.end_local_time);
    if (day >= 0 && !Number.isNaN(from) && !Number.isNaN(to)) spans.push(...across(day, from, to));
  }
  return spans.length ? joined(spans) : null;
}

/** Spans of a week put in order, with the ones that touch made one. */
export function joined(spans: Span[]): Hours {
  const out: Hours = {};
  for (const [d, from, to] of [...spans].sort((a, b) => a[1] - b[1])) {
    const day = (out[WEEK[d]] ??= []);
    const last = day.at(-1);
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else day.push([from, to]);
  }
  return out;
}

/** Open whenever one of these is. */
export const union = (all: Hours[]): Hours => joined(all.flatMap((h) => WEEK.flatMap((day, i) => (h[day] ?? []).map(([from, to]): Span => [i, from, to]))));

const close = (m: number) => (m === 1440 ? "24:00" : hhmm(m));

/** As order/1 answers a location's hours (§4). */
export const listed = (hours: Hours) => WEEK.flatMap((day) => (hours[day] ?? []).map(([o, c]) => ({ day, open: hhmm(o), close: close(c) })));

const NAMES: Record<Day, string> = { mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat", sun: "Sun" };

/** The latest a night goes on, the next morning. */
const MORNING = 6 * 60;
/**
 * Whether two times can only mean an evening and the morning after it: "5 PM-2 AM" and "17:00-2:00" do, "9:00-5:00" may
 * as well be an office's day. `half`: AM and PM are written with them.
 */
const isNight = (from: number, to: number, half: boolean) => to < from && to <= MORNING && (half || from >= 13 * 60 || to < 60);

/** The same week with each night as people write it: whole, on the day it begins. */
function nights(hours: Hours, half: boolean): Hours {
  const out = structuredClone(hours);
  WEEK.forEach((day, i) => {
    const next = WEEK[(i + 1) % 7];
    const [evening, morning] = [hours[day]?.at(-1), hours[next]?.[0]];
    if (evening?.[1] !== 1440 || morning?.[0] !== 0 || !isNight(evening[0], morning[1], half)) return;
    out[day]!.at(-1)![1] = morning[1];
    out[next]!.shift();
  });
  return out;
}

/** The week in lines of days that are the same: `[["Mon-Fri", ["07:00-18:00"]], ["Sat-Sun", ["08:00-17:00"]]]`. */
function grouped(hours: Hours, time: (minutes: number) => string): [string, string[]][] {
  const out: { from: number; to: number; spans: string[] }[] = [];
  WEEK.forEach((day, i) => {
    const spans = (hours[day] ?? []).map(([o, c]) => `${time(o)}-${time(c)}`);
    const last = out.at(-1);
    if (last && last.spans.join() === spans.join()) last.to = i;
    else out.push({ from: i, to: i, spans });
  });
  return out.filter((l) => l.spans.length).map((l) => [l.from === l.to ? NAMES[WEEK[l.from]] : `${NAMES[WEEK[l.from]]}-${NAMES[WEEK[l.to]]}`, l.spans]);
}

/** Whether this way to write the time says AM or PM. */
export const saysHalf = (time: (minutes: number) => string) => /[a-z]/i.test(time(0));

/** These lines for people. */
export const lines = (hours: Hours, time: (minutes: number) => string = close) => grouped(nights(hours, saysHalf(time)), time);

/** In one line: "Mon-Fri 07:00-11:00, Sat-Sun 08:00-12:00". */
export const inWords = (hours: Hours, time?: (minutes: number) => string) => lines(hours, time).map(([days, spans]) => `${days} ${spans.join(" and ")}`).join(", ");

/** In one line, the way the kit reads it: "Mon-Fri 07:00-11:00 12:00-15:00; Sat 08:00-12:00". */
export const written = (hours: Hours) => grouped(hours, close).map(([days, spans]) => `${days} ${spans.join(" ")}`).join("; ");

const DAY = String.raw`(mon|tue|wed|thu|fri|sat|sun)(?:s|r|rs|nes|ur)?(?:day)?s?\b\.?`;
const TIME = String.raw`(\d{1,2})(?:[:.](\d\d))?(?:\s*([ap])\.?m\b\.?)?`;
const TO = String.raw`\s*(?:[-\u2010-\u2015]|to\b)\s*`;
/** Days, times, "closed", or what stands between them. */
const PIECE = new RegExp(String.raw`${DAY}(?:${TO}${DAY})?|${TIME}${TO}${TIME}|(closed)\b|(?:[^\p{L}\p{N}]|and\b)+`, "giuy");

/** A time of day as typed, in minutes; NaN when there is none. */
function typedTime(hour: string, minute = "00", half?: string): number {
  const h = Number(hour);
  if (half && (h < 1 || h > 12)) return NaN;
  return minutes(`${half ? (h % 12) + (half.toLowerCase() === "p" ? 12 : 0) : h}:${minute}`);
}

/**
 * Hours as people type them: "Mon-Fri 7:00 AM-6:00 PM, Sat 9am to 12pm and 5pm to 2am, Sunday closed". Without AM and PM
 * they are read on a 24-hour clock. Null when they cannot be read, and when nobody can say which half of the day is
 * meant: where "8-11 PM" begins, or "9-5" ends.
 */
export function typedHours(text: string): Hours | null {
  const spans: Span[] = [];
  let days: number[] = [];
  /** When the last times these days were given begin; -1 before they were given any. */
  let since = -1;
  const waiting = () => days.length > 0 && since < 0;
  let read = 0;
  for (const [piece, first, last = first, h1, m1, half1, h2, m2, half2, closed] of text.matchAll(PIECE)) {
    read += piece.length;
    if (first) {
      const [from, to] = [first, last].map((d) => WEEK.indexOf(d.toLowerCase() as Day));
      // "Sun-Thu" goes over the end of the week.
      const range = Array.from({ length: ((to - from + 7) % 7) + 1 }, (_, i) => (from + i) % 7);
      days = waiting() ? [...days, ...range] : range;
      since = -1;
    } else if (h1) {
      if (Boolean(half1) !== Boolean(half2)) return null;
      const [from, to] = [typedTime(h1, m1, half1), typedTime(h2, m2, half2)];
      if (!(to > from || to === 0 || isNight(from, to, Boolean(half1)))) return null;
      // The times of a day follow each other: "9:00-12:00 1:00-5:00" is an afternoon, and nobody says so.
      if (!days.length || !(from > since && from < 1440)) return null;
      for (const d of days) spans.push(...across(d, from, to));
      since = from;
    } else if (closed) {
      if (!waiting()) return null;
      days = [];
    }
  }
  return !waiting() && read === text.length && spans.length ? joined(spans) : null;
}
