/**
 * lib/delipack/accounts.ts
 * -----------------------------------------------------------------------------
 * The configured Delipack accounts, read from env. Server only in practice: it
 * holds passwords. ./accountKeys.ts is the env-free half.
 *
 *   DELIPACK_USERNAME / DELIPACK_PASSWORD              → delipack-b2b
 *   DELIPACK_USERNAME_NORTH / DELIPACK_PASSWORD_NORTH  → delipack-north
 *   DELIPACK_API_URL (optional) → defaults to https://hub.delipackexpress.co.in/api/ltl
 *
 * An account with either half missing is simply not configured. The other
 * keeps working: one account's missing password must not take Delipack off
 * every rate card.
 */

import {
  DELIPACK_ACCOUNT_DEFINITIONS,
  type DelipackAccountDefinition,
} from "./accountKeys";

export { DELIPACK_ACCOUNT_DEFINITIONS, delipackAccountLabel } from "./accountKeys";

export interface DelipackAccount {
  key: string;
  adminLabel: string;
  username: string;
  password: string;
}

const DEFAULT_BASE_URL = "https://hub.delipackexpress.co.in/api/ltl";

function env(name: string): string {
  return process.env[name]?.trim() ?? "";
}

function resolveAccount(def: DelipackAccountDefinition): DelipackAccount {
  return {
    key: def.key,
    adminLabel: def.adminLabel,
    username: env(`DELIPACK_USERNAME${def.envSuffix}`),
    password: env(`DELIPACK_PASSWORD${def.envSuffix}`),
  };
}

/** Every account with both a username and a password, in definition order. */
export function delipackAccounts(): DelipackAccount[] {
  return DELIPACK_ACCOUNT_DEFINITIONS.map(resolveAccount).filter(
    (a) => a.username && a.password,
  );
}

export function delipackAccountByKey(key: string | null | undefined): DelipackAccount | null {
  const wanted = key?.trim();
  if (!wanted) return null;
  return delipackAccounts().find((a) => a.key === wanted) ?? null;
}

/**
 * The API base, or null when DELIPACK_API_URL is set to something that is not
 * HTTPS. The password and the bearer token both travel to this host, so a
 * plain-HTTP or malformed override refuses to run rather than leaking them.
 */
export function delipackBaseUrl(): string | null {
  const raw = env("DELIPACK_API_URL") || DEFAULT_BASE_URL;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/** Why Delipack cannot run at all, or null when at least one account can. */
export function delipackConfigurationGap(): string | null {
  if (!delipackBaseUrl()) return "DELIPACK_API_URL must be an https:// URL.";
  if (delipackAccounts().length === 0) {
    return "Delipack is not configured. Set DELIPACK_USERNAME and DELIPACK_PASSWORD (and the _NORTH pair for the second account).";
  }
  return null;
}

export function isDelipackConfigured(): boolean {
  return delipackConfigurationGap() === null;
}
