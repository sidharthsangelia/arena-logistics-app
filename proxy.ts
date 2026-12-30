import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

const isPublicRoute = createRouteMatcher([
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/onboarding(.*)",
  "/api/webhooks(.*)",
  "/activate-org",
  "/api/uploadthing",
  "/api/cron(.*)",
  "/api/inngest(.*)",
  // The public partner API. "Public" here means "not Clerk-protected", not
  // "unauthenticated": every /api/v1 route authenticates an API key of its own
  // in lib/publicApi/handler.ts and refuses anything it does not recognise.
  //
  // It has to be listed. Without it, step 5 below calls auth.protect() on a
  // request that has no Clerk session and never will, so a correctly-keyed
  // partner call would be rejected before our own key check ever ran — and the
  // failure would read as an auth bug on their side.
  "/api/v1(.*)",
  // The receiver's tracking link. Its signature is the access check
  // (lib/tracking/shareLink.ts); the person opening it has no account.
  "/t/(.*)",
]);

const isShareTrackRoute = createRouteMatcher(["/t/(.*)"]);

const isArenaRoute = createRouteMatcher(["/arena-dashboard(.*)"]);
const isTenantRoute = createRouteMatcher(["/((?!api).*)"]); // excludes all /api/* paths

// Money lives behind the Arena admin role, not just Arena membership. This
// redirect is a courtesy so a member never lands on a page that would only tell
// them off — the real check runs in the page and in every action, because a
// direct server-action POST never passes through here. See utils/arena-auth.ts.
const isArenaMoneyRoute = createRouteMatcher([
  "/arena-dashboard/wallets(.*)",
  "/arena-dashboard/invoices(.*)",
  // The admin ledger. Narrower than admin (allowlist + PIN), checked on the
  // page; this only spares a member the redirect from there.
  "/arena-dashboard/ledger(.*)",
  // Coupons give money away.
  "/arena-dashboard/rewards(.*)",
  // Building a rate card sets the markup on a document a customer receives, and
  // the internal audience produces our buying price as a file.
  "/arena-dashboard/quotes/new-rate-card(.*)",
]);

const ARENA_ORG_ID = process.env.ARENA_ORG_ID!;

export default clerkMiddleware(async (auth, req) => {
  const { userId, orgId, has } = await auth();

  // ── 1. Not logged in ──────────────────────────────────────────
  if (!userId) {
    if (!isPublicRoute(req)) await auth.protect();
    return;
  }

  // ── 2. Arena internal team guard ──────────────────────────────
  if (isArenaRoute(req)) {
    // orgId is null = no active org in session
    // Could still be Arena staff — check via memberships in the redirect handler
    if (!orgId) {
      // Send to the redirect handler which will activate the org
      return NextResponse.redirect(new URL("/api/auth/redirect", req.url));
    }

    if (orgId !== ARENA_ORG_ID) {
      return NextResponse.redirect(new URL("/", req.url));
    }

    // Arena staff, but money pages need the admin role on top.
    if (isArenaMoneyRoute(req) && !has({ role: "org:admin" })) {
      return NextResponse.redirect(new URL("/arena-dashboard", req.url));
    }

    return; // ✅ Arena staff with active org — let through
  }

  // ── 3. Prevent Arena staff from accessing tenant routes ───────
  // A tracking link is for anyone, Arena staff opening one from a chat included.
  if (isShareTrackRoute(req)) return;

  if (isTenantRoute(req) && orgId === ARENA_ORG_ID) {
    return NextResponse.redirect(new URL("/arena-dashboard", req.url));
  }

  // ── 4. Tenant user — no org yet → onboarding ─────────────────
  const isOnboarding = req.nextUrl.pathname.startsWith("/onboarding");
  if (!orgId && !isOnboarding && !isPublicRoute(req)) {
    return NextResponse.redirect(new URL("/onboarding", req.url));
  }

  // ── 5. Everything else — normal Clerk protection ──────────────
  if (!isPublicRoute(req)) {
    await auth.protect();
  }
});

export const config = {
  matcher: [
    "/((?!_next|.*\\..*).*)",
    "/(api|trpc)(.*)",
  ],
};