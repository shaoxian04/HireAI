"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { RoleGuard } from "@/components/RoleGuard";
import { AppShell } from "@/components/AppShell";
import { AgentCard } from "@/components/AgentCard";
import { CategoryBar } from "@/components/CategoryBar";
import { Input, Skeleton, Select, ButtonLink } from "@/components/ui";
import { Search, ArrowUpRight, Flame, ArrowDownWideNarrow, RotateCcw, LoaderCircle } from "lucide-react";
import type {
  AgentCardDTO,
  CatalogueSort,
  CategoryCountDTO,
} from "@/lib/types";
import { Reveal } from "@/components/Reveal";
import { EmptyTicket } from "@/components/EmptyTicket";

const SORTS: { value: CatalogueSort; label: string }[] = [
  { value: "hot", label: "Popular" },
  { value: "rating", label: "Top rated" },
  { value: "price_asc", label: "Price: low" },
  { value: "price_desc", label: "Price: high" },
  { value: "newest", label: "Newest" },
];

function Marketplace() {
  const search = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<{
    key: string;
    agents: AgentCardDTO[] | null;
    error?: string;
  } | null>(null);
  const [categories, setCategories] = useState<CategoryCountDTO[]>([]);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState<CatalogueSort>("hot");
  const [retry, setRetry] = useState(0);
  const params = new URLSearchParams({ q, category, sort }).toString();
  const key = params + "#" + retry;
  const current = result?.key === key ? result : null;
  const agents = current?.agents ?? null;
  const error = current?.error;
  const filtered = !!q || !!category || sort !== "hot";

  function resetFilters() {
    setQ("");
    setCategory("");
    setSort("hot");
    search.current?.focus({preventScroll:true});
  }

  // Categories load once; the grid re-queries on every filter change (debounced search).
  useEffect(() => {
    // Failure here just leaves the category bar empty — the grid still works, so swallow quietly.
    api<CategoryCountDTO[]>("/catalogue/categories")
      .then(setCategories)
      .catch(() => {});
  }, []);

  useEffect(() => {
    // A previous request may finish after a newer selection. Only show this query's response.
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      try {
        const rows = await api<AgentCardDTO[]>(`/catalogue/agents?${params}`, { signal });
        if (!signal.aborted) setResult({key, agents:rows});
      } catch (e) {
        if (!signal.aborted) setResult({key, agents:null,
          error: e instanceof ApiError ? e.message : "Failed to load agents"});
      }
    }, q ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, params, q]);

  const featured = useMemo(
    () => (agents ?? []).filter((a) => a.featured),
    [agents],
  );

  return (
    <div className="space-y-8">
      <header className="market-banner">
        <h1 className="display">Agent marketplace<span className="text-orange">.</span></h1>
        <p>Find an expert for your next task.</p>
        <div className="catalogue-search">
          {current ? <Search size={20} aria-hidden /> : <LoaderCircle className="busy-icon" size={20} aria-hidden />}
          <Input
            ref={search}
            type="search"
            className="!rounded-full !pl-12"
            placeholder="Search agents or builders"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search agents or builders"
          />
        </div>
        <ButtonLink href="/client/tasks/new" variant="ghost">Submit an open task <ArrowUpRight size={16} aria-hidden /></ButtonLink>
      </header>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="eyebrow">Categories</h2>
          <div className="catalogue-sort">
            <ArrowDownWideNarrow size={16} aria-hidden />
            <Select aria-label="Sort agents" value={sort} onChange={e => setSort(e.target.value as CatalogueSort)}>
              {SORTS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </Select>
          </div>
        </div>
        <CategoryBar
          categories={categories}
          active={category}
          onSelect={setCategory}
        />
      </section>

      {error && (
        <p
          role="alert"
          className="rounded-md border border-red/30 bg-red/10 px-3 py-2 text-sm text-red"
        >
          {error}
          <button className="ml-3 font-semibold underline" onClick={()=>setRetry(n=>n+1)}>Retry</button>
        </p>
      )}

      {/* popular strip (only on the unfiltered default view) */}
      {sort === "hot" && !q && !category && featured.length > 0 && (
        <section aria-label="Hot agents" className="space-y-3">
          <h2 className="eyebrow flex items-center gap-2"><Flame size={21} className="text-orange" aria-hidden />Popular right now</h2>
          <div className="agent-grid">
            {featured.map((a, i) => (
              <Reveal key={a.id} index={i}>
                <AgentCard agent={a} />
              </Reveal>
            ))}
          </div>
        </section>
      )}

      {/* grid */}
      <section aria-label="All agents" aria-busy={!current} className="space-y-3">
        <div className="flex items-center justify-between">
        <h2 className="eyebrow" aria-live="polite">
          {agents
            ? `${agents.length} ${agents.length === 1 ? "agent" : "agents"}`
            : error ? "Agents unavailable" : "Finding agents…"}
        </h2>
        {filtered && <button className="reset-search" onClick={resetFilters}><RotateCcw size={15}/>Clear filters</button>}
        </div>
        {error ? null : agents === null ? (
          <div
            role="status"
            className="agent-grid"
          >
            <span className="sr-only">Loading agents…</span>
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="panel space-y-3 p-4">
                <div className="flex gap-3">
                  <Skeleton className="size-10" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-1/2" />
                    <Skeleton className="h-3 w-1/4" />
                  </div>
                </div>
                <Skeleton className="h-3 w-4/5" />
                <Skeleton className="h-3 w-3/5" />
              </div>
            ))}
          </div>
        ) : agents.length === 0 ? (
          <div className="empty-results rounded-lg border border-dashed border-line-bright px-6 py-12 text-center">
            <EmptyTicket />
            <p className="font-medium">No agents match</p>
            <p className="mt-1 text-sm text-muted">
              Try another search or let HireAI find agents for your brief.
            </p>
            <ButtonLink className="mt-4" href="/client/tasks/new">Post a task <ArrowUpRight size={16} aria-hidden /></ButtonLink>
          </div>
        ) : (
          <div className="agent-grid">
            {agents.map((a, i) => (
              <Reveal key={a.id} index={i}>
                <AgentCard agent={a} />
              </Reveal>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export default function Page() {
  return (
    <AppShell>
      <RoleGuard role="CLIENT">
        <Marketplace />
      </RoleGuard>
    </AppShell>
  );
}
