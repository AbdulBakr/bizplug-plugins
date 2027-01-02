/** A location as Square keeps it: whether it can take orders, and what a customer and the shop read of it (src/place.ts). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { address, addressLine, countryOf, fullName, nameOf, nickname, phoneOf, websiteOf, whyNot } from "../src/place.ts";
import type { Place } from "../src/square.ts";

const HILL: Place = {
  id: "LHILL",
  name: "Capitol Hill",
  business_name: "Juniper Coffee",
  status: "ACTIVE",
  capabilities: ["CREDIT_CARD_PROCESSING"],
  address: { address_line_1: "1401 11th Ave", address_line_2: "Suite 2", locality: "Seattle", administrative_district_level_1: "WA", postal_code: "98122", country: "US" },
  country: "US",
  currency: "USD",
  timezone: "America/Los_Angeles",
  phone_number: "+1 206 555 0142",
  website_url: "https://juniper.example/",
};
const table = (name: string, of: (p: Place) => unknown, cases: Record<string, [Partial<Place>, unknown]>) =>
  test(name, () => {
    for (const [what, [change, expected]] of Object.entries(cases)) assert.deepEqual(of({ ...HILL, ...change }), expected, what);
  });

table("which locations can take orders", whyNot, {
  "as it is": [{}, ""],
  "without an id": [{ id: undefined }, "Square gives it no id"],
  "with an id nobody can ask for": [{ id: "L/1" }, "Square gives it no id"],
  "closed": [{ status: "INACTIVE" }, "closed in Square"],
  "without a word on whether it is open": [{ status: undefined }, "closed in Square"],
  "without card payments": [{ capabilities: ["AUTOMATIC_TRANSFERS"] }, "Square does not take card payments there"],
  "without a word on card payments": [{ capabilities: undefined }, "Square does not take card payments there"],
  "in a currency nobody knows": [{ currency: "XYZ" }, "its currency cannot be priced exactly"],
  "without a currency": [{ currency: undefined }, "its currency cannot be priced exactly"],
  "in a time zone nobody knows": [{ timezone: "Seattle" }, "Square does not say its time zone"],
  "without a time zone": [{ timezone: undefined }, "Square does not say its time zone"],
});

table("its names: for customers, for the shop, and among its other locations", (p) => [nameOf(p), fullName(p), nickname(p)], {
  "both": [{}, ["Juniper Coffee", "Juniper Coffee, Capitol Hill", "Capitol Hill"]],
  "the same twice": [{ name: "Juniper Coffee" }, ["Juniper Coffee", "Juniper Coffee", "Juniper Coffee"]],
  "no name of its own": [{ name: " " }, ["Juniper Coffee", "Juniper Coffee", "Juniper Coffee"]],
  "no name of the business": [{ business_name: undefined }, ["Capitol Hill", "Capitol Hill", "Capitol Hill"]],
  "none": [{ name: undefined, business_name: undefined }, ["Square", "Square", "Square"]],
});

const at = { address_line_1: "1401 11th Ave", locality: "Seattle", postal_code: "98122", country: "US" };
table("its address, in one line and in parts", (p) => [addressLine(p), address(p)], {
  "all of it": [{}, ["1401 11th Ave, Suite 2, Seattle, WA 98122", { line1: "1401 11th Ave", line2: "Suite 2", city: "Seattle", postal_code: "98122", country: "US" }]],
  "without a state": [{ address: at }, ["1401 11th Ave, Seattle 98122", { line1: "1401 11th Ave", city: "Seattle", postal_code: "98122", country: "US" }]],
  "a town only": [{ address: { locality: "Seattle" } }, ["Seattle", { city: "Seattle" }]],
  "a street only": [{ address: { address_line_1: "1401 11th Ave" } }, ["1401 11th Ave", { line1: "1401 11th Ave" }]],
  "a code and a country are no address": [{ address: { postal_code: "98122", country: "US" } }, ["98122", undefined]],
  "a country that is none": [{ address: { ...at, country: "usa" } }, ["1401 11th Ave, Seattle 98122", { line1: "1401 11th Ave", city: "Seattle", postal_code: "98122" }]],
  "none": [{ address: undefined }, ["", undefined]],
});

table("its country, for the way it writes prices and times", countryOf, {
  "as Square writes it": [{}, "US"],
  "none": [{ country: undefined }, ""],
  "an empty one": [{ country: "" }, ""],
  "one that is none": [{ country: "usa" }, ""],
});

table("its phone and its site", (p) => [phoneOf(p), websiteOf(p)], {
  "both": [{}, ["+1 206 555 0142", "https://juniper.example"]],
  "neither": [{ phone_number: undefined, website_url: undefined }, ["", ""]],
  "a site nobody should be sent to": [{ website_url: "http://juniper.example" }, ["+1 206 555 0142", ""]],
  "a page of a site": [{ website_url: "https://juniper.example/hill/" }, ["+1 206 555 0142", "https://juniper.example/hill"]],
});
