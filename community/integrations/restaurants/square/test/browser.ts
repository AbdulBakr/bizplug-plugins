/** A person's browser, as far as this adapter's own pages need one: it keeps cookies, follows redirects, presses links and fills in forms. */
import type { Answer } from "../../../kit/src/index.ts";

export type Page = Answer & { path: string; location: string | null };

/** Follows the adapter's own redirects and stops where it is sent elsewhere (`location`). `base` is where the adapter lives. */
export function browser(browse: (path: string, headers?: Record<string, string>) => Promise<Answer>, base: string) {
  const folder = new URL(base).pathname.replace(/\/$/, "");
  const jar = new Map<string, { value: string; path: string }>();
  async function go(address: string): Promise<Page> {
    // A whole address, one of the site as a page's form names it, or simply one inside the adapter.
    let path = [base, folder].reduce((p, at) => (at && p.startsWith(`${at}/`) ? p.slice(at.length) : p), address);
    for (let i = 0; i < 8; i++) {
      const at = folder + path;
      const cookie = [...jar].filter(([, c]) => at === c.path || at.startsWith(c.path.replace(/\/?$/, "/"))).map(([name, c]) => `${name}=${c.value}`).join("; ");
      const r = await browse(path, cookie ? { cookie } : {});
      const set = /^([^=]+)=([^;]*)(.*)$/.exec(r.headers.get("set-cookie") ?? "");
      if (set) /Max-Age=0(;|$)/.test(set[3]) ? jar.delete(set[1]) : jar.set(set[1], { value: set[2], path: /; Path=([^;]*)/.exec(set[3])?.[1] ?? "/" });
      const to = r.headers.get("location");
      if (r.status !== 302 || !to?.startsWith(`${base}/`)) return { ...r, path, location: to };
      path = to.slice(base.length);
    }
    throw new Error("too many redirects");
  }
  /** Presses the link that has these words on it. */
  const press = (page: { text: string }, label: string) => {
    const [link] = [...page.text.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/g)].find(([, inside]) => words(inside).includes(label)) ?? [];
    if (!link) throw new Error(`No link "${label}" on this page: ${words(page.text)}`);
    return go(attribute(link, "href")!);
  };
  return { go, press, jar };
}

const decode = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replaceAll("&amp;", "&");
const attribute = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}(?:="([^"]*)")?(?=[\\s>/])`).exec(tag);
  return m ? decode(m[1] ?? "") : null;
};

/**
 * Where a browser goes when the page's form is submitted, after some of it was changed: `{ lead: "20" }` types another
 * value, `{ cat: [] }` unticks all the boxes of that name.
 */
export function submit(html: string, change: Record<string, string | string[]> = {}): string {
  const form = /<form\b[^>]*>([\s\S]*?)<\/form>/.exec(html);
  if (!form) throw new Error("There is no form on this page.");
  const sent: [string, string][] = [];
  for (const [tag] of form[1].matchAll(/<(?:input|select|textarea)\b[^>]*>/g)) {
    const name = attribute(tag, "name");
    if (!name || name in change || attribute(tag, "disabled") !== null) continue;
    const type = attribute(tag, "type") ?? "text";
    if ((type === "checkbox" || type === "radio") && attribute(tag, "checked") === null) continue;
    sent.push([name, attribute(tag, "value") ?? ""]);
  }
  for (const [name, value] of Object.entries(change)) for (const v of [value].flat()) sent.push([name, v]);
  return `${attribute(form[0], "action")}?${new URLSearchParams(sent)}`;
}

/** Something with nothing in it: only what the order's page fills in later may be empty, and that has an id. */
const EMPTY = /<(p|ul|ol|li|h1|h2|b|a|small|span|time)(?: class="[^"]*")?>\s*<\/\1>/;
const STRAY = /\b(?:undefined|null|NaN|Infinity|Invalid Date)\b|\[object|∞/;
/** Every page any test opens is looked at for what no page may show. */
export function sound(page: Answer): Answer {
  const [odd] = page.headers.get("content-type")?.startsWith("text/html") ? (EMPTY.exec(page.text) ?? STRAY.exec(words(page.text)) ?? []) : [];
  if (odd) throw new Error(`"${odd}" on a page: ${page.text}`);
  return page;
}

/** Lets work that nobody waits for finish. */
export const settled = async () => {
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
};

/** As much of a document as the order page's own script touches. */
function documentOf(html: string, changed: string[] = []) {
  const [, tag, inside] = /<main\b([^>]*)>([\s\S]*)<\/main>/.exec(html)!;
  const parts = [...inside.matchAll(/<(\w+)\b[^>]*\sid="(\w+)"[^>]*>([\s\S]*?)<\/\1>/g)].map(([, , id, now]) => ({
    id,
    get innerHTML() {
      return now;
    },
    set innerHTML(next: string) {
      now = next;
      changed.push(id);
    },
  }));
  const main = { className: attribute(`${tag}>`, "class"), dataset: { again: attribute(`${tag}>`, "data-again") ?? undefined }, querySelectorAll: () => parts, querySelector: (s: string) => parts.find((p) => `#${p.id}` === s) ?? null };
  const theme = { content: attribute(/<meta name="theme-color"[^>]*>/.exec(html)![0], "content") };
  return { title: words(/<title>.*?<\/title>/.exec(html)![0]), hidden: false, main, theme, parts, querySelector: (s: string) => (s === "main" ? main : theme) };
}

/** A tab in which that page is open and its script runs. `get` is the page as it is now; `tick` lets time pass in the tab. */
export function tab(html: string, get: () => Promise<{ status: number; text: string }>) {
  const changed: string[] = [];
  const document = { ...documentOf(html, changed), addEventListener: (_: string, f: () => void) => void (turned = f) };
  let turned = () => {};
  let [now, reloads, looks, ids] = [0, 0, 0, 0];
  const timers = new Map<number, { at: number; f: () => void }>();
  const world = {
    document,
    location: { href: "", reload: () => void reloads++ },
    fetch: async () => {
      looks++;
      const { status, text } = await get();
      return { status, ok: status >= 200 && status < 300, text: async () => text };
    },
    DOMParser: class {
      parseFromString = (text: string) => documentOf(text);
    },
    setTimeout: (f: () => void, ms: number) => (timers.set(++ids, { at: now + ms, f }), ids),
    clearTimeout: (id: number) => void timers.delete(id),
  };
  new Function(...Object.keys(world), /<script nonce="[^"]*">([\s\S]*?)<\/script>/.exec(html)![1])(...Object.values(world));
  return {
    /** The parts the script wrote to since this was last asked. */
    changed: () => changed.splice(0),
    looks: () => looks,
    reloads: () => reloads,
    seen: () => ({ title: document.title, kind: document.main.className, color: document.theme.content, words: words(document.parts.map((p) => p.innerHTML).join(" ")) }),
    async tick(ms: number) {
      now += ms;
      for (const [id, t] of [...timers]) if (t.at <= now) timers.delete(id), t.f();
      await settled();
    },
    /** The person puts the phone away, or takes it out again. */
    async hide(hidden: boolean) {
      document.hidden = hidden;
      turned();
      await settled();
    },
  };
}

/** A page's words, without its tags, styles and scripts. */
export const words = (html: string) => decode(html.replace(/<(style|script)\b.*?<\/\1>/gs, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
