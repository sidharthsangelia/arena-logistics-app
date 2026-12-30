/**
 * Wraps every ledger page. Renders the page only once the ledger is unlocked;
 * otherwise the PIN prompt, or a note that the server is not set up. The
 * page's own sections are never rendered while locked, so their queries never
 * run, and every query calls requireLedgerAccess() besides.
 */

import { redirect } from "next/navigation";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { getLedgerAccess } from "@/lib/ledger/access.server";

import { LedgerPinScreen } from "./LedgerPinScreen";

export async function LedgerGate({ children }: { children: React.ReactNode }) {
  const access = await getLedgerAccess();
  if (access.state === "forbidden") redirect("/arena-dashboard");
  if (access.state === "not-configured") {
    return (
      <Alert className="my-8">
        <AlertTitle>The ledger PIN is not set up on this server</AlertTitle>
        <AlertDescription>
          Set LEDGER_PIN_HASH and LEDGER_SESSION_SECRET in the environment, then reload. The
          help article for the ledger says how.
        </AlertDescription>
      </Alert>
    );
  }
  if (access.state === "locked") return <LedgerPinScreen />;
  return <>{children}</>;
}
