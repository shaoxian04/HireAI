import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { server, ok } from "./msw/handlers";
import { AuthProvider } from "@/lib/auth";
import ClientTasksPage from "@/app/client/tasks/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/client/tasks",
}));

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  localStorage.clear();
});
afterAll(() => server.close());

function renderClientTasks() {
  localStorage.setItem("hireai.token", "t");
  localStorage.setItem("hireai.auth", JSON.stringify({ userId: "u-1", role: "CLIENT" }));
  return render(
    <AuthProvider>
      <ClientTasksPage />
    </AuthProvider>,
  );
}

describe("client tasks console", () => {
  it("renders the wallet treasury with available balance", async () => {
    renderClientTasks();
    // Multiple "available" labels exist (label + ratio bar legend) — use getAllByText
    expect((await screen.findAllByText(/available/i))[0]).toBeInTheDocument();
    // Available balance from MSW: 950
    expect(await screen.findByText("950")).toBeInTheDocument();
  });

  it("lists the seeded task with its title and status", async () => {
    renderClientTasks();
    expect(await screen.findByText("Summarise Q2 report")).toBeInTheDocument();
    expect(await screen.findByText("Executing")).toBeInTheDocument();
  });

  it("combines a title search with status and clears both together", async () => {
    const user = userEvent.setup();
    renderClientTasks();
    const search = await screen.findByRole("searchbox", {name: "Search tasks"});
    await user.type(search, "q2");
    await user.selectOptions(screen.getByLabelText("Filter tasks"), "active");
    expect(screen.getByText("Summarise Q2 report")).toBeVisible();
    await user.selectOptions(screen.getByLabelText("Filter tasks"), "closed");
    expect(screen.queryByText("Summarise Q2 report")).toBeNull();
    await user.click(screen.getByRole("button", {name:"Clear filters"}));
    expect(screen.getByText("Summarise Q2 report")).toBeVisible();
    expect(search).toHaveValue("");
  });

  it("shows a link to submit a new task", async () => {
    renderClientTasks();
    await screen.findByRole("heading", { name: /my tasks/i });
    expect(screen.getByRole("link", { name: /submit task/i })).toHaveAttribute(
      "href",
      "/client/tasks/new",
    );
  });

  it("clears and retypes the top-up amount without a stray leading zero, then submits the typed value", async () => {
    let capturedBody: Record<string, unknown> | null = null;
    server.use(
      http.post("*/api/wallet/topup", async ({ request }) => {
        capturedBody = (await request.json()) as Record<string, unknown>;
        return ok({ availableBalance: 1025, escrowBalance: 50 });
      }),
    );
    renderClientTasks();
    const topupInput = (await screen.findByLabelText(/add credits to your wallet/i)) as HTMLInputElement;
    expect(topupInput.value).toBe("50");
    await userEvent.clear(topupInput);
    expect(topupInput.value).toBe("");
    await userEvent.type(topupInput, "75");
    expect(topupInput.value).toBe("75");
    await userEvent.click(screen.getByRole("button", { name: /add/i }));
    await waitFor(() => expect(capturedBody).not.toBeNull());
    expect(capturedBody!.amount).toBe(75);
  });

  it("displays fractional credits and confirms the balance returned after top-up", async () => {
    server.use(http.post("*/api/wallet/topup", () => ok({ availableBalance: 1000.25, escrowBalance: 0 })));
    renderClientTasks();
    await screen.findByText("950");
    await userEvent.click(screen.getByRole("button", { name: "Add credits" }));
    expect(await screen.findByText("Credits added. 1000.25 cr available.")).toBeVisible();
    expect(screen.getAllByText("1000.25")).toHaveLength(2);
  });

  it("shows a validation error instead of submitting 0 when top-up is cleared and left empty", async () => {
    renderClientTasks();
    const topupInput = (await screen.findByLabelText(/add credits to your wallet/i)) as HTMLInputElement;
    await userEvent.clear(topupInput);
    await userEvent.click(screen.getByRole("button", { name: /add/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/credits to add/i);
  });
});
