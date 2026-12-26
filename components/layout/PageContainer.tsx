import { cn } from "@/lib/utils";

// ---------------------------------------------------------------------------
// PageContainer: the only page widths (docs/uiUxReview.md 6).
//
//   narrow   forms, settings, single-column reading      (max 768px)
//   default  most pages                                    (max 1280px)
//   wide     tables and ops screens that want every pixel  (full width)
//
// Same padding and the same vertical rhythm for all three, so moving between
// pages never shifts the title. Sections inside are 32px apart.
// ---------------------------------------------------------------------------

const WIDTHS = {
  narrow: "max-w-3xl",
  default: "max-w-7xl",
  wide: "max-w-none",
} as const;

export function PageContainer({
  width = "default",
  className,
  children,
}: {
  width?: keyof typeof WIDTHS;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "mx-auto w-full space-y-8 px-4 py-6 sm:px-6 lg:px-8 lg:py-8",
        WIDTHS[width],
        className,
      )}
    >
      {children}
    </div>
  );
}
