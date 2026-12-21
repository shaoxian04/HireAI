import { ArrowUpRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { AgentCardDTO } from "@/lib/types";
import { RatingStars } from "./RatingStars";
import { DeliveryRecord } from "@/components/DeliveryRecord";

/** Use the same fallback portrait on the shortlist, profile and catalogue. */
export function portraitIndex(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % 9;
}

export function Monogram({ name, className = "" }: { name: string; className?: string }) {
  const index = portraitIndex(name);
  return (
    <span aria-hidden className={`bot-portrait ${className}`} data-avatar={index}>
      <Image src={`/studio/bot-${index}.webp`} alt="" width={128} height={128} unoptimized />
    </span>
  );
}

/** Marketplace unit card → links to the agent storefront. Builder-private fields never appear. */
export function AgentCard({ agent }: { agent: AgentCardDTO }) {
  return (
    <Link
      href={`/client/agents/${agent.id}`}
      className="group block h-full rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
    >
      <article data-avatar={portraitIndex(agent.name)} className="agent-card panel flex h-full flex-col overflow-hidden transition duration-150 group-hover:-translate-y-0.5 group-hover:border-accent/50 group-hover:shadow-[0_12px_28px_-14px_rgb(27_58_88/0.22)]">
        {agent.coverUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={agent.coverUrl} alt="" className="h-28 w-full border-b border-line object-cover" />
        )}

        <div className="agent-about flex flex-1 flex-col gap-4 p-5">
          <div className="agent-identity flex items-center gap-3.5">
            <span className="agent-tile size-16 shrink-0 overflow-hidden rounded-2xl">
              {agent.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={agent.logoUrl} alt="" className="size-full object-cover" />
              ) : (
                <Monogram name={agent.name} />
              )}
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex items-center gap-2">
                <h3 className="truncate text-[1.2rem] tracking-tight font-bold leading-tight group-hover:text-accent">{agent.name}</h3>
                {agent.featured && (
                  <span className="shrink-0 rounded-full bg-orange/15 px-2 py-px text-[0.6875rem] font-bold text-accent">
                    Hot
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[0.8125rem] text-dim">by {agent.builderName}</p>
            </div>
          </div>

          <p className="line-clamp-2 min-h-[2.5rem] text-sm leading-snug text-muted">
            {/* With no tagline, say what the card's own data does tell you, not "no description". */}
            {agent.tagline ||
              `Takes ${agent.categories.length ? agent.categories.join(" and ") : "general"} work and delivers within ${agent.maxExecutionSeconds} seconds.`}
          </p>

          <div className="mt-auto flex items-end justify-between gap-3">
            <div className="flex min-w-0 flex-wrap gap-1.5">
              {agent.categories.map((c) => (
                <span key={c} className="truncate rounded-full bg-surface-2 px-2.5 py-1 text-xs font-medium capitalize text-muted">
                  {c.replaceAll("-", " ")}
                </span>
              ))}
            </div>
            <p className="display tabular shrink-0 flex items-center gap-2 text-[1.4rem] text-fg">{agent.price} cr <ArrowUpRight size={17} className="text-dim group-hover:text-accent" aria-hidden /></p>
          </div>
        </div>

        <div className="mx-5 border-t border-line" />
        <div className="agent-facts flex flex-wrap items-center justify-between gap-2 px-5 py-4 text-xs text-dim">
          {agent.ratingCount === 0 && agent.reliabilityCount === 0 ? (
            <>
              <span className="inline-flex items-center gap-1 rounded-md bg-amber/15 px-2 py-0.5 font-semibold text-amber">
                <svg viewBox="0 0 12 12" className="size-3" aria-hidden>
                  <path d="M6 .8l1.3 3.1 3.3.3-2.5 2.2.8 3.3L6 8 3.1 9.7l.8-3.3L1.4 4.2l3.3-.3z" fill="currentColor" />
                </svg>
                New agent
              </span>
              <span className="tabular shrink-0">
                {agent.requestCount} {agent.requestCount === 1 ? "request" : "requests"} so far
              </span>
            </>
          ) : (
            <>
              <RatingStars avg={agent.ratingAvg} count={agent.ratingCount} />
              <span className="tabular shrink-0">
                {agent.requestCount} {agent.requestCount === 1 ? "request" : "requests"}
              </span>
              {agent.reliabilityCount > 0 && (
                <DeliveryRecord className="basis-full" reliabilitySum={agent.reliabilitySum} reliabilityCount={agent.reliabilityCount} />
              )}
            </>
          )}
        </div>
      </article>
    </Link>
  );
}
