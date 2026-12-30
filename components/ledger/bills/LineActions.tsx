"use client";

/**
 * The decision on one open bill line, inline wherever the line is shown (the
 * Inbox and the bill screen). What is offered depends on why it is open:
 *
 *   Over limit         accept the billed amount, or note it was raised with the vendor
 *   No shipment found  type the ARN or waybill to match it, or ignore it with a reason
 *   Billed before      accept it as a real second charge, or ignore it
 */

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Link2, Loader2, MessageSquareWarning, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { decideLineAction } from "@/actions/ledger/bills.action";
import type { LineStatus } from "@/lib/ledger/vendorBills/rules";

export function useLedgerInvalidate() {
  const qc = useQueryClient();
  return React.useCallback(() => {
    for (const k of ["ledger-inbox", "ledger-bill", "ledger-bills", "ledger-vendors", "ledger-vendor", "ledger-sales"]) {
      void qc.invalidateQueries({ queryKey: [k] });
    }
  }, [qc]);
}

function NoteButton({
  label,
  icon,
  placeholder,
  onSubmit,
  disabled,
}: {
  label: string;
  icon: React.ReactNode;
  placeholder: string;
  onSubmit: (text: string) => Promise<boolean>;
  disabled: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [text, setText] = React.useState("");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-8" disabled={disabled}>
          {icon}
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 space-y-2" align="end">
        <Input autoFocus placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />
        <Button
          size="sm"
          className="w-full"
          disabled={text.trim().length < 3}
          onClick={async () => {
            if (await onSubmit(text)) {
              setOpen(false);
              setText("");
            }
          }}
        >
          Save
        </Button>
      </PopoverContent>
    </Popover>
  );
}

export function LineActions({ lineId, status }: { lineId: string; status: LineStatus }) {
  const invalidate = useLedgerInvalidate();
  const [pending, start] = React.useTransition();
  const [ref, setRef] = React.useState("");

  const decide = (decision: unknown) =>
    new Promise<boolean>((resolve) =>
      start(async () => {
        const res = await decideLineAction(lineId, decision);
        if (res.ok) {
          toast.success(res.message);
          invalidate();
        } else toast.error(res.message);
        resolve(res.ok);
      }),
    );

  if (status === "UNMATCHED") {
    return (
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <Input
          value={ref}
          onChange={(e) => setRef(e.target.value)}
          placeholder="ARN or waybill"
          className="h-8 w-40 font-mono text-xs"
          aria-label="ARN or waybill to match"
        />
        <Button size="sm" className="h-8" disabled={pending || ref.trim().length < 3} onClick={() => decide({ kind: "match", reference: ref })}>
          {pending ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Link2 className="mr-1 h-3.5 w-3.5" />}
          Match
        </Button>
        <NoteButton
          label="Ignore"
          icon={<X className="mr-1 h-3.5 w-3.5" />}
          placeholder="Why it is not ours"
          disabled={pending}
          onSubmit={(note) => decide({ kind: "ignore", note })}
        />
      </div>
    );
  }

  if (status === "DISPUTE" || status === "DUPLICATE") {
    return (
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <Button size="sm" variant="outline" className="h-8" disabled={pending} onClick={() => decide({ kind: "accept" })}>
          {pending ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Check className="mr-1 h-3.5 w-3.5" />}
          {status === "DUPLICATE" ? "Real second charge" : "Accept billed"}
        </Button>
        {status === "DISPUTE" ? (
          <NoteButton
            label="Raised with vendor"
            icon={<MessageSquareWarning className="mr-1 h-3.5 w-3.5" />}
            placeholder="What you asked them"
            disabled={pending}
            onSubmit={(note) => decide({ kind: "raised", note })}
          />
        ) : null}
        <NoteButton
          label="Ignore"
          icon={<X className="mr-1 h-3.5 w-3.5" />}
          placeholder="Why it does not count"
          disabled={pending}
          onSubmit={(note) => decide({ kind: "ignore", note })}
        />
      </div>
    );
  }

  return null;
}
