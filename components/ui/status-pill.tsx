import { cn } from "@/lib/utils";
import { TONE_DOT, TONE_TEXT, type Tone } from "@/lib/ui/tone";

// ---------------------------------------------------------------------------
// StatusPill: a status as a dot and a plain label (docs/uiUxReview.md 5.2,
// decision D11). Built for the redesigned lists, which adopt it in Phase 2.
//
//   <StatusPill tone="info" label="In transit" step={3} steps={5} />
//
// No filled background, because a column of pastel pills is the noisiest
// thing on a list. The tone carries the meaning: neutral and done recede,
// "needs you" and problems get toned text. Pass `step` and `steps` for a
// shipment on its way and a thin segmented bar sits under the label.
//
// `filled` is for hero positions (a detail page header) where one status
// stands alone and can afford a soft background.
//
// Always 20px tall without a bar and 28px with one, so a skeleton of the same
// height holds its place.
// ---------------------------------------------------------------------------

const FILLED_BG: Record<Tone, string> = {
  neutral: "bg-muted",
  info: "bg-primary-soft",
  warning: "bg-tone-warning/12",
  danger: "bg-tone-danger/10",
  success: "bg-tone-success/10",
};

export function StatusPill({
  tone,
  label,
  step,
  steps,
  filled = false,
  className,
}: {
  tone: Tone;
  label: React.ReactNode;
  /** 1-based position on the journey. Leave out for statuses off the journey. */
  step?: number | null;
  steps?: number;
  filled?: boolean;
  className?: string;
}) {
  const showBar = !!step && !!steps;

  return (
    <span className={cn("inline-flex flex-col gap-1", className)}>
      <span
        className={cn(
          "inline-flex h-5 w-fit items-center gap-1.5 whitespace-nowrap text-label",
          TONE_TEXT[tone],
          filled && cn("rounded-full px-2", FILLED_BG[tone]),
          (tone === "warning" || tone === "danger") && "font-semibold",
        )}
      >
        <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT[tone])} />
        {label}
      </span>
      {showBar && (
        <span
          className="flex h-1 w-20 gap-0.5"
          role="img"
          aria-label={`Step ${step} of ${steps}`}
        >
          {Array.from({ length: steps }, (_, i) => (
            <span
              key={i}
              className={cn(
                "h-full flex-1 rounded-full",
                i < (step ?? 0) ? TONE_DOT[tone] : "bg-border",
              )}
            />
          ))}
        </span>
      )}
    </span>
  );
}
