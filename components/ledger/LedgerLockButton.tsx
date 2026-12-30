"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { lockLedgerAction } from "@/actions/ledger/access.action";

/** Locks the ledger on this device now, instead of waiting out the 8 hours. */
export function LedgerLockButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const res = await lockLedgerAction();
          if (!res.ok) toast.error("Could not lock the ledger. Try again.");
          router.refresh();
        })
      }
    >
      <Lock className="mr-2 h-4 w-4" />
      Lock
    </Button>
  );
}
