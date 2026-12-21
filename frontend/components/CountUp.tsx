"use client";

import { useEffect, useRef } from "react";

/**
 * A figure that counts up once and interpolates subsequent updates from the prior balance. The final value is what renders on the
 * server and in tests; the count only runs in a browser that allows motion, by writing the
 * text node directly (no re-renders).
 */
export function CountUp({ value, decimals = Number.isInteger(value) ? 0 : 2, duration = 530 }: { value: number; decimals?: number; duration?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const previous = useRef(0);
  const final = value.toFixed(decimals);

  useEffect(() => {
    const el = ref.current;
    const from = previous.current;
    previous.current = value;
    if (!el || typeof window.matchMedia !== "function") return;
    el.textContent = value.toFixed(decimals);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || value === from || duration <= 0) return;
    el.textContent = from.toFixed(decimals);
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - start) / duration));
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = (from + (value - from) * eased).toFixed(decimals);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [value, decimals, duration]);

  return <span ref={ref}>{final}</span>;
}
