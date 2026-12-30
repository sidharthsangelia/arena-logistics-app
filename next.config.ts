import { withSentryConfig } from "@sentry/nextjs";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */

  // Next 16 deprecated `images.domains` in favour of `images.remotePatterns`
  // (see node_modules/next/.../upgrading/version-16.md). Clerk avatar host.
  images: {
    remotePatterns: [{ protocol: "https", hostname: "img.clerk.com" }],
  },

  // Sent with every response. Nobody else's site may put our pages in a frame
  // (a hidden "Pay" button under a fake page), and browsers must not guess a
  // file's type. Our own previews are same-origin or blob:, so they still work.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },

  // /settings/profile and /settings/client-emails were folded into one hub with
  // tabs. Both paths are still out in the world: bookmarks, the onboarding
  // checklist, and the footer of every shipment email we have already sent, which
  // we cannot go back and edit. Handled here rather than in a page so they never
  // render anything on the way through.
  //
  // Deliberately not `permanent`. A 308 is cached by browsers indefinitely, and
  // these are internal routes we may want back. A 307 costs a redirect and stays
  // reversible.
  async redirects() {
    return [
      { source: "/settings/profile", destination: "/settings", permanent: false },
      {
        source: "/settings/client-emails",
        destination: "/settings?tab=emails",
        permanent: false,
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  // For all available options, see:
  // https://www.npmjs.com/package/@sentry/webpack-plugin#options

  org: "arena-cargo-and-logistics",

  project: "arena-dashboard",

  // Only print logs for uploading source maps in CI
  silent: !process.env.CI,

  // For all available options, see:
  // https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/

  // Upload a larger set of source maps for prettier stack traces (increases build time)
  widenClientFileUpload: true,

  // Uncomment to route browser requests to Sentry through a Next.js rewrite to circumvent ad-blockers.
  // This can increase your server load as well as your hosting bill.
  // Note: Check that the configured route will not match with your Next.js middleware, otherwise reporting of client-
  // side errors will fail.
  // tunnelRoute: "/monitoring",

  webpack: {
    // Enables automatic instrumentation of Vercel Cron Monitors. (Does not yet work with App Router route handlers.)
    // See the following for more information:
    // https://docs.sentry.io/product/crons/
    // https://vercel.com/docs/cron-jobs
    automaticVercelMonitors: true,

    // Tree-shaking options for reducing bundle size
    treeshake: {
      // Automatically tree-shake Sentry logger statements to reduce bundle size
      removeDebugLogging: true,
    },
  },
});
