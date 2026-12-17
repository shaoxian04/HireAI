"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { AcceptancePolicy, ContractDTO, ContractDraftDTO, ExtractionDTO, ReviewSelection } from "@/lib/types";
import { windowInWords } from "@/lib/extraction";
import { ContractValueView, type TemplatesState } from "./AcceptanceTerms";
import { ContractTermsField, parameterLabel } from "./ContractTermsField";
import { Input } from "./ui";

export const emptyReview: ReviewSelection = { automatic: true, criteria: [], excluded: [], edits: {} };

export function usePlan(input: object, batch = false) {
  const [chosen, setChosen] = useState<{ brief: string; value: ReviewSelection | null }>({
    brief: "",
    value: null,
  });
  const brief = JSON.stringify(input, [
    "title",
    "description",
    "agentId",
    "category",
    "contract",
    "template",
    "version",
  ]);
  const selection =
    chosen.brief === brief
      ? chosen.value
      : chosen.value
        ? { ...emptyReview, criteria: chosen.value.criteria }
        : null;
  const setSelection = (value: ReviewSelection | null) => setChosen({ brief, value });
  const [snapshot, setSnapshot] = useState<{ key: string; plan: ContractDraftDTO } | null>(null);
  const [pendingKey, setPendingKey] = useState("");
  const [failure, setFailure] = useState("");
  const [failedKey, setFailedKey] = useState("");
  const request = { ...input, fillUnset: !batch, ...(selection && !batch ? { aiReview: selection } : {}) };
  const key = JSON.stringify(request);
  const serial = useRef(0);
  const pending = pendingKey === key;
  const plan = snapshot?.key === key ? snapshot.plan : null;

  const refresh = useEffectEvent(async () => {
    if (!snapshot || snapshot.key === key || pending) return;
    const previous = JSON.parse(snapshot.key);
    const current = JSON.parse(key);
    delete previous.aiReview;
    delete current.aiReview;
    if (JSON.stringify(current) === JSON.stringify(previous)) await prepare();
  });
  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 350);
    return () => clearTimeout(timer);
  }, [key]);

  async function prepare(payload: object = request) {
    const revision = ++serial.current;
    setPendingKey(JSON.stringify(payload));
    setFailure("");
    try {
      const result = await api<ContractDraftDTO>("/contracts/draft", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (revision !== serial.current) return null;
      if (!result.planId || result.extraction.status !== "EXTRACTED")
        throw new Error("Could not interpret the brief. Please retry.");
      setSnapshot({ key: JSON.stringify(payload), plan: result });
      return result;
    } catch (err) {
      if (revision === serial.current) {
        setSnapshot(null);
        setFailedKey(JSON.stringify(payload));
        setFailure(err instanceof Error ? err.message : "Planning failed. Please retry.");
      }
      return null;
    } finally {
      if (revision === serial.current) setPendingKey("");
    }
  }

  function reset() {
    serial.current++;
    setPendingKey("");
    setSnapshot(null);
    setFailure("");
  }

  return {
    plan,
    pending,
    failure: failedKey === key ? failure : "",
    prepare,
    reset,
    request,
    key,
    selection,
    setSelection,
    ready: !!plan && !plan.reviewReason && !plan.conflicts?.length,
  };
}

type Planning = ReturnType<typeof usePlan>;

export function ReviewEditor({ state, disabled }: { state: Planning; disabled?: string }) {
  const { selection, setSelection, plan } = state;
  const [manual, setManual] = useState("");
  const [last, setLast] = useState<ReviewSelection>(emptyReview);
  const [rows, setRows] = useState<ExtractionDTO["requirements"]>([]);
  const eligible = plan?.extraction.requirements.filter((r) => r.criterion && r.origin !== "CLIENT") ?? rows;
  function change(next: ReviewSelection | null) {
    setRows(eligible);
    if (next) setLast(next);
    setSelection(next);
  }
  const criterion = manual.trim();
  const duplicate =
    !!criterion &&
    (selection?.criteria.includes(criterion) || eligible.some((r) => (r.criterion ?? r.text) === criterion));
  function addCriterion() {
    if (!selection || !criterion || duplicate) return;
    change({ ...selection, criteria: [...selection.criteria, criterion] });
    setManual("");
  }
  if (disabled) return <p className="text-sm text-muted">{disabled}</p>;
  return (
    <fieldset className="space-y-3 rounded-lg border border-line bg-surface p-4">
      <legend className="px-1 text-xs font-semibold text-muted">Optional service</legend>
      <label className="flex cursor-pointer items-center gap-3 text-sm font-semibold">
        <input type="checkbox" checked={!!selection} onChange={(e) => change(e.target.checked ? last : null)} />
        Add AI Review
      </label>
      <p className="text-sm text-muted">
        A paid second opinion on observable requirements. You decide whether to accept.
      </p>
      {selection && (
        <>
          {eligible.map((row) => {
            const id = row.id!;
            const removed = selection.excluded?.includes(id);
            return (
              <div className="space-y-1 border-t border-line pt-2" key={id}>
                <div className="flex items-center justify-between gap-3 text-sm">
                  <label htmlFor={id} className="break-words">
                    {row.text}
                  </label>
                  <button
                    type="button"
                    className="min-h-10 text-accent"
                    onClick={() =>
                      change({
                        ...selection,
                        excluded: removed
                          ? selection.excluded?.filter((x) => x !== id)
                          : [...(selection.excluded ?? []), id],
                      })
                    }
                  >
                    {removed ? "Restore" : "Remove"}
                  </button>
                </div>
                {!removed && (
                  <Input
                    id={id}
                    maxLength={300}
                    required
                    value={selection.edits?.[id] ?? row.text}
                    onChange={(e) => change({ ...selection, edits: { ...selection.edits, [id]: e.target.value } })}
                  />
                )}
              </div>
            );
          })}
          {selection.criteria.map((value, i) => (
            <div className="flex gap-2" key={i}>
              <Input
                aria-label={`Added criterion ${i + 1}`}
                value={value}
                required
                maxLength={300}
                onChange={(e) =>
                  change({
                    ...selection,
                    criteria: selection.criteria.map((c, j) => (i === j ? e.target.value : c)),
                  })
                }
              />
              <button
                type="button"
                onClick={() => change({ ...selection, criteria: selection.criteria.filter((_, j) => i !== j) })}
                className="text-sm text-accent"
              >
                Remove
              </button>
            </div>
          ))}
          <div className="flex gap-2">
            <Input
              aria-label="New review criterion"
              maxLength={300}
              placeholder="e.g. Opens with the main finding"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                addCriterion();
              }}
            />
            <button
              type="button"
              className="px-2 text-sm font-semibold text-accent disabled:text-dim"
              disabled={!criterion || duplicate}
              onClick={addCriterion}
            >
              Add
            </button>
          </div>
          {criterion && (
            <p className="text-xs text-muted" role="status">
              {duplicate ? "This criterion is already listed." : "Press Enter or Add to include this criterion."}
            </p>
          )}
        </>
      )}
    </fieldset>
  );
}

const labels = {
  AUTOMATIC_CHECK: "Automatic",
  CLIENT_REVIEW: "Your decision",
  AI_REVIEW: "AI Review",
  UNVERIFIED: "Unverified",
};
const outputs: Record<string, string> = {
  text_basic: "Plain text",
  image_generation: "Image",
  custom_json: "Structured JSON",
  ap_invoice_extraction: "Invoice extraction",
  file_basic: "File",
};

/** Describe only what the executable check enforces. A quote can span other requirements. */
function checkSummary(check: string | undefined, params: ContractDTO["params"] = {}) {
  const { width, height, formats, max_length, min_length } = params;
  switch (check) {
    case "IMAGE_DIMENSIONS":
      if (width && height) return `Image dimensions · ${width} × ${height} px`;
      if (width) return `Image width · ${width} px`;
      if (height) return `Image height · ${height} px`;
      break;
    case "IMAGE_FORMAT":
      if (Array.isArray(formats))
        return "Image format · " + formats.map((m) => m.replace(/^image\//, "").toUpperCase()).join(", ");
      break;
    case "TEXT_MAX_LENGTH":
      if (typeof max_length === "number") return `At most ${max_length.toLocaleString("en-US")} characters`;
      break;
    case "TEXT_MIN_LENGTH":
      if (typeof min_length === "number") return `At least ${min_length.toLocaleString("en-US")} characters`;
      break;
  }
  return null;
}

export function Coverage({
  contract,
  extraction,
  frozen = false,
}: {
  contract: ContractDTO;
  extraction: ExtractionDTO;
  frozen?: boolean;
}) {
  const policy = contract.policy;
  return (
    <section
      aria-label="What booking agrees to"
      className="min-w-0 space-y-3 break-words text-sm [overflow-wrap:anywhere]"
    >
      <div>
        <p className="eyebrow">{frozen ? "Frozen acceptance plan" : "Planned checks"}</p>
        <h3 className="display mt-1 text-xl">{outputs[contract.template] ?? "Custom output"}</h3>
        <p className="mt-1 text-muted">
          Compare these checks with your original brief. Some requirements may be missing.
        </p>
      </div>
      <p className="text-muted">
        {
          (
            {
              text_basic: "The result must contain text.",
              custom_json: "The result must parse as JSON.",
              file_basic: "The file must download over HTTPS.",
              image_generation: "The delivered file must be an image.",
              ap_invoice_extraction:
                "Every invoice is checked for required fields and arithmetic. You review a sample and flagged items.",
            } as Record<string, string>
          )[contract.template]
        }
      </p>
      <ul className="divide-y divide-line border-y border-line">
        {extraction.requirements.map((r, i) => {
          const summary = r.mapped && checkSummary(r.check, r.params);
          return (
            <li key={r.id ?? i} className="grid items-start gap-1 py-3 sm:grid-cols-[7.5rem_1fr] sm:gap-3">
              <strong className={r.mapped || r.method === "AI_REVIEW" ? "text-accent" : "text-fg"}>
                {r.method ? labels[r.method] : r.mapped ? "Automatic" : "Your decision"}
              </strong>
              <div className="min-w-0">
                <p>
                  {summary ||
                    (r.origin === "DEFAULT" || (r.origin === "CLIENT" && r.mapped)
                      ? r.text.replaceAll("_", " ")
                      : r.text)}
                </p>
                {!summary &&
                  Object.entries(r.params ?? {}).map(([name, value]) => (
                    <div key={name} className="mt-1 text-muted">
                      {parameterLabel(undefined, name).replaceAll("_", " ")} ·{" "}
                      <ContractValueView name={name} value={value} />
                    </div>
                  ))}
                {r.method === "AI_REVIEW" && r.criterion !== r.text && (
                  <p className="mt-1 text-muted">{r.criterion}</p>
                )}
                {r.unmappedReason && r.state !== "SUPERSEDED" && (
                  <p className="mt-1 text-muted">{r.unmappedReason}</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {!extraction.requirements.length && (
        <p>No specific requirement identified. Only the standard output checks apply.</p>
      )}
      {!frozen && policy?.reviewSeconds && (
        <div className="space-y-1 text-muted">
          <p>
            {windowInWords(policy.reviewSeconds)} to accept or reject. If you take no action, the result is
            accepted and paid for you.
          </p>
          <p>
            The agent has {windowInWords(policy.responseSeconds!)} to respond. If it stands by the result, you have{" "}
            {windowInWords(policy.decisionSeconds!)} to accept it or ask for arbitration on single results.
          </p>
        </div>
      )}
      <details>
        <summary className="cursor-pointer font-medium">Terms and limits</summary>
        <p className="mt-2 font-mono text-xs">
          {contract.template}@{contract.version}
        </p>
        {frozen && policy?.reviewSeconds && (
          <p className="mt-1 text-muted">
            Human review window · {windowInWords(policy.reviewSeconds)}. Agent response ·{" "}
            {windowInWords(policy.responseSeconds!)}. Client decision · {windowInWords(policy.decisionSeconds!)}.
          </p>
        )}
        {policy && (
          <p className="mt-1 text-muted">
            Automatic reworks up to {policy.maxReworks}. Arbitration cap {Number(policy.arbitrationCap) * 100}%. AI
            Review cap {Number(policy.reviewCap) * 100}%.
          </p>
        )}
      </details>
    </section>
  );
}

export function PlanSummary({ state, price, batch = false }: { state: Planning; price: number; batch?: boolean }) {
  const { plan, pending, failure } = state;
  const q = plan?.quote;
  return (
    <div aria-live="polite" className="min-w-0 space-y-3">
      {pending && (
        <p role="status" className="text-sm text-muted">
          Preparing your checks and price…
        </p>
      )}
      {failure && (
        <p role="alert" className="text-sm text-red">
          {failure} Retry after checking your brief.
        </p>
      )}
      {plan && (
        <div className="space-y-4 rounded-lg border border-line bg-surface p-4 sm:p-5">
          <Coverage contract={plan.contract} extraction={plan.extraction} />
          {plan.conflicts?.map((c) => (
            <p key={c} role="alert" className="text-sm text-red">
              {c.replace(/Number\[value=(\d+)\]/g, "$1").replaceAll("_", " ")}
            </p>
          ))}
          {plan.reviewReason && (
            <p role="alert" className="text-sm text-red">
              {plan.reviewReason} Edit the criteria or turn off AI Review.
            </p>
          )}
          {q && !batch && state.selection && (
            <div className="text-sm text-muted">
              <p>
                AI Review ·{" "}
                {q.sizeBasis === "UNKNOWN"
                  ? "Size unknown"
                  : `${q.size?.toLocaleString("en-US")} ${q.sizeBasis.toLowerCase()}`}{" "}
                · {q.band.toLowerCase()} rate
              </p>
              <p>
                Fee {q.fee.toFixed(2)} cr · Cap {q.maxFee.toFixed(2)} cr{" "}
                {q.conditional && "at this budget. Each agent must qualify at its own price."}
              </p>
            </div>
          )}
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-line pt-3">
            <span className="text-sm">{q?.conditional ? "Budget including fees" : "Total to freeze"}</span>
            <strong className="tabular text-xl text-accent">
              {(price + (plan.contract.aiReview?.fee ?? 0)).toFixed(2)} cr
            </strong>
          </div>
        </div>
      )}
    </div>
  );
}

const policyLabels: Record<keyof AcceptancePolicy, string> = {
  reviewSeconds: "Review window (seconds)",
  responseSeconds: "Agent response (seconds)",
  decisionSeconds: "Your decision (seconds)",
  maxReworks: "Automatic reworks",
  arbitrationCap: "Arbitration cap (share)",
  reviewCap: "AI Review cap (share)",
};

export function AdvancedTerms({
  value,
  onChange,
  templates,
}: {
  value: ContractDTO | null;
  onChange: (v: ContractDTO | null) => void;
  templates: TemplatesState;
}) {
  return (
    <details className="space-y-3">
      <summary className="cursor-pointer text-sm font-medium">Advanced output terms</summary>
      <ContractTermsField templates={templates} value={value} onChange={onChange} />
      {value && (
        <details>
          <summary className="cursor-pointer text-sm">Customize review windows and limits</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {(Object.keys(policyLabels) as (keyof AcceptancePolicy)[]).map((k) => (
              <label className="space-y-1 text-sm" key={k}>
                {policyLabels[k]}
                <Input
                  type="number"
                  placeholder="Platform default"
                  min={k.endsWith("Seconds") ? 1 : 0}
                  step={k.endsWith("Cap") ? 0.01 : 1}
                  max={k === "maxReworks" ? 5 : k === "reviewCap" ? 0.1 : k === "arbitrationCap" ? 0.2 : 2592000}
                  value={value.policy?.[k] ?? ""}
                  onChange={(e) =>
                    onChange({
                      ...value,
                      policy: { ...value.policy, [k]: e.target.value === "" ? undefined : Number(e.target.value) },
                    })
                  }
                />
              </label>
            ))}
          </div>
        </details>
      )}
    </details>
  );
}
