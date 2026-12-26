import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// Money and Num: numbers that look exact (docs/uiUxReview.md 5.8).
//
//   <Money amount={12450} />            ₹12,450   symbol smaller and muted
//   <Money amount={12450.5} paise />    ₹12,450.50
//   <Num value={12.5} unit="kg" />      12.5 kg   unit smaller and muted
//
// Both use tabular figures so columns of them line up, and both inherit their
// size and weight from the parent, so they drop into any type step.
// ---------------------------------------------------------------------------

const formatters = new Map<string, Intl.NumberFormat>();

function formatter(currency: string, paise: boolean): Intl.NumberFormat {
  const key = `${currency}:${paise}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      minimumFractionDigits: paise ? 2 : 0,
      maximumFractionDigits: paise ? 2 : 0,
    });
    formatters.set(key, f);
  }
  return f;
}

export function Money({
  amount,
  currency = "INR",
  paise = false,
  className,
}: {
  amount: number | string | null | undefined;
  currency?: string;
  /** Show two decimals. Off by default; invoices turn it on. */
  paise?: boolean;
  className?: string;
}) {
  const value = typeof amount === "string" ? Number(amount) : amount;
  if (value === null || value === undefined || Number.isNaN(value)) {
    return <span className={cn("text-muted-foreground", className)}>Not set</span>;
  }

  const parts = formatter(currency, paise).formatToParts(value);

  return (
    <span className={cn("tabular-nums whitespace-nowrap", className)}>
      {parts.map((part, i) =>
        part.type === "currency" ? (
          <span key={i} className="mr-px text-[0.8em] font-normal text-muted-foreground">
            {part.value}
          </span>
        ) : (
          <span key={i}>{part.value}</span>
        ),
      )}
    </span>
  );
}

export function Num({
  value,
  unit,
  maximumFractionDigits = 2,
  className,
}: {
  value: number | string | null | undefined;
  unit?: string;
  maximumFractionDigits?: number;
  className?: string;
}) {
  const n = typeof value === "string" ? Number(value) : value;
  if (n === null || n === undefined || Number.isNaN(n)) {
    return <span className={cn("text-muted-foreground", className)}>Not set</span>;
  }

  return (
    <span className={cn("tabular-nums whitespace-nowrap", className)}>
      {new Intl.NumberFormat("en-IN", { maximumFractionDigits }).format(n)}
      {unit && <span className="ml-0.5 text-[0.8em] font-normal text-muted-foreground">{unit}</span>}
    </span>
  );
}
