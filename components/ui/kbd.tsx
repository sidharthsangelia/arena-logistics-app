import { cn } from "@/lib/utils";

/**
 * One key of a keyboard shortcut. Shared by the rate calculator's cheat sheet,
 * menus and (Phase 3) the command palette, so every shortcut is drawn alike.
 * Keeps its 20px box at any label length, so a hint never moves a button.
 */
export function Kbd({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded border bg-muted px-1 font-sans text-[10px] font-medium text-muted-foreground v2:border-border-strong v2:bg-card v2:text-meta v2:shadow-[0_1px_0_var(--border-strong)]",
        className,
      )}
    >
      {children}
    </kbd>
  );
}
