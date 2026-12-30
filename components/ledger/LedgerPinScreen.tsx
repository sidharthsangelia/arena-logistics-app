"use client";

/**
 * The PIN prompt shown in place of any ledger page while it is locked. Six
 * digits, numeric keypad on a phone, submits itself on the sixth digit.
 * A right PIN unlocks this device for 8 hours (lib/ledger/access.server.ts).
 */

import { useActionState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { unlockLedgerAction } from "@/actions/ledger/access.action";

export function LedgerPinScreen() {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [state, action, pending] = useActionState(unlockLedgerAction, null);

  useEffect(() => {
    if (state?.ok) router.refresh();
    else if (state && inputRef.current) {
      inputRef.current.value = "";
      inputRef.current.focus();
    }
  }, [state, router]);

  return (
    <div className="flex justify-center py-10">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-muted">
            <KeyRound className="h-5 w-5 text-muted-foreground" />
          </div>
          <CardTitle>Enter your ledger PIN</CardTitle>
          <CardDescription>
            The ledger stays open on this device for 8 hours after you unlock it.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form ref={formRef} action={action} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="ledger-pin">6 digit PIN</Label>
              <Input
                ref={inputRef}
                id="ledger-pin"
                name="pin"
                type="password"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                required
                autoFocus
                className="h-11 text-center font-mono text-lg tracking-[0.5em]"
                onChange={(e) => {
                  e.currentTarget.value = e.currentTarget.value.replace(/\D/g, "").slice(0, 6);
                  if (e.currentTarget.value.length === 6) formRef.current?.requestSubmit();
                }}
              />
              <p aria-live="polite" className="min-h-5 text-sm text-destructive">
                {state && !state.ok ? state.message : ""}
              </p>
            </div>
            <Button type="submit" className="w-full" disabled={pending}>
              {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Unlock
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
