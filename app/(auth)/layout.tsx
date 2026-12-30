// app/(auth)/layout.tsx

import { cn } from "@/lib/utils";
import { uiV2Class } from "@/lib/ui/themeFlag";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className={cn("min-h-screen bg-background", uiV2Class())}>
      {children}
    </div>
  );
}
