"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useDisputeCount } from "@/lib/useDisputeCount";
import { Menu, X, ArrowUpRight, ArrowRight, Bot, LayoutGrid, Wallet, ListChecks, KeyRound, Webhook, Scale, PanelsTopLeft, Plus, LogOut, Search, PanelLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { Modal } from "@/components/ui";
import { ThemeToggle } from "@/components/ThemeToggle";

export function Logo({ href }: { href: string }) {
  return (
    <Link href={href} className="wordmark" aria-label="HireAI home">
      <svg viewBox="0 0 40 40" fill="none" stroke="var(--color-orange)" strokeWidth="7" aria-hidden>
        <path d="M20 0v40M0 20h40M6 6l28 28M34 6 6 34" />
      </svg>
      HireAI
    </Link>
  );
}

const publicSections = [
  ["Categories", "categories"],
  ["Example task", "example"],
  ["How it works", "pipeline"],
  ["For builders", "audiences"],
  ["FAQ", "faq"],
];

/** A surface-root link (`/client`, `/builder`, `/admin`) is active only on an exact match; every other link is active on itself or any of its sub-routes. */
function isActiveHref(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (href === "/client" || href === "/builder" || href === "/admin") {
    return pathname === href;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}


type NavLink = { href: string; label: string; icon: LucideIcon; badge?: "disputes" };

const LINKS: Record<string, NavLink[]> = {
  CLIENT: [
    { href: "/client", label: "Marketplace", icon: LayoutGrid },
    { href: "/client/tasks", label: "My tasks", icon: ListChecks },
    { href: "/client/disputes", label: "Disputes", icon: Scale, badge: "disputes" },
    { href: "/client/keys", label: "API keys", icon: KeyRound },
    { href: "/client/webhooks", label: "Webhooks", icon: Webhook },
  ],
  BUILDER: [
    { href: "/builder", label: "My agents", icon: Bot },
    { href: "/builder/earnings", label: "Earnings", icon: Wallet },
    { href: "/builder/disputes", label: "Disputes", icon: Scale, badge: "disputes" },
  ],
  ADMIN: [
    { href: "/admin", label: "Overview", icon: PanelsTopLeft },
    { href: "/admin/disputes", label: "Disputes", icon: Scale, badge: "disputes" },
  ],
};

function QuickJump({ links }: { links: NavLink[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const matches = links.filter(({label}) => label.toLowerCase().includes(query.trim().toLowerCase()));
  const list = useRef<HTMLDivElement>(null);
  function navigateResults(e: React.KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const targets = Array.from(list.current?.querySelectorAll<HTMLElement>("input, a") ?? []);
    const index = targets.indexOf(e.target as HTMLElement);
    if (index === -1) return;
    e.preventDefault();
    const direction = e.key === "ArrowDown" ? 1 : -1;
    targets[(index + direction + targets.length) % targets.length].focus();
  }
  function show() {
    setQuery("");
    setOpen(true);
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k" && !document.querySelector('[aria-modal="true"], .studio-rail[data-open="true"]')) {
        e.preventDefault();
        show();
      }
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);
  return (
    <>
      <button type="button" className="jump-trigger" aria-label="Quick jump" onClick={show}>
        <Search size={17} /><span>Quick jump</span><kbd>Ctrl K</kbd>
      </button>
      {open && createPortal(<Modal open={open} onClose={() => setOpen(false)} size="sm" ariaLabel="Quick jump">
        <div ref={list} className="jump-panel" onKeyDown={navigateResults}>
          <div className="flex items-center gap-3 border-b border-line px-5 py-4">
            <Search size={19} className="text-dim"/>
            <input data-dialog-focus aria-label="Search pages" placeholder="Go to a page…" className="min-w-0 flex-1 outline-none"
              value={query} onChange={e=>setQuery(e.target.value)}
              onKeyDown={e=>{if (!e.nativeEvent.isComposing && e.key === "Enter") list.current?.querySelector("a")?.click();}} />
            <button aria-label="Close" onClick={()=>setOpen(false)}><X size={18}/></button>
          </div>
          <div className="p-2">
            {matches.map(({href,icon:Icon,label})=><Link key={href} href={href} onClick={()=>setOpen(false)}
              className="flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium hover:bg-surface-2">
              <Icon size={18}/>{label}<ArrowRight className="ml-auto text-dim" size={16}/>
            </Link>)}
            {!matches.length && <p className="p-4 text-sm text-muted">No matching pages. Try a shorter name.</p>}
          </div>
          <div className="jump-hints" aria-hidden>
            <span>↑ ↓ &nbsp; Navigate</span><span>Enter &nbsp; Open</span><span>Esc &nbsp; Close</span>
          </div>
        </div>
      </Modal>, document.body)}
    </>
  );
}

export function Nav() {
  const { role, activeSurface, setActiveSurface, hasRole, logout } = useAuth();
  const pathname = usePathname();
  const dual = hasRole("CLIENT") && hasRole("BUILDER");
  // A client-only account can upgrade itself; this is the one place the app offers that.
  const canBecomeBuilder = hasRole("CLIENT") && !hasRole("BUILDER") && !hasRole("ADMIN");
  const home =
    activeSurface === "BUILDER"
      ? "/builder"
      : activeSurface === "ADMIN"
        ? "/admin"
        : "/client";
  const disputeCount = useDisputeCount(activeSurface ?? null);
  const links = role ? (LINKS[activeSurface ?? "CLIENT"] ?? []) : [];
  const [compact, setCompact] = useState(false);
  const [resizing, setResizing] = useState(false);
  useEffect(() => {
    try {
      if (sessionStorage.getItem("hireai.sidebar") === "compact") {
        const frame = requestAnimationFrame(() => setCompact(true));
        return () => cancelAnimationFrame(frame);
      }
    } catch { /* Optional layout preference. */ }
  }, []);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // Phone menu: opening moves focus to its first link; Escape closes it and hands focus back.
  useEffect(() => {
    if (!menuOpen) return;
    const drawer = drawerRef.current;
    const toggle = toggleRef.current;
    const desktop = window.matchMedia?.(drawer ? "(min-width: 1024px)" : "(min-width: 921px)");
    const close = () => setMenuOpen(false);
    const overflow = document.body.style.overflow;
    const targets = () => drawer?.querySelectorAll<HTMLElement>("a[href],button:enabled");
    if (drawer) document.body.style.overflow = "hidden";
    menuRef.current?.querySelector<HTMLElement>("a, button")?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        close();
        toggle?.focus();
      }
      if (e.key !== "Tab") return;
      const links = targets();
      if (!links?.length) return;
      const first = links[0], last = links[links.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    function outside(e: PointerEvent) {
      if (!(e.target instanceof Node)) return;
      if (!(drawer ?? menuRef.current)?.contains(e.target) && !toggle?.contains(e.target)) close();
    }
    desktop?.addEventListener?.("change", close);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", outside);
    return () => {
      if (drawer) document.body.style.overflow = overflow;
      desktop?.removeEventListener?.("change", close);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", outside);
    };
  }, [menuOpen]);
  const surface = activeSurface ?? role;
  const accountLabel =
    surface === "BUILDER" ? "Builder account" : surface === "ADMIN" ? "Admin account" : "Client account";
  // Close the mobile menu whenever the route changes.
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setMenuOpen(false);
  }

  if (!role && pathname === "/") {
    return (
      <header className="public-header">
        <a className="sr-only focus:not-sr-only" href="#main-content">Skip to content</a>
        <div className="site-width flex items-center justify-between">
          <Logo href="/" />
          <nav ref={menuRef} id="landing-nav" className={menuOpen ? "public-nav is-open" : "public-nav"} aria-label="Sections">
            {publicSections.map(([label, id]) => (
              <a key={id} href={`#${id}`} onClick={() => setMenuOpen(false)}>{label}</a>
            ))}
          </nav>
          <div className="flex items-center gap-2 sm:gap-5">
            <ThemeToggle className="public-theme" />
            <Link href="/login" className="login-link">Log in</Link>
            <Link href="/register" className="dark-button join-link">Get started <ArrowUpRight size={17} aria-hidden /></Link>
            <button type="button" ref={toggleRef} className="public-toggle" aria-expanded={menuOpen} aria-controls="landing-nav"
              aria-label={menuOpen ? "Close menu" : "Open menu"} onClick={() => setMenuOpen(!menuOpen)}>
              {menuOpen ? <X size={21} /> : <Menu size={21} />}
            </button>
          </div>
        </div>
      </header>
    );
  }


  const action = surface === "CLIENT" ? { href: "/client/tasks/new", label: "New task", icon: Plus }
    : surface === "BUILDER" ? { href: "/builder/agents/new", label: "New agent", icon: Plus } : null;
  const active = links.find(l => isActiveHref(pathname, l.href));
  const section = active?.label ?? (pathname?.startsWith("/client/agents") ? "Marketplace"
    : pathname === "/client/become-builder" ? "Become a builder" : "Home");
  const inWorkspace = pathname !== "/";
  const switcher = dual && (
    <div className="role-tabs">
      {(["CLIENT", "BUILDER"] as const).map(r => (
        <Link key={r} href={r === "BUILDER" ? "/builder" : "/client"} onClick={() => setActiveSurface(r)}
          className={activeSurface === r ? "text-accent" : "text-muted"}>
          {r === "BUILDER" ? "Builder" : "Client"}
        </Link>
      ))}
    </div>
  );
  if (!inWorkspace) return (
    <header className="bg-surface">
      <div className="site-width flex flex-wrap items-center justify-between gap-4 py-4">
        <Logo href={home} />
        {switcher}
        <Link href={home} className="flex items-center gap-2 text-sm font-semibold">Open workspace <ArrowRight size={16}/></Link>
        <ThemeToggle />
      </div>
    </header>
  );
  return (
    <>
      <a href="#main-content" className="sr-only z-50 bg-surface p-2 focus:not-sr-only focus:fixed">Skip to content</a>
      {menuOpen && <div aria-hidden className="drawer-shade" onClick={() => setMenuOpen(false)} />}
      <aside ref={drawerRef} role={menuOpen ? "dialog" : undefined} aria-modal={menuOpen || undefined}
        aria-label="Workspace navigation" className="studio-rail" data-resizing={resizing} data-compact={compact} data-open={menuOpen}>
        <div className="rail-brand">
          <Logo href={home} />
          <button className="mobile-only" aria-label="Close navigation" onClick={()=>{setMenuOpen(false);toggleRef.current?.focus();}}><X size={19}/></button>
        </div>
        <nav ref={menuRef} id="section-nav" aria-label="Sections">
          {action && <Link href={action.href} title={action.label} className="rail-create" onClick={()=>setMenuOpen(false)}><Plus size={19}/><span>{action.label}</span></Link>}
          {links.map(({href,label,icon:Icon,badge}, i) => {
            const selected = isActiveHref(pathname, href);
            return (
              <div key={href}>
                {(i===0 || href==="/client/keys") && <p className="rail-group">{i===0 ? "Workspace" : "Developer"}</p>}
                <Link href={href} aria-current={selected ? "page" : undefined} title={label}
                  className={selected ? "text-accent" : "text-muted"} onClick={()=>setMenuOpen(false)}>
                  <Icon size={19} aria-hidden /><span>{label}</span>
                  {badge && disputeCount>0 && <b>{disputeCount}<span className="sr-only">{surface === "ADMIN" ? " needing a ruling" : " awaiting your decision"}</span></b>}
                </Link>
              </div>
            );
          })}
        </nav>
        <div className="rail-bottom">
          {canBecomeBuilder && <Link className="builder-link" title="Become a builder" href="/client/become-builder">
            <Bot size={20}/><span>Become a builder <ArrowUpRight size={16}/></span>
          </Link>}
          <div className="account-row">
            <span className="account-symbol" aria-hidden>{accountLabel.charAt(0)}</span>
            <span>{accountLabel}</span>
            <button aria-label="Log out" title="Log out" onClick={logout}><LogOut size={18}/></button>
          </div>
        </div>
      </aside>
      <header className="studio-bar">
        <button ref={toggleRef} className="mobile-only" aria-expanded={menuOpen} aria-controls="section-nav"
          aria-label={menuOpen ? "Close menu" : "Open menu"} onClick={() => setMenuOpen(!menuOpen)}><Menu size={21}/></button>
        <div className="mobile-only"><Logo href={home} /></div>
        <button className="rail-toggle" onClick={() => {
          setResizing(true);
          setCompact(!compact);
          try { sessionStorage.setItem("hireai.sidebar", compact ? "full" : "compact"); } catch { /* private mode */ }
        }} aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}><PanelLeft size={18}/></button>
        <div className="studio-crumbs">{accountLabel.split(" ")[0]}<ChevronRight size={15}/><strong>{section}</strong></div>
        <div className="ml-auto flex items-center gap-3">
          {switcher}
          <QuickJump links={action ? [action,...links] : links} />
          <ThemeToggle />
        </div>
      </header>
    </>
  );
}
