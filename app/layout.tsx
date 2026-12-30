import type { Metadata } from "next";
import { Geist, Geist_Mono, Inter } from "next/font/google";
import "./globals.css";
import { cn } from "@/lib/utils";
import { TooltipProvider } from "@/components/ui/tooltip";

import { ClerkProvider } from "@clerk/nextjs";
import { Toaster } from "@/components/ui/sonner";
import { QueryProvider } from "@/providers/query-provider";
import { ThemeProvider } from "@/providers/theme-provider";
 

const inter = Inter({ subsets: ["latin"], variable: "--font-sans" });

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  // Pages set a short title ("Shipments"); the template adds the brand, so a
  // row of tabs reads by page rather than as eight copies of the company name.
  title: {
    default: "Arena Cargo & Logistics",
    template: "%s | Arena Cargo & Logistics",
  },
  description:
    "Compare international and domestic shipping rates, book shipments and track them in one place.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // suppressHydrationWarning: next-themes sets the `dark` class on <html>
    // before React hydrates, so the server's className and the browser's differ.
    <html
      lang="en"
      suppressHydrationWarning
      className={cn(
        "h-full",
        "antialiased",
        geistSans.variable,
        geistMono.variable,
        "font-sans",
        inter.variable,
      )}
    >
   <body className="min-h-full flex flex-col">
        {/* Dark mode is built but switched off for now: forcedTheme keeps every
            page light, whatever a browser has stored. To switch it on, drop
            forcedTheme and put <ThemeMenu /> back in the sidebar account menu
            (components/dashboard/AppSideBar.tsx). Dark only ever shows under
            the new look (app/globals.css). */}
        <ThemeProvider
          attribute="class"
          defaultTheme="light"
          forcedTheme="light"
          enableSystem
          disableTransitionOnChange
        >
          <ClerkProvider>
            <QueryProvider>
              <TooltipProvider>
                <Toaster richColors position="top-center" closeButton />

                {children}
              </TooltipProvider>
            </QueryProvider>
          </ClerkProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
