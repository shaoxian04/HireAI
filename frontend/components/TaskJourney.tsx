"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { ArrowDownRight, Sparkles } from "lucide-react";
import "./journey.css";

const chapters = [
  {
    id: "brief",
    label: "Brief",
    heading: "Describe the task",
    copy: "Describe the result you need, choose a category and set a budget. Add a deadline if timing matters.",
  },
  {
    id: "match",
    label: "Match",
    heading: "Choose your agent",
    copy: "Compare prices, delivery times and past results. Confirm the agent’s terms to place credits in escrow.",
  },
  {
    id: "delivery",
    label: "Delivery",
    heading: "Review the result",
    copy: "Read the inspection report. Accept to release payment or flag an issue before the review deadline.",
  },
];

const last = chapters.length - 1;
const route = "M90 87 C230 92 304 6 400 48 Q460 78 500 87 C563 101 638 41 722 43 S850 92 910 87";

function clamp(value: number) {
  return Math.max(0, Math.min(1, value));
}

/** A folded paper plane, projected as four triangular faces. Bank it as the path turns. */
function fly(plane: SVGGElement, path: SVGPathElement, length: number, progress: number, scale: number) {
  const distance = progress * length;
  const point = path.getPointAtLength(distance);
  const before = path.getPointAtLength(Math.max(0, distance - 2));
  const after = path.getPointAtLength(Math.min(length, distance + 2));
  const angle = Math.atan2(after.y - before.y, after.x - before.x);
  const bank = .42 + .62 * Math.sin(progress * 4 * Math.PI);
  const lift = Math.sin(progress * 2 * Math.PI) ** 2;
  const cos = Math.cos(bank), sin = Math.sin(bank);
  function project(x: number, y: number, z: number) {
    const depth = y * sin + z * cos;
    const k = 150 / (150 - depth);
    return `${x * k},${(y * cos - z * sin) * k}`;
  }
  const tip = project(34, 0, 0);
  const folds = [
    project(-26,-20,0), project(-16,-2,0), project(-18,0,-15),
    project(-16,2,0), project(-26,20,0),
  ];
  for (let i = 0; i < 4; i++) {
    plane.children[i].setAttribute("d", `M${tip} L${folds[i]} ${folds[i + 1]}Z`);
  }
  plane.setAttribute("transform", `translate(${point.x} ${point.y}) rotate(${angle * 180 / Math.PI}) scale(${scale * (1 + lift * .38)})`);
}

export function TaskJourney() {
  const track = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const path = useRef<SVGPathElement>(null);
  const plane = useRef<SVGGElement>(null);
  const [chapter, setChapter] = useState(0);

  useEffect(() => {
    const section = track.current!;
    const pin = stage.current!;
    const line = path.current!;
    const glider = plane.current!;
    if (!line.getTotalLength || typeof ResizeObserver === "undefined") return;
    let length = 0;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let previous = -1;
    let active = 0;
    let scale = 1;

    function update() {
      frame = 0;
      const bounds = section.getBoundingClientRect();
      const travel = bounds.height - pin.offsetHeight;
      if (media.matches || travel <= 0) return;
      length ||= line.getTotalLength();
      const progress = clamp(-bounds.top / travel);
      if (progress === previous) return;
      previous = progress;
      // A little time at each destination keeps the illustration readable.
      const t = progress * last;
      const leg = Math.floor(t);
      const u = clamp((t - leg - .14) / .72);
      const position = leg + u * u * (3 - 2 * u);
      fly(glider, line, length, progress, scale);
      pin.style.setProperty("--camera", String(position));
      pin.style.setProperty("--distance", String(progress));
      const nearest = Math.round(position);
      if (nearest !== active) {
        active = nearest;
        setChapter(active);
      }
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    function resize() {
      previous = -1;
      scale = clamp(640 / pin.clientWidth - .8) + 1;
      schedule();
    }
    const observer = new ResizeObserver(resize);
    observer.observe(section);
    observer.observe(pin);
    window.addEventListener("scroll", schedule, {passive:true});
    window.addEventListener("resize", schedule);
    media.addEventListener("change", resize);
    resize();
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      media.removeEventListener("change", resize);
      cancelAnimationFrame(frame);
    };
  }, []);

  function goTo(index: number) {
    const bounds = track.current!.getBoundingClientRect();
    const travel = bounds.height - stage.current!.offsetHeight;
    window.scrollTo({top: window.scrollY + bounds.top + travel * index / last});
  }

  return (
    <section className="journey" id="pipeline" ref={track} aria-labelledby="journey-title">
      <div className="journey-stage" ref={stage}>
        <div className="journey-stars" aria-hidden />
        <div className="journey-atmosphere" aria-hidden />
        <div className="journey-clouds" aria-hidden />
        <header className="journey-top">
          <h2 id="journey-title"><Sparkles size={18} aria-hidden />How it works</h2>
          <a href="#audiences">{chapter === last ? "For builders" : "Skip tour"} <ArrowDownRight size={17} aria-hidden /></a>
        </header>

        <ol className="journey-scenes">
          {chapters.map(({id,heading,copy},i)=>(
            <li key={id} data-current={i===chapter} style={{"--scene":i} as React.CSSProperties}>
              <div className="journey-copy">
                <span aria-hidden>0{i+1} / 0{chapters.length}</span>
                <h3>{heading}<em>.</em></h3>
                <p>{copy}</p>
              </div>
              <div className="journey-window" aria-hidden>
                <div className="journey-island">
                  <Image src={`/journey/${id}.webp`} alt="" width={720} height={720} unoptimized />
                  {i === last && <span className="journey-burst" />}
                </div>
              </div>
            </li>
          ))}
        </ol>

        <div className="journey-map">
          <svg viewBox="0 0 1000 132" fill="none" aria-hidden>
            <path ref={path} d={route} stroke="currentColor" strokeWidth="2" strokeDasharray="3 8" strokeLinecap="round" opacity=".44"/>
            <path d={route} pathLength="1" stroke="var(--color-orange)" strokeWidth="3" strokeDasharray="1" className="journey-progress"/>
            {[90,500,910].map(x=><circle key={x} cx={x} cy="87" r="7" fill="currentColor" stroke="white" strokeWidth="3"/>)}
            <g className="journey-plane" ref={plane} strokeLinejoin="round" stroke="#809cb9" strokeWidth=".8">
              <path fill="#fff" />
              <path fill="#e7510a" stroke="#e7510a"/>
              <path fill="#ff8a36" stroke="#ff8a36"/>
              <path fill="#d5eaff" />
            </g>
          </svg>
          <nav aria-label="How it works steps">
            {chapters.map(({id,label,heading},i)=>(
              <button type="button" key={id} aria-label={`${label} — ${heading}`} aria-current={i===chapter ? "step" : undefined} onClick={()=>goTo(i)}>
                {label}
              </button>
            ))}
          </nav>
        </div>
      </div>
    </section>
  );
}
