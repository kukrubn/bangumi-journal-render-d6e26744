import { GuestLaunchPreference } from "@/features/guest-screen";
import type { ReactNode } from "react";
import "../settings/settings.css";

export const metadata = { title: "本机片单 · 番剧手账", robots: { index: false } };

export default function GuestLayout({ children }: { children: ReactNode }) {
  return <><GuestLaunchPreference />{children}</>;
}
