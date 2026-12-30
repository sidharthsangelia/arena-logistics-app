import {
  ShipmentStatCardsSkeleton,
  ShipmentsLayoutV2,
  ShipmentsPageHeader,
  ShipmentsTableFallback,
  ShipmentViewTabsSkeleton,
  TotalBadgeSkeleton,
} from "./skeletons";

/**
 * Same pieces as the page's own Suspense fallbacks: the heading, card labels and
 * the table's toolbar, headers and pager render for real; only the total, the
 * four figures and the rows are skeletons.
 *
 * Both looks are rendered and CSS shows the one the shell is in (the `v2`
 * variant keys off .theme-v2 on <main>), because a loading file cannot ask
 * which org is signed in without delaying itself.
 */
export default function ShipmentsLoading() {
  return (
    <div aria-busy="true">
      <div className="mx-auto max-w-screen-2xl space-y-6 px-6 py-8 v2:hidden">
        <ShipmentsPageHeader badge={<TotalBadgeSkeleton />} />
        <ShipmentStatCardsSkeleton />
        <ShipmentsTableFallback />
      </div>
      <div className="hidden v2:block">
        <ShipmentsLayoutV2 tabs={<ShipmentViewTabsSkeleton />} table={<ShipmentsTableFallback />} />
      </div>
    </div>
  );
}
