import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BookingExample } from "./BookingExample";

describe("Public booking example", () => {
  it("keeps the automatic length check separate from the client's factual review", async () => {
    const user = userEvent.setup();
    render(<BookingExample />);

    const toggle = screen.getByRole("switch", { name: "Show a factual error" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("59 of 100 characters")).toBeVisible();
    expect(screen.getByText("Both figures match")).toBeVisible();
    expect(screen.getByText(/builder earns 8.50 credits/)).toBeVisible();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("60 of 100 characters")).toBeVisible();
    expect(screen.getByText("18% should be 8%")).toBeVisible();
    expect(screen.getByText(/credits stay in escrow/)).toBeVisible();

    await user.keyboard(" ");
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("Both figures match")).toBeVisible();
  });
});
