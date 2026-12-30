/**
 * Every server action is a public endpoint: the proxy guards page URLs, not
 * these. This reads each "use server" file and fails when an exported action
 * neither checks who is calling nor delegates to something that does.
 *
 * It is a tripwire, not a proof. If it fails on a new action, add the check; if
 * the action really is safe without one, list it below with the reason.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const GUARD =
  /\b(requireArenaAdmin|requireArenaMember|getArenaAuth|assertArenaStaff|staffUserId|auth|requireOrg|resolveOrg|resolveOrgContext|resolveScope|resolveInboxAudience|getCurrentOrg|getCurrentOrgContext|getDbOrgId|getTenantOrg|currentUser|adminContext|ledgerActor)\(/;

/** Org ids must come from the session. An action that takes one needs a reason here. */
const TAKES_ORG_ID: Record<string, string> = {};

const SAFE_WITHOUT: Record<string, string> = {
  ensureOrgTypeMetadata: "takes nothing and only repairs the session's own org",
  lockLedgerAction: "only deletes the caller's own ledger unlock cookie",
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith(".ts") ? [path] : [];
  });
}

const actions = files("actions")
  .filter((path) => /^\s*(\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*["']use server["']/.test(readFileSync(path, "utf8")))
  .flatMap((path) => {
    const source = readFileSync(path, "utf8");
    const starts = [...source.matchAll(/^export async function (\w+)/gm)];
    return starts.map((match) => {
      // Up to the next closing brace alone on its line, which ends the function.
      const rest = source.slice(match.index);
      const end = rest.search(/\n\};?[ \t]*(\n|$)/);
      return { path, name: match[1], body: rest.slice(0, end === -1 ? undefined : end) };
    });
  });

test("the scan finds the actions", () => {
  assert.ok(actions.length > 100, `only ${actions.length} found`);
});

test("every server action checks its caller", () => {
  const open = actions
    .filter((a) => !GUARD.test(a.body) && !(a.name in SAFE_WITHOUT))
    .map((a) => `${a.path}: ${a.name}`);
  assert.deepEqual(open, []);
});

test("no org-scoped action lets the caller name the org", () => {
  const trusting = actions
    .filter((a) => /input\.orgId\s*\?\?/.test(a.body) && !(a.name in TAKES_ORG_ID))
    .map((a) => `${a.path}: ${a.name}`);
  assert.deepEqual(trusting, []);
});
