import type { ReactNode } from "react";
import Link from "next/link";

interface PageHeaderProps {
  title: string;
  art?: "credits" | "lock" | "tools" | "shield" | "scales" | "send";
  description?: ReactNode;
  /** Right-aligned actions (buttons/links). */
  actions?: ReactNode;
  /** Optional back link rendered above the title. */
  back?: { href: string; label: string };
}

/** Page title block shared by every console page: optional back link, title, one-line description, actions. */
export function PageHeader({ title, description, actions, back, art }: PageHeaderProps) {
  return (
    <header className="page-masthead" data-art={art} style={art ? {backgroundImage:`url(/studio/${art}.webp)`} : undefined}>
      {back && (
        <Link href={back.href} className="mb-3 inline-block text-sm font-medium text-muted transition hover:text-accent">
          ← {back.label}
        </Link>
      )}
      <div className="mast-row">
        <div className="min-w-0 space-y-2.5">
          <h1 className="display text-[clamp(1.875rem,3vw,2.4rem)] text-fg">{title}</h1>
          {description && <p className="max-w-2xl text-[0.9375rem] leading-relaxed text-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
