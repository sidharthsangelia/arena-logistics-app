/**
 * The page heading, shared by the route and its loading file so the two can
 * never drift. It is static text the router already has, so it is rendered
 * outright in both — never as placeholder bars.
 *
 * In the new look (UI_V2) the title takes the shared `title` step and the
 * nav's name. Both are rendered and CSS shows one, so the loading file needs
 * no flag.
 *
 * (A non-reserved filename inside an App Router folder does not create a
 * route; this is just a colocated component.)
 */
export function BookPageHeading() {
  return (
    <>
      <h1 className="text-2xl font-bold text-foreground tracking-tight v2:text-title">
        <span className="v2:hidden">Book Order</span>
        <span className="hidden v2:inline">Book a shipment</span>
      </h1>
      <p className="text-sm text-muted-foreground mt-1 v2:text-body">
        <span className="v2:hidden">Create and confirm a new shipment booking.</span>
        <span className="hidden v2:inline">
          A few short steps. Your progress saves each time you continue.
        </span>
      </p>
    </>
  );
}
