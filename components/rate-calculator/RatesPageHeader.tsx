/**
 * The heading on both rate calculators, tenant and Arena, and on their
 * loading replicas, so the two can never drift apart.
 *
 * In the new look (UI_V2) the title takes the shared `title` step and is named
 * the same as the nav item ("International rates", docs/uiUxReview.md 7.2).
 * Both titles are rendered and CSS shows one, because the loading file cannot
 * ask which org is signed in.
 */
export function RatesPageHeader({
  title,
  v2Title,
  subtitle,
}: {
  title: string;
  v2Title: string;
  subtitle: string;
}) {
  return (
    <div className="mb-8">
      <h1 className="text-2xl font-bold tracking-tight text-foreground v2:text-title">
        <span className="v2:hidden">{title}</span>
        <span className="hidden v2:inline">{v2Title}</span>
      </h1>
      <p className="mt-1 text-sm text-muted-foreground v2:text-body">{subtitle}</p>
    </div>
  );
}

export const RATES_V2_TITLE = {
  international: "International rates",
  domestic: "Domestic rates",
} as const;
