import { SettingsShellHeader } from "@/components/settings/SettingsShellHeader";

export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="w-full max-w-[1400px] mx-auto px-4 sm:px-6 py-4 sm:py-5 space-y-5 text-[#111111]">
      <SettingsShellHeader />
      <div>{children}</div>
    </div>
  );
}
