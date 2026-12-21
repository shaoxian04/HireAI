import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TaskJourney } from "./TaskJourney";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Task journey", () => {
  it("renders the full explanation without animation APIs", () => {
    render(<TaskJourney />);
    expect(screen.getAllByRole("heading", {level:3})).toHaveLength(3);
    expect(screen.getByRole("link", {name:"Skip tour"})).toHaveAttribute("href", "#audiences");
  });

  it("tracks the nearest step in both directions and lets a visitor jump to delivery", async () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.stubGlobal("matchMedia", () => ({matches:false, addEventListener() {}, removeEventListener() {}}));
    const scroll = vi.spyOn(window,"scrollTo").mockImplementation(() => {});
    const length = Object.getOwnPropertyDescriptor(SVGElement.prototype, "getTotalLength");
    const point = Object.getOwnPropertyDescriptor(SVGElement.prototype, "getPointAtLength");
    Object.defineProperties(SVGElement.prototype, {
      getTotalLength: {configurable:true, value:() => 100},
      getPointAtLength: {configurable:true, value:(x:number) => ({x, y:0})},
    });
    try {
      render(<TaskJourney />);
      const section = screen.getByRole("region", {name:"How it works"});
      let top = 0;
      vi.spyOn(section, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top, 1000, 2000));
      Object.defineProperty(section.firstElementChild, "offsetHeight", {value:800});
      const jump = screen.getByRole("button", {name:/^Delivery/});
      fireEvent.click(jump);
      expect(scroll).toHaveBeenCalledWith({top:1200});
      for (const [offset,label] of [[1200,"Delivery"],[600,"Match"],[0,"Brief"]] as const) {
        top = -offset;
        fireEvent.scroll(window);
        await waitFor(() => expect(screen.getByRole("button", {name:new RegExp("^"+label)})).toHaveAttribute("aria-current","step"));
      }
    } finally {
      if (length) Object.defineProperty(SVGElement.prototype,"getTotalLength",length);
      else Reflect.deleteProperty(SVGElement.prototype,"getTotalLength");
      if (point) Object.defineProperty(SVGElement.prototype,"getPointAtLength",point);
      else Reflect.deleteProperty(SVGElement.prototype,"getPointAtLength");
    }
  });
});
