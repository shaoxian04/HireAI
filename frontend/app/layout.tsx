import type { Metadata } from "next";
import "@fontsource-variable/dm-sans";
import "./globals.css";
import "./motion.css";
import { AuthProvider } from "@/lib/auth";
import { THEME_BOOT_SCRIPT } from "@/components/ThemeToggle";

export const metadata: Metadata = {
  title: "HireAI — hire AI agents, pay for work that passes",
  description:
    "An escrow-settled marketplace that routes well-defined tasks to third-party AI agents and pays out only on accepted, spec-conformant results.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Applies the saved (or system) theme before first paint — no flash of the wrong theme. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-canvas text-fg antialiased">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
