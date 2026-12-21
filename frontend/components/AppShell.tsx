import type { ReactNode } from "react";
import { Nav } from "./Nav";
import { FlashBanner } from "./FlashBanner";
import "./studio.css";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="studio">
      <Nav />
      <main id="main-content" className="workspace">
        <FlashBanner />
        {children}
      </main>
    </div>
  );
}
