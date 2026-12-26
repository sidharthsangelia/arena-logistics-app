import { SettingsEditorSkeleton, SettingsHeader } from "@/components/rewards/admin/SettingsParts";

export default function Loading() {
  return (
    <div className="mx-auto max-w-7xl px-6 py-8 v2:max-w-none v2:lg:px-8">
      <SettingsHeader liveVersion={null} tiersOn={null} />
      <SettingsEditorSkeleton />
    </div>
  );
}
