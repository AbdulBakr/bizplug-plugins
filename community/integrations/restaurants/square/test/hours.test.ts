/** Hours one at a time: as Square writes them, as order/1 lists them, and as people read and type them. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { hhmm, parseHours, type Hours } from "../../../kit/src/index.ts";
import { WEEK, hoursOf, inWords, lines, listed, typedHours, union, written } from "../src/hours.ts";

/** "FRI 18:00:00-02:00:00" as Square keeps it. */
const period = (text: string) => {
  const [day_of_week, times] = text.split(" ");
  const [start_local_time, end_local_time] = times.split("-");
  return { day_of_week, start_local_time, end_local_time };
};
const read = (...texts: string[]) => hoursOf(texts.map(period));
/** "fri 18:00-24:00, sat 00:00-02:00" as order/1 lists it; "" for no hours. */
const said = (...texts: string[]) => {
  const hours = read(...texts);
  return hours ? listed(hours).map((h) => `${h.day} ${h.open}-${h.close}`).join(", ") : "";
};

for (const [what, given, expected] of [
  ["one day", ["WED 07:00:00-18:00:00"], "wed 07:00-18:00"],
  ["without seconds, and an early hour in one figure", ["THU 7:00-18:00"], "thu 07:00-18:00"],
  ["a day in two parts, in any order", ["MON 17:00-21:00", "MON 11:00-14:00"], "mon 11:00-14:00, mon 17:00-21:00"],
  ["the week in any order", ["SUN 09:00-12:00", "TUE 09:00-12:00"], "tue 09:00-12:00, sun 09:00-12:00"],
  ["until midnight", ["FRI 18:00-24:00"], "fri 18:00-24:00"],
  ["until midnight, written as the day's first minute", ["FRI 18:00-00:00"], "fri 18:00-24:00"],
  ["past midnight", ["FRI 18:00-02:00"], "fri 18:00-24:00, sat 00:00-02:00"],
  ["past the week's last midnight", ["SUN 18:00-02:00"], "mon 00:00-02:00, sun 18:00-24:00"],
  ["from midnight on, written as the day's last minute", ["FRI 24:00-02:00"], "sat 00:00-02:00"],
  ["all day", ["MON 00:00-00:00"], "mon 00:00-24:00"],
  ["from nine to nine", ["MON 09:00-09:00"], "mon 09:00-24:00, tue 00:00-09:00"],
  ["parts that touch", ["MON 09:00-12:00", "MON 12:00-15:00"], "mon 09:00-15:00"],
  ["parts that overlap", ["MON 09:00-13:00", "MON 12:00-15:00"], "mon 09:00-15:00"],
  ["parts that overlap, the later one first", ["MON 12:00-15:00", "MON 09:00-13:00"], "mon 09:00-15:00"],
  ["a part inside another", ["MON 09:00-15:00", "MON 10:00-11:00"], "mon 09:00-15:00"],
  ["a part a minute later", ["MON 09:00-12:00", "MON 12:01-15:00"], "mon 09:00-12:00, mon 12:01-15:00"],
  ["what cannot be read beside what can", ["MON 25:00-26:00", "MON 9-17", "MON 24:01-25:00", "XYZ 09:00-17:00", "MON 09:60-17:00", "MON 09:00-", "MON -17:00", "MON 10:00-11:00"], "mon 10:00-11:00"],
  ["nothing that can be read", ["MON noon-night"], ""],
  ["nothing", [], ""],
] as const)
  test(`hours: ${what}`, () => assert.equal(said(...given), expected));

test("no hours at all is not the same as closed all week", () => {
  for (const none of [undefined, [], [null], "always", {}, [period("XYZ 09:00-17:00")]]) assert.equal(hoursOf(none as never), null, JSON.stringify(none));
});

test("open whenever one of two menus is", () => {
  const both = union([read("MON 07:00-11:00", "TUE 07:00-11:00")!, read("MON 10:00-15:00", "WED 18:00-22:00")!]);
  assert.deepEqual(both, { mon: [[420, 900]], tue: [[420, 660]], wed: [[1080, 1320]] });
});

test("days that are the same are read out together, and only when they follow each other", () => {
  const same = ["MON", "TUE", "WED", "FRI", "SAT", "SUN"].map((d) => `${d} 09:00-17:00`);
  assert.equal(inWords(read(...same, "THU 09:00-12:00", "THU 13:00-17:00")!), "Mon-Wed 09:00-17:00, Thu 09:00-12:00 and 13:00-17:00, Fri-Sun 09:00-17:00");
  assert.equal(inWords(read("MON 09:00-17:00", "WED 09:00-17:00", "THU 09:00-17:00")!), "Mon 09:00-17:00, Wed-Thu 09:00-17:00");
  assert.deepEqual(lines(read("TUE 18:00-24:00")!, (m) => `${m / 60} h`), [["Tue", ["18 h-24 h"]]]);
});

/** The time of day as it is written in a country. */
const clockOf = (country: string) => {
  const format = new Intl.DateTimeFormat(`en-${country}`, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  return (m: number) => format.format(m * 60_000).replace(/\s/g, " ");
};

test("a night is read out as one, on the day it begins, wherever that can only mean one thing", () => {
  const bar = read("FRI 17:00-02:00", "SAT 17:00-02:00")!;
  assert.equal(inWords(bar), "Fri-Sat 17:00-02:00");
  assert.equal(inWords(bar, clockOf("US")), "Fri-Sat 5:00 PM-2:00 AM");
  assert.equal(inWords(read("SUN 22:00-04:00")!), "Sun 22:00-04:00");
  assert.equal(inWords(read("SAT 11:00-14:00", "SAT 18:00-01:00")!), "Sat 11:00-14:00 and 18:00-01:00");
  // Without AM and PM, "11:00-02:00" may be a lunch.
  const pub = read("FRI 11:00-02:00")!;
  assert.equal(inWords(pub), "Fri 11:00-24:00, Sat 00:00-02:00");
  assert.equal(inWords(pub, clockOf("US")), "Fri 11:00 AM-2:00 AM");
  // Not every early hour is the end of a night.
  assert.equal(inWords(read("SAT 00:00-02:00")!), "Sat 00:00-02:00");
  assert.equal(inWords(read("FRI 17:00-23:00", "SAT 00:00-02:00")!), "Fri 17:00-23:00, Sat 00:00-02:00");
  assert.equal(inWords(read("FRI 17:00-24:00", "SAT 00:30-02:00")!), "Fri 17:00-24:00, Sat 00:30-02:00");
  assert.equal(inWords(read("FRI 17:00-24:00", "SAT 00:00-09:00")!), "Fri 17:00-24:00, Sat 00:00-09:00");
  assert.equal(inWords(read("FRI 00:00-24:00", "SAT 00:00-02:00")!), "Fri 00:00-24:00, Sat 00:00-02:00");
  // Nor may a day and a night look like an hour or two.
  assert.equal(inWords(read("FRI 02:00-24:00", "SAT 00:00-05:00")!, clockOf("US")), "Fri 2:00 AM-12:00 AM, Sat 12:00 AM-5:00 AM");
  assert.equal(inWords(read("FRI 05:00-05:00")!, clockOf("US")), "Fri 5:00 AM-12:00 AM, Sat 12:00 AM-5:00 AM");
  // What is kept is written as the kit reads it, and nothing of the hours themselves was changed.
  assert.equal(written(bar), "Fri 17:00-24:00; Sat 00:00-02:00 17:00-24:00; Sun 00:00-02:00");
});

/** What is kept of hours somebody typed, or null when they cannot be read. */
const kept = (text: string) => {
  const hours = typedHours(text);
  return hours && written(hours);
};
for (const [text, expected] of [
  ["mon-fri 10:00-17:00; sat 10:00-14:00", "Mon-Fri 10:00-17:00; Sat 10:00-14:00"],
  // As the page itself shows them, and as a shop finds them on its door, its site or a map.
  ["Mon-Fri 7:00 AM-6:00 PM, Sat-Sun 8:00 AM-12:00 PM and 1:00 PM-5:00 PM", "Mon-Fri 07:00-18:00; Sat-Sun 08:00-12:00 13:00-17:00"],
  ["Monday \u2013 Friday: 7am to 6pm", "Mon-Fri 07:00-18:00"],
  ["Monday 7\u202fAM\u20136\u202fPM Tuesday 7\u202fAM\u20136\u202fPM Wednesday Closed Sunday Closed", "Mon-Tue 07:00-18:00"],
  ["Sun-Thu 11 AM-9 PM, Fri-Sat 11 AM-10 PM", "Mon-Thu 11:00-21:00; Fri-Sat 11:00-22:00; Sun 11:00-21:00"],
  ["Mon, Wed & Fri 10:00 a.m. - 2:00 p.m.", "Mon 10:00-14:00; Wed 10:00-14:00; Fri 10:00-14:00"],
  ["Tues, Thurs. 9.30-12.00", "Tue 09:30-12:00; Thu 09:30-12:00"],
  ["wed - 9:00 to 12:00", "Wed 09:00-12:00"],
  ["  mon 09:00-12:00  ", "Mon 09:00-12:00"],
  ["Mon-Sat 10-14. Sunday closed.", "Mon-Sat 10:00-14:00"],
  ["Mon/Wed | 9:00-12:00 + 13:00-17:00 (Sun: closed)", "Mon 09:00-12:00 13:00-17:00; Wed 09:00-12:00 13:00-17:00"],
  ["mon-mon 9:00-12:00", "Mon 09:00-12:00"],
  ["sat 5 PM-12 AM", "Sat 17:00-24:00"],
  ["sat 17:00-24:00", "Sat 17:00-24:00"],
  ["sat 17:00-00:00", "Sat 17:00-24:00"],
  ["sun 12 AM-2 AM, 12 PM-1:30 PM", "Sun 00:00-02:00 12:00-13:30"],
  ["mon 9:00-12:00 11:00-15:00", "Mon 09:00-15:00"],
  // Into the night, and the week's last night into its first day.
  ["Fri-Sat 5pm-2am", "Fri 17:00-24:00; Sat 00:00-02:00 17:00-24:00; Sun 00:00-02:00"],
  ["sun 22:00-06:00", "Mon 00:00-06:00; Sun 22:00-24:00"],
  ["mon 11am-2am", "Mon 11:00-24:00; Tue 00:00-02:00"],
  ["mon 13:00-1:00", "Mon 13:00-24:00; Tue 00:00-01:00"],
  ["mon 10:00-0:30", "Mon 10:00-24:00; Tue 00:00-00:30"],
  ["mon 12 AM-12 AM", "Mon 00:00-24:00"],
  // Without AM and PM it is a 24-hour clock, with minutes or without.
  ["mon-fri 9-17", "Mon-Fri 09:00-17:00"],
  ["Mon-Thu 9-12:30 and 14:00-19, Sat 9 to 12", "Mon-Thu 09:00-12:30 14:00-19:00; Sat 09:00-12:00"],
  ["fri 5-9", "Fri 05:00-09:00"],
  ["sat 18-2", "Sat 18:00-24:00; Sun 00:00-02:00"],
  // Which half of the day? Nobody guesses.
  ["fri 8-11 PM", null],
  ["fri 8:00-11:00 PM", null],
  ["fri 9 AM-17:00", null],
  ["fri 9 AM-5", null],
  ["mon-fri 9-5", null],
  ["mon 9:00-5:00", null],
  ["mon 12:00-2:00", null],
  ["mon 10:00-1:00", null],
  // A day's times stand in the order of the day.
  ["mon 9:00-12:00 1:00-5:00", null],
  ["mon 9-12, 1-5", null],
  ["mon 17:00-24:00 0:00-2:00", null],
  // Not hours.
  ["", null],
  ["whenever", null],
  ["7am-6pm", null],
  ["closed", null],
  ["sun closed", null],
  // Whose times are these?
  ["closed sunday, mon-sat 9:00-17:00", null],
  ["9:00-17:00 mon-fri 10:00-12:00", null],
  ["mon closed 12:00-13:00", null],
  ["mon-fri", null],
  ["mon 10:00", null],
  ["mon 10", null],
  ["mon 900-1700", null],
  ["mon 10.5-12", null],
  ["mon 10:00-12:00-14:00", null],
  ["mon 10:00-12:00, tue", null],
  ["mon 10:00-12:00 by appointment", null],
  ["please: mon 10:00-12:00", null],
  ["mon-fry 10:00-12:00", null],
  ["sunset 18:00-20:00", null],
  // No night ends so late: more likely one of the two is wrong.
  ["mon 22:00-6:01", null],
  ["mon 9 PM-5 PM", null],
  ["mon 9:00-9:00", null],
  ["mon 5 AM-5 AM", null],
  ["mon 9:00-12:00 9:00-17:00", null],
  ["mon 24:00-2:00", null],
  ["mon 24:00-0:00", null],
  ["mon 13 PM-12 AM", null],
  ["mon 13 PM-2 PM", null],
  ["mon 0 AM-2 AM", null],
  ["mon 9:00-10:60", null],
  ["mon 9:60-11:00", null],
  ["mon 24:00-24:00", null],
  ["mon 23:00-24:30", null],
] as const)
  test(`typed hours: ${text ? `"${text}"` : "none"}${expected ? "" : " cannot be read"}`, () => assert.equal(kept(text), expected));

test("whatever the page shows can be typed, wherever the shop is, and what is kept of it is the same hours", () => {
  // Every quarter of an hour of a week, in as many ways as fit.
  for (const country of ["US", "CA", "GB", "IE", "AU", "FR", "ES", "JP"]) {
    const same = (hours: Hours) => {
      const shown = inWords(hours, clockOf(country));
      assert.deepEqual(typedHours(shown), hours, shown);
      assert.deepEqual(parseHours(written(hours)), hours, shown);
    };
    for (let from = 0; from < 1440; from += 15) {
      const some = WEEK.filter((_, i) => (from / 15 + i) % 3);
      const until = from + 15 + ((from * 7) % (1440 - from));
      same(Object.fromEntries(some.map((day) => [day, [[from, until]]])));
      // And until every quarter of the night after.
      const till = (from * 7) % 720;
      if (till < from) same(hoursOf(some.map((day) => period(`${day} ${hhmm(from)}-${hhmm(till)}`)))!);
    }
  }
});
