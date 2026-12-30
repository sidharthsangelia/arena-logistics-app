"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import { Toaster as Sonner, type ToasterProps } from "sonner";

import {
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  OctagonXIcon,
  Loader2Icon,
} from "lucide-react";

import { useUiV2 } from "@/lib/ui/uiV2Store";

/**
 * Current look: tinted toasts at the top centre (the root layout's props).
 *
 * New look (theme-v2, docs/uiUxReview.md 6): toasts are plain cards in the
 * bottom right, out of the way of the header, with only the icon carrying the
 * tone. Rich colours are forced off there because Sonner's own rich-colour
 * styles outrank any class we pass.
 */
const Toaster = ({ position, richColors, ...props }: ToasterProps) => {
  const { resolvedTheme } = useTheme();
  const v2 = useUiV2();
  // Dark only exists in the new look (app/globals.css), so the current look's
  // toasts stay light whatever the stored setting is.
  const theme: ToasterProps["theme"] = v2 && resolvedTheme === "dark" ? "dark" : "light";

  return (
    <Sonner
      theme={theme}
      className="toaster group"
      position={v2 ? "bottom-right" : position}
      richColors={v2 ? false : (richColors ?? false)}
      icons={{
        success: <CircleCheckIcon className="size-4 text-emerald-600 v2:text-tone-success" />,
        info: <InfoIcon className="size-4 text-sky-600 v2:text-tone-info" />,
        warning: <TriangleAlertIcon className="size-4 text-amber-600 v2:text-tone-warning" />,
        error: <OctagonXIcon className="size-4 text-rose-600 v2:text-tone-danger" />,
        loading: <Loader2Icon className="size-4 animate-spin text-muted-foreground" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "14px",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast:
            "rounded-2xl border border-border shadow-lg shadow-black/5 backdrop-blur-sm v2:rounded-xl v2:shadow-overlay v2:backdrop-blur-none",
          title: "text-sm font-medium text-foreground",
          description: "text-sm text-muted-foreground",
          actionButton: "bg-foreground text-background hover:bg-foreground/90 v2:bg-primary v2:text-primary-foreground",
          cancelButton: "bg-muted text-foreground hover:bg-accent",
          success: "bg-emerald-50 border-emerald-100 v2:bg-popover v2:border-border",
          info: "bg-sky-50 border-sky-100 v2:bg-popover v2:border-border",
          warning: "bg-amber-50 border-amber-100 v2:bg-popover v2:border-border",
          error: "bg-rose-50 border-rose-100 v2:bg-popover v2:border-border",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
