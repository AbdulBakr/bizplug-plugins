/** What the Square adapter reads from its environment beyond what every adapter reads (../../../kit/src/config.ts; README: Deploy). */
import { loadKitConfig, serviceUrl, type Env, type KitConfig } from "../../../kit/src/index.ts";

/** This adapter's application in Square's Developer Console, and where Square answers it. */
export type SquareApp = { id: string; secret: string; api: string; sandbox: boolean };
export type Config = KitConfig & { square: SquareApp };

export function loadConfig(env: Env): Config {
  const kit = loadKitConfig(env, { id: "square", tokenPrefix: "squ" });
  const id = env.SQUARE_APPLICATION_ID?.trim() ?? "";
  const secret = env.SQUARE_APPLICATION_SECRET?.trim() ?? "";
  if (!kit.local && (!id || !secret)) throw new Error("Set SQUARE_APPLICATION_ID and SQUARE_APPLICATION_SECRET: the application's ID and secret, from its OAuth page in Square's Developer Console (README: Deploy)");
  // Square gives every application two pairs, and the sandbox pair says what it is.
  const sandbox = id.startsWith("sandbox-");
  // The secret, every shop's tokens and its orders go there: https only, never another machine's http.
  const api = serviceUrl(env.SQUARE_API_BASE?.trim() || `https://connect.${sandbox ? "squareupsandbox" : "squareup"}.com`, "SQUARE_API_BASE", kit.local);
  return { ...kit, square: { id, secret, api, sandbox } };
}
