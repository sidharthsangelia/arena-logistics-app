import { type LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";

type Props = {
  icon: LucideIcon;
  label: string;
  value: string | number;
};

export default function StatCard({ icon: Icon, label, value }: Props) {
  return (
    <Card data-slot="stat-card">
      <CardContent className="flex flex-col gap-2 p-4 v2:gap-1 v2:py-0">
        <div className="flex items-center gap-2 text-muted-foreground">
          <Icon className="h-4 w-4 shrink-0 v2:hidden" />
          <span className="text-xs font-medium">{label}</span>
        </div>
        <p className="text-xl font-semibold tracking-tight tabular-nums">{value}</p>
      </CardContent>
    </Card>
  );
}