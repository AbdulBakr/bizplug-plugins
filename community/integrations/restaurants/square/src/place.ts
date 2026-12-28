/** One of the shop's locations: whether it can be used, what it is called, where it is. */
import { plain, priceable, publicHttps, validZone } from "../../../kit/src/index.ts";
import type { Place } from "./square.ts";

/** Why orders cannot be taken for a location, in words that end a sentence; "" when they can. */
export function whyNot(p: Place): string {
  if (typeof p.id !== "string" || !/^[A-Za-z0-9._:-]{1,64}$/.test(p.id)) return "Square gives it no id";
  if (p.status !== "ACTIVE") return "closed in Square";
  if (!p.capabilities?.includes("CREDIT_CARD_PROCESSING")) return "Square does not take card payments there";
  if (!priceable(p.currency)) return "its currency cannot be priced exactly";
  if (!validZone(p.timezone)) return "Square does not say its time zone";
  return "";
}

/** The name customers know: the business's. The location's own is a nickname only the shop sees. */
export const nameOf = (p: Place) => plain(p.business_name, 120) || plain(p.name, 120) || "Square";

/** One location among the others of a shop. */
export const nickname = (p: Place) => plain(p.name, 120) || nameOf(p);
/** Both, for the shop itself. */
export const fullName = (p: Place) => [...new Set([nameOf(p), nickname(p)])].join(", ");

const lineOf = (p: Place, key: "address_line_1" | "address_line_2" | "locality" | "administrative_district_level_1" | "postal_code") => plain(p.address?.[key], 120);

/** "1401 11th Ave, Seattle, WA 98122" */
export function addressLine(p: Place): string {
  const town = [lineOf(p, "locality"), lineOf(p, "administrative_district_level_1")].filter(Boolean).join(", ");
  return [lineOf(p, "address_line_1"), lineOf(p, "address_line_2"), [town, lineOf(p, "postal_code")].filter(Boolean).join(" ")].filter(Boolean).join(", ");
}

const country = (v: unknown) => (typeof v === "string" && /^[A-Z]{2}$/.test(v) ? v : "");
/** Where the shop writes its prices and times the way they are written there. */
export const countryOf = (p: Place) => country(p.country);
/** The address as order/1 §4 answers it, when Square has one. */
export function address(p: Place): Record<string, string> | undefined {
  const out = { line1: lineOf(p, "address_line_1"), line2: lineOf(p, "address_line_2"), city: lineOf(p, "locality"), postal_code: lineOf(p, "postal_code"), country: country(p.address?.country) };
  const known = Object.fromEntries(Object.entries(out).filter(([, v]) => v));
  return known.line1 || known.city ? known : undefined;
}

export const phoneOf = (p: Place) => plain(p.phone_number, 40);
export const websiteOf = (p: Place) => publicHttps(p.website_url, 255)?.toString().replace(/\/$/, "") ?? "";
