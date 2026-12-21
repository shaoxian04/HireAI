import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthProvider } from "@/lib/auth";
import { CategoryGallery } from "./CategoryGallery";

describe("Category examples", () => {
  it("lets visitors copy a brief, start registration and dismiss the example with Escape", async () => {
    const user = userEvent.setup();
    render(<AuthProvider><CategoryGallery /></AuthProvider>);

    const category = screen.getByRole("button", { name: "Data analysis" });
    expect(category).toHaveAccessibleDescription("Revenue comparisons");
    await user.click(category);
    const dialog = within(screen.getByRole("dialog", { name: "Example task" }));
    expect(dialog.getByRole("link", { name: "Post a task" })).toHaveAttribute("href", "/register");
    await user.tab({ shift: true });
    const copy = dialog.getByRole("button", { name: "Copy brief" });
    expect(copy).toHaveFocus();
    await user.click(copy);
    expect(await navigator.clipboard.readText()).toBe(dialog.getByText(/Compare quarterly revenue/).textContent);

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(category).toHaveFocus();
  });
});
