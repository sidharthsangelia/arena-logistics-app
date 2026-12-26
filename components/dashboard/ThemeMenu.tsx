"use client";

/**
 * Theme choice in the account menu: Light, Dark or Match my device.
 *
 * Not mounted for now: dark mode is switched off (forcedTheme in
 * app/layout.tsx). It goes back under Profile in AppSideBar's account menu.
 *
 * Dark belongs to the new look only (app/globals.css scopes it under
 * theme-v2), so the item is hidden while the current look is on: offering a
 * switch that does nothing would be worse than no switch.
 */

import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { useUiV2 } from "@/lib/ui/uiV2Store";

const OPTIONS = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Match my device", icon: Monitor },
] as const;

export function ThemeMenu() {
  const v2 = useUiV2();
  const { theme = "light", resolvedTheme, setTheme } = useTheme();
  if (!v2) return null;

  const TriggerIcon = resolvedTheme === "dark" ? Moon : Sun;

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <TriggerIcon className="mr-2 size-4" />
        Theme
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-48">
        <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
          {OPTIONS.map(({ value, label, icon: Icon }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              <Icon className="mr-2 size-4" />
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
