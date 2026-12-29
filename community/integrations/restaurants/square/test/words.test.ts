/** The order page's languages: which one a browser gets, and that each says everything English says. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { speak, type Words } from "../src/words.ts";

test("the page speaks the first language of a browser that it knows, and English to all others", () => {
  const given = { "en-US,en;q=0.9": "en", "fr-CA,fr;q=0.9,en;q=0.8": "fr", "de-AT, de;q=0.9, es;q=0.8": "es", JA: "ja", "de,nl": "en", "*": "en", "constructor": "en", "": "en", "es-419": "es", " fr ;q=0.5": "fr", "jam-JM": "en", "frr, ja;q=0.9": "ja" };
  for (const [accepts, language] of Object.entries(given)) assert.equal(speak(accepts).language, language, accepts);
  assert.equal(speak(null).language, "en");
});

/** Every text of a language by its place, with the names and times put in. */
function texts(words: Words): Map<string, string> {
  const out = new Map<string, string>();
  const collect = (at: string, v: unknown) => {
    if (typeof v === "function") collect(at, v("Juniper", "10:15"));
    else if (typeof v === "string") out.set(at, v);
    else for (const [key, one] of Object.entries(v as object)) collect(`${at}.${key}`, one);
  };
  collect("", words);
  return out;
}

test("no language leaves out anything, says it in English, or loses a name or a time", () => {
  const english = texts(speak("en").words);
  assert.ok(english.size > 30);
  for (const [at, text] of english) assert.match(text, /\p{L}{2}/u, at);
  for (const language of ["fr", "es", "ja"]) {
    const own = texts(speak(language).words);
    assert.deepEqual([...own.keys()], [...english.keys()], language);
    for (const [at, text] of own) {
      const said = english.get(at)!;
      assert.match(text, /\p{L}{2}/u, `${language}${at}`);
      assert.notEqual(text, said, `${language}${at}`);
      for (const given of ["Juniper", "10:15", "Square"]) assert.equal(text.includes(given), said.includes(given), `${language}${at}: ${text}`);
    }
  }
});

// In the shop's list an order goes by the customer's name; its code stands in the note (README: How orders arrive).
test("whoever comes to the counter is asked for their name and their code, in every language", () => {
  const both = { en: /your name and your code/, fr: /votre nom et votre code/, es: /tu nombre y tu código/, ja: /お名前と注文番号/ };
  for (const [language, asks] of Object.entries(both)) {
    const { words } = speak(language);
    for (const [, how] of [words.states.ready("Juniper"), words.left]) assert.match(how, asks, language);
  }
});
