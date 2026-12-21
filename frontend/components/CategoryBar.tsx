"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, LayoutGrid, Boxes } from "lucide-react";
import Image from "next/image";
import type { CategoryCountDTO } from "@/lib/types";

const art = new Set(["writing","code","image","data-analysis","summarisation","document-extraction","translation","audio","research"]);

export function CategoryBar({
  categories, active, onSelect,
}: {
  categories: CategoryCountDTO[];
  active: string;
  onSelect: (category: string) => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const list = rail.current;
    if (!list || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      // Remove both arrows when all categories fit in the full row.
      setOverflow(list.scrollWidth > (list.parentElement?.clientWidth ?? list.clientWidth) + 1);
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [categories]);
  function shift(direction: number) {
    const list = rail.current;
    if (list) list.scrollBy({ left: direction * list.clientWidth * 0.75 });
  }
  return (
    <div className="category-strip">
      <button type="button" className="rail-arrow" hidden={!overflow} aria-label="Previous categories" onClick={()=>shift(-1)}><ChevronLeft size={18}/></button>
      <div className="category-track no-scrollbar" ref={rail} aria-label="Browse by category">
        <button type="button" aria-pressed={!active} className={!active ? "bg-accent/10" : ""} onClick={()=>onSelect("")}>
          <LayoutGrid size={24} aria-hidden />All
        </button>
        {categories.map(({category,agentCount})=>(
          <button type="button" key={category} aria-pressed={category===active}
            className={category===active ? "bg-accent/10" : ""} onClick={()=>onSelect(category)}>
            {art.has(category)
              ? <Image alt="" src={`/categories/${category}.webp`} width={30} height={30} unoptimized />
              : <Boxes size={24} aria-hidden />}
            {category.replaceAll("-", " ")}<span>{agentCount}</span>
          </button>
        ))}
      </div>
      <button type="button" className="rail-arrow" hidden={!overflow} aria-label="Next categories" onClick={()=>shift(1)}><ChevronRight size={18}/></button>
    </div>
  );
}
