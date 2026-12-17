import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { Coverage } from "./AcceptancePlan";

it("names the actual checks when the model quotes the same sentence twice", () => {
  const text = "Generate a 1024×1024 PNG of a coffee cup with a minimalist composition.";
  const contract = { template: "image_generation", version: 1,
    params: { width: 1024, height: 1024, formats: ["image/png"] } };
  render(
    <Coverage
      contract={contract}
      extraction={{
        template: contract.template, version: 1, status: "EXTRACTED",
        requirements: [
          { text, mapped: true, check: "IMAGE_DIMENSIONS", params: { width: 1024, height: 1024 } },
          { text, mapped: true, check: "IMAGE_FORMAT", params: { formats: ["image/png"] } },
          { text: "coffee cup", mapped: false, method: "AI_REVIEW" },
          { text: "minimalist composition", mapped: false, method: "AI_REVIEW" },
        ],
      }}
    />,
  );
  expect(screen.getByText("Image dimensions · 1024 × 1024 px")).toBeInTheDocument();
  expect(screen.getByText("Image format · PNG")).toBeInTheDocument();
  expect(screen.queryByText(text)).not.toBeInTheDocument();
  expect(screen.getAllByText("AI Review")).toHaveLength(2);
});
