"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, Copy, X } from "lucide-react";
import { Modal } from "./ui";
import { StartLink } from "./StartLink";

const examples = [
  ["writing", "Writing & editing", "Launch emails", "#ffead5", "Turn my product notes into a launch email for existing customers. Keep it under 150 words and end with one clear call to action."],
  ["code", "Coding", "TypeScript functions", "#eae4ff", "Write a TypeScript function to group orders by month. Include tests for empty input and orders that cross a year boundary."],
  ["data-analysis", "Data analysis", "Revenue comparisons", "#d8f6e9", "Compare quarterly revenue across regions in this sales table. Rank the regions by growth and explain the biggest change."],
  ["image", "Image generation", "Product photos", "#deefff", "Create a square product photo of a ceramic mug on a cream background. Return a 1024 × 1024 PNG with no lettering."],
  ["translation", "Translation", "Localised guides", "#ffe1e7", "Translate these onboarding instructions into Spanish. Keep the numbered steps and leave our product names in English."],
  ["research", "Research", "Literature reviews", "#e3e8ff", "Compare the three papers in my notes. Summarise their methods, where the findings agree and which questions remain open."],
  ["document-extraction", "Documents", "Invoice extraction", "#fff1c9", "Extract the supplier, invoice number, date, currency and total from each invoice. Flag any missing values."],
  ["audio", "Audio", "Interview transcripts", "#eee3ff", "Transcribe this interview and label each speaker. Add a timestamp every time the speaker changes."],
  ["summarisation", "Summarisation", "Policy summaries", "#dbf6ed", "Summarise this policy brief in under 200 words. List the three most important changes for small businesses."],
] as const;

function CopyBrief({ brief }: { brief: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "error">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(brief);
      setStatus("copied");
    } catch {
      setStatus("error");
    }
  }

  return (
    <>
      <button type="button" className="inline-flex items-center gap-2 py-3 text-sm font-semibold hover:text-accent" onClick={copy}>
        {status === "copied" ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
        <span aria-live="polite">{status === "copied" ? "Copied" : "Copy brief"}</span>
      </button>
      {status === "error" && <p role="status" className="text-sm text-muted">Select the brief above to copy it manually.</p>}
    </>
  );
}

export function CategoryGallery() {
  const rail = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<(typeof examples)[number] | null>(null);

  function move(direction: number) {
    const list = rail.current;
    if (!list) return;
    const end = list.scrollWidth - list.clientWidth;
    const distance = list.clientWidth * 0.85;
    const target = direction > 0 && list.scrollLeft >= end - 1 ? 0
      : direction < 0 && list.scrollLeft <= 1 ? end
      : list.scrollLeft + direction * distance;
    list.scrollTo({ left: target });
  }

  return (
    <section id="categories" className="site-width" aria-labelledby="category-heading">
      <div className="flex items-center justify-between gap-3">
        <h2 id="category-heading">Explore by category</h2>
        <div className="flex gap-2">
          <button onClick={() => move(-1)} className="circle-control" aria-label="Previous categories"><ArrowLeft size={19} /></button>
          <button onClick={() => move(1)} className="circle-control" aria-label="Next categories"><ArrowRight size={19} /></button>
        </div>
      </div>
      <div ref={rail} className="example-rail no-scrollbar">
        {examples.map((item) => {
          const [slug, name, output, color] = item;
          return (
            <button key={slug} className="example-tile" aria-label={name} aria-describedby={`sample-${slug}`} style={{ backgroundColor: color }} onClick={() => setSelected(item)} aria-haspopup="dialog">
              <ArrowUpRight className="absolute right-4 top-4" size={17} aria-hidden />
              <Image src={`/categories/${slug}.webp`} alt="" width={94} height={94} unoptimized />
              <span>{name}<small id={`sample-${slug}`}>{output}</small></span>
            </button>
          );
        })}
      </div>
      <Modal open={!!selected} onClose={() => setSelected(null)} size="sm" ariaLabel="Example task">
        {selected && (
          <div className="p-7">
            <button aria-label="Close example" className="circle-control absolute right-5 top-5" onClick={() => setSelected(null)}><X size={18} /></button>
            <Image className="example-art" src={`/categories/${selected[0]}.webp`} alt="" width={76} height={76} unoptimized />
            <p className="mt-5 text-sm font-medium text-muted">Example task</p>
            <h3 className="mt-1 text-2xl font-bold tracking-tight">{selected[1]}</h3>
            <p className="my-5 leading-relaxed text-muted">{selected[4]}</p>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <StartLink className="hero-button orange-button" intent="post-task">Post a task <ArrowRight size={18} aria-hidden /></StartLink>
              <CopyBrief brief={selected[4]} />
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}
