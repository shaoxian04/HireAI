"use client";

import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { errorFor, toFormError, useFocusOnFieldError, validateForm, type FormError } from "@/lib/formErrors";

const TASK_FIELDS = { title: "Title", description: "Description", budget: "Budget", deadlineSeconds: "Deadline" };
import { RoleGuard } from "@/components/RoleGuard";
import { AppShell } from "@/components/AppShell";
import { VersionFallbackNotice } from "@/components/VersionFallbackNotice";
import { Monogram } from "@/components/AgentCard";
import { ShortlistPanel } from "@/components/ShortlistPanel";
import { CategoryCombobox } from "@/components/CategoryCombobox";
import { parameterLabel, withoutParameter } from "@/components/ContractTermsField";
import { refOf, useTemplates } from "@/components/AcceptanceTerms";
import { fetchMatchPreview } from "@/lib/rebook";
import { AdvancedTerms, PlanSummary, ReviewEditor, usePlan } from "@/components/AcceptancePlan";
import { DEADLINE_UNITS, toDeadlineSeconds, type DeadlineUnit } from "@/lib/deadline";
import type {
  AgentOptionDTO,
  ContractDTO,
  ContractDraftDTO,
  DirectBookRequest,
  MatchPreviewDTO,
  TaskDTO,
  WalletDTO,
} from "@/lib/types";
import {
  directBookSignature,
  useIdempotencyKey,
} from "@/lib/useIdempotencyKey";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { useBookingAttempt } from "@/components/BookingRecovery";
import { FilePenLine, SlidersHorizontal, ArrowRight, CircleCheck } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";

const DRAFT_KEY = "hireai.taskDraft";

interface Draft {
  title: string;
  description: string;
  category: string;
  budget: string;
  deadline?: string;
  deadlineUnit?: DeadlineUnit;
  contract?: ContractDTO | null;
}

function SubmitTask() {
  const router = useRouter();
  const attempt = useBookingAttempt();
  // "Choose another agent" on a failed task opens this page with ?rebook=<taskId> (#79).
  const rebookId = useSearchParams().get("rebook");
  const [rebook, setRebook] = useState<RebookState>(rebookId ? { kind: "loading" } : { kind: "none" });
  const excluded = rebook.kind === "ready" && rebook.agentId ? [rebook.agentId] : [];
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [budget, setBudget] = useState("30");
  const [deadline, setDeadline] = useState("");
  const [deadlineUnit, setDeadlineUnit] = useState<DeadlineUnit>("hours");
  const deadlineSeconds = toDeadlineSeconds(deadline, deadlineUnit);
  // The output terms the shortlist must accept and the booking freezes (#91); null enables inference.
  const [contract, setContract] = useState<ContractDTO | null>(null);
  const templates = useTemplates(true);
  const [dropped, setDropped] = useState<string[]>([]);
  const base = { title, description, category, budget: Number(budget),
    ...(typeof deadlineSeconds === "number" ? { deadlineSeconds } : {}),
    ...(contract ? { contract } : {}), ...(dropped.length ? { removed: dropped } : {}) };
  const planning = usePlan(base);
  const terms = planning.plan?.contract;
  const [bound, setBound] = useState<ContractDraftDTO | null>(null);
  const [previewKey, setPreviewKey] = useState("");
  const sequence = useRef(0);
  const confirmation = useRef<HTMLDivElement>(null);
  const contractTemplate =
    terms && templates.status === "ready" ? templates.byRef.get(refOf(terms.template, terms.version)) : undefined;
  const [preview, setPreview] = useState<MatchPreviewDTO | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [selected, setSelected] = useState<AgentOptionDTO | null>(null);
  const [error, setError] = useState<FormError | null>(null);
  const [available, setAvailable] = useState<number | null>(null);
  // A field error clears the moment that field (or any other) is edited, so it never goes stale.
  const clearFieldError = () => setError((er) => (er?.field ? null : er));
  const [loading, setLoading] = useState(false);
  const [phase, setPhase] = useState<"reading" | "searching">("searching");
  useFocusOnFieldError(error, { deadlineSeconds: "deadline" });
  const firstPersist = useRef(true);
  const [draftStatus, setDraftStatus] = useState<"saved" | "unavailable" | null>(null);
  // Built here rather than in onBook so the idempotency signature is derived from the very
  // object that gets sent: a retry of the *same* booking reuses one key (deduped server-side),
  // while editing a field or picking another agent starts a fresh one.
  const validSearch = previewKey === planning.key && planning.ready;
  const bookingBody: DirectBookRequest | null = selected && validSearch && bound
    ? { ...base, ...planning.request, planId: bound.planId, budget: selected.price, agentId: selected.agentId }
    : null;
  const getIdempotencyKey = useIdempotencyKey(directBookSignature(bookingBody));

  // Restore the draft once on mount so a reload / re-search never loses the client's work.
  useEffect(() => {
    api<WalletDTO>("/wallet")
      .then((w) => setAvailable(w.availableBalance))
      .catch(() => {
        /* the preview is a nicety; the form works without it */
      });
  }, []);

  // A rebook fills the form from the failed task instead of the saved draft, and never touches the
  // draft: that belongs to whatever new task the Client was writing before.
  useEffect(() => {
    if (!rebookId) return;
    let cancelled = false;
    api<TaskDTO>(`/tasks/${encodeURIComponent(rebookId)}`)
      .then((t) => {
        if (cancelled) return;
        setTitle(t.title);
        setDescription(t.description);
        setCategory(t.category ?? "");
        setBudget(String(t.budget));
        setRebook({ kind: "ready", title: t.title, agentId: t.agentId ?? null });
      })
      .catch(() => {
        if (!cancelled) setRebook({ kind: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [rebookId]);

  useEffect(() => {
    if (rebookId) return;
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      const d = JSON.parse(raw) as Draft;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- SSR-safe client-only hydration from localStorage; lazy useState would read localStorage during SSR and cause hydration mismatch
      setTitle(d.title ?? "");
      setDescription(d.description ?? "");
      setCategory(d.category ?? "");
      setBudget(
        typeof d.budget === "number"
          ? String(d.budget)
          : typeof d.budget === "string"
            ? d.budget
            : "30",
      );
      setDeadline(typeof d.deadline === "string" ? d.deadline : "");
      if (d.deadlineUnit && DEADLINE_UNITS.some((u) => u.value === d.deadlineUnit)) setDeadlineUnit(d.deadlineUnit);
      if (d.contract && typeof d.contract.template === "string" && d.contract.params) setContract(d.contract);
    } catch {
      /* ignore a malformed draft */
    }
  }, [rebookId]);

  // Persist the draft whenever a field changes. Skip the first run: it fires on mount
  // alongside the restore effect above, and would otherwise overwrite the just-restored
  // draft with the blank initial state before it commits.
  useEffect(() => {
    if (rebookId) return;
    if (firstPersist.current) {
      firstPersist.current = false;
      return;
    }
    const draft: Draft = { title, description, category, budget, deadline, deadlineUnit, contract };
    let saved = false;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      saved = true;
    } catch { /* Booking still works if the browser blocks local storage. */ }
    const update = setTimeout(() => setDraftStatus(saved ? "saved" : "unavailable"), 250);
    return () => clearTimeout(update);
  }, [title, description, category, budget, deadline, deadlineUnit, contract, rebookId]);

  async function onFind(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const invalid = validateForm(e.currentTarget as HTMLFormElement, { deadline: "deadlineSeconds" });
    if (invalid) {
      setError(invalid);
      return;
    }
    setSelected(null);
    const budgetNum = budget.trim() === "" ? NaN : Number(budget);
    if (Number.isNaN(budgetNum)) {
      setError({ field: "budget", message: "Enter a budget in credits" });
      return;
    }
    if (deadlineSeconds === "invalid") {
      setError({ field: "deadlineSeconds", message: "Enter the deadline as a whole number, up to 30 days, or leave it empty" });
      return;
    }
    await search({ ...base, ...planning.request });
  }

  async function search(request: typeof base & typeof planning.request) {
    const current = ++sequence.current;
    setLoading(true);
    setPreviewOpen(false);
    setPreview(null);
    setPhase("reading");
    try {
      const draft = await planning.prepare(request);
      if (!draft || draft.reviewReason || draft.conflicts?.length || current !== sequence.current) return;
      setPhase("searching");
      const result = await fetchMatchPreview({
        ...request, planId: draft.planId, exclude: excluded,
      });
      if (current !== sequence.current) return;
      setPreviewKey(JSON.stringify(request));
      setPreview(result);
      setPreviewOpen(true);
    } catch (err) {
      setError(toFormError(err, TASK_FIELDS, "Couldn't search for agents. Check your connection and try again."));
    } finally {
      if (current === sequence.current) setLoading(false);
    }
  }

  function onRelax(parameter: string) {
    const own = contract && parameter in contract.params ? withoutParameter(contract, parameter) : contract;
    const removed = [...new Set([...dropped, parameter])];
    setContract(own);
    setDropped(removed);
    setSelected(null);
    void search({ ...base, ...(own ? { contract: own } : {}), removed, fillUnset: true,
      ...(planning.selection ? { aiReview: planning.selection } : {}) });
  }

  async function chooseAgent(option: AgentOptionDTO) {
    if (!planning.plan) return;
    setPreviewOpen(false);
    setBound(null);
    setLoading(true);
    setError(null);
    try {
      const next = await api<ContractDraftDTO>("/contracts/draft", {
        method: "POST",
        body: JSON.stringify({ ...base, ...planning.request, planId: planning.plan.planId,
          agentId: option.agentId, budget: option.price }),
      });
      if (next.versionId && next.versionId !== option.agentVersionId) {
        setError({ field: null, message: "This agent has a new version. Find agents again to refresh the price." });
        return;
      }
      if (next.reviewReason || next.conflicts?.length || !next.planId) {
        setError({field:null, message:next.reviewReason || next.conflicts?.join(" ") || "Refresh your search."});
        return;
      }
      setBound(next);
      setSelected(option);
    } catch (err) {
      setError(toFormError(err, TASK_FIELDS, "Refresh your search and select this agent again."));
    } finally {
      setLoading(false);
    }
  }

  const showConfirmation = Boolean(selected && bookingBody);
  useEffect(() => {
    if (!showConfirmation) return;
    confirmation.current?.focus({preventScroll:true});
    confirmation.current?.scrollIntoView?.({ block: "nearest" });
  }, [showConfirmation]);

  const step = showConfirmation ? 2 : (loading || (validSearch && preview)) ? 1 : 0;

  async function onBook() {
    if (!bookingBody) return;
    setError(null);
    setLoading(true);
    try {
      const created = await attempt.send(bookingBody, getIdempotencyKey());
      if (!rebookId) {
        try { localStorage.removeItem(DRAFT_KEY); } catch { /* Booking has already succeeded. */ }
      }
      router.push(`/client/tasks/${created.id}`);
    } catch (err) {
      if (err instanceof Error && "code" in err && err.code === "STALE_PLAN") planning.reset();
      setError(toFormError(err, TASK_FIELDS, "Booking failed. Check your connection and try again."));
      setLoading(false);
    }
  }

  const budgetValue = budget.trim() === "" ? 0 : Number(budget);
  const fee = bound?.contract.aiReview?.fee ?? 0;
  const freeze = bookingBody ? Math.round((bookingBody.budget + fee) * 100) / 100 : null;

  return (
    <div className="brief-page space-y-6">
      {attempt.recovery}
      <PageHeader
        back={{ href: "/client/tasks", label: "My tasks" }}
        title={rebookId ? "Choose another agent" : "Submit a task"}
        actions={
          <ol className="booking-steps" aria-label="Booking progress">
            {["Brief", "Match", "Confirm"].map((label, i) => (
              <li key={label} aria-current={i === step ? "step" : undefined} data-complete={i < step}>
                <span aria-hidden>{i < step ? <CircleCheck size={18}/> : i + 1}</span>{label}
              </li>
            ))}
          </ol>
        }
        description="Compare agents before booking. Your credits stay in your wallet until you confirm."
      />

      <RebookNotice state={rebook} />

      <div>
        <form onSubmit={onFind} noValidate className="brief-layout">
          <div className="form-sheet space-y-5">
            <h2 className="sheet-title flex-wrap"><FilePenLine size={20}/>{rebookId ? "Replacement work order" : "Task brief"}
              {!rebookId && draftStatus && (
                <span role="status" className="draft-state">
                  {draftStatus === "saved" ? <><CircleCheck size={15} aria-hidden />Draft saved on this device</> : "Draft could not be saved"}
                </span>
              )}
            </h2>
            <Field label="Title" htmlFor="title" error={errorFor(error, "title")}>
              <Input
                id="title"
                placeholder="e.g. Summarise the monthly sales report"
                value={title}
                onChange={(e) => { setTitle(e.target.value); setDropped([]); clearFieldError(); }}
                required
              />
            </Field>
            <Field
              label="Description"
              htmlFor="description"
              error={errorFor(error, "description")}
              hint="The agent will receive this text as written."
            >
              <Textarea
                id="description"
                placeholder="Describe the input, the result you need and any requirements…"
                value={description}
                onChange={(e) => { setDescription(e.target.value); setDropped([]); clearFieldError(); }}
                rows={5}
                required
              />
            </Field>
            <Field
              label="Category"
              htmlFor="category"
              hint={category ? undefined : "Choose one from the list. Agents are matched by the category they serve."}
            >
              <CategoryCombobox
                id="category"
                value={category}
                onChange={(v) => { setCategory(v); clearFieldError(); }}
              />
            </Field>
            <AdvancedTerms templates={templates} value={contract} onChange={next => {
              setContract(next);
              setDropped(old => next?.template === contract?.template ? old.filter(k => !(k in (next?.params ?? {}))) : []);
              clearFieldError();
            }} />
            <ReviewEditor key={JSON.stringify([title,description,contract?.template])} state={planning} />
          </div>
          <div className="form-sheet brief-budget space-y-5">
            <h2 className="sheet-title"><SlidersHorizontal size={20}/>Budget & timing</h2>
            <Field
              label="Budget (credits)"
              htmlFor="budget"
              error={errorFor(error, "budget")}
              hint="We show agents within budget first. You pay the price of the agent you choose."
            >
              <Input
                id="budget"
                type="number"
                min={0}
                value={budget}
                onChange={(e) => { setBudget(e.target.value); clearFieldError(); }}
                placeholder="30"
              />
            </Field>
            <Field
              label="Deadline"
              htmlFor="deadline"
              error={errorFor(error, "deadlineSeconds")}
              hint="Optional. Only agents that can meet the deadline will appear."
            >
              <div className="flex gap-2">
                <Input
                  id="deadline"
                  type="number"
                  min={1}
                  step={1}
                  value={deadline}
                  onChange={(e) => { setDeadline(e.target.value); clearFieldError(); }}
                  placeholder="No deadline"
                  aria-describedby="deadline-note"
                  aria-invalid={errorFor(error, "deadlineSeconds") ? true : undefined}
                />
                <Select
                  aria-label="Deadline unit"
                  value={deadlineUnit}
                  onChange={(e) => { setDeadlineUnit(e.target.value as DeadlineUnit); clearFieldError(); }}
                  className="!w-32 shrink-0"
                >
                  {DEADLINE_UNITS.map((u) => (
                    <option key={u.value} value={u.value}>{u.label}</option>
                  ))}
                </Select>
              </div>
            </Field>
            {available !== null && <EscrowPreview available={available} budget={budgetValue} freeze={freeze} />}
            <Button
              type="submit"
              aria-busy={loading || planning.pending}
              disabled={loading || planning.pending || !category}
              className={showConfirmation ? "w-full find-again" : "w-full"}
            >
              {loading ? (phase === "reading" ? "Reading your requirements…" : "Searching…") : showConfirmation ? "Search again" : "Find agents"}{!loading && !planning.pending && <ArrowRight size={17} aria-hidden />}
            </Button>
          </div>
        </form>
      </div>

      {error && !error.field && (
        <p
          role="alert"
          className="rounded-md border border-red/30 bg-red/10 px-3 py-2 text-xs text-red"
        >
          {error.message}
        </p>
      )}

      {!bookingBody && <PlanSummary state={planning} price={budgetValue} />}
      {preview && validSearch && (
        <ShortlistPanel
          open={previewOpen && !selected}
          shortlist={preview.shortlist}
          nearMisses={preview.nearMisses}
          noCloseMatch={preview.noCloseMatch ?? false}
          noMatch={preview.noMatch ?? null}
          labelFor={(p) => parameterLabel(contractTemplate, p)}
          onRelax={onRelax}
          fallback={preview.fallback ?? null}
          templateTitle={contractTemplate?.title}
          termsExtracted={!!terms && !contract}
          budget={budgetValue}
          onSelect={chooseAgent}
          onClose={() => setPreviewOpen(false)}
        />
      )}

      {preview && validSearch && !selected && !previewOpen && (
        <Button
          variant="secondary"
          onClick={() => setPreviewOpen(true)}
          className="w-full"
        >
          Show {preview.shortlist.length + preview.nearMisses.length} matched
          agents
        </Button>
      )}

      {selected && bookingBody && (
        <div className="panel booking-summary" ref={confirmation} tabIndex={-1}>
          <div className="booking-agent">
            <span>
              {selected.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="size-full object-cover" alt="" src={selected.logoUrl}/>
              ) : <Monogram name={selected.agentName}/>}
            </span>
            <div className="min-w-0 break-words">
              <p className="eyebrow">Confirm booking</p>
              <p className="text-sm text-muted">
                {selected.agentName} · {selected.price.toFixed(2)} cr for delivery
                {fee > 0 && <> + {fee.toFixed(2)} cr for AI Review</>}.
                {selected.price > budgetValue && (
                  <> This is above your {budgetValue} cr budget.</>
                )}
              </p>
            </div>
          </div>
          <p className="mt-1 text-sm text-muted">
            {!contractTemplate
              ? "The planned checks apply to this booking."
              : <>The agent is held to your output terms: {contractTemplate.title}.</>}
          </p>
          {contractTemplate && preview?.fallback && (
            <div className="mt-3">
              <VersionFallbackNotice fallback={preview.fallback} templateTitle={contractTemplate.title} context="booking" />
            </div>
          )}
          <div className="mt-4"><PlanSummary state={{ ...planning, plan: bound }} price={selected.price} /></div>
          <div className="mt-4 flex items-center gap-4">
            <Button onClick={onBook} disabled={loading} aria-busy={loading}>
              {loading ? "Booking…" : "Confirm & book"}
            </Button>
            <button
              type="button"
              disabled={loading}
              onClick={() => { setSelected(null); setPreviewOpen(true); }}
              className="text-sm text-dim transition hover:text-fg"
            >
              ← Change agent
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * What submitting would do to the client's money, as they set the budget: the wallet as a bar,
 * the share the budget would freeze, and a warning when the budget is more than they have.
 */
function EscrowPreview({ available, budget, freeze }: { available: number; budget: number; freeze: number | null }) {
  const amount = freeze ?? budget;
  const over = amount > available;
  const share = available > 0 ? Math.min(100, (amount / available) * 100) : 100;
  return (
    <div className="space-y-2 rounded-lg border border-line bg-surface px-4 py-3">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-muted">In your wallet</span>
        <span className="tabular font-semibold text-fg">{available} cr</span>
      </div>
      <div aria-hidden className="flex h-2 overflow-hidden rounded-full bg-line">
        <div className={over ? "bg-red" : "bg-accent"} style={{ width: `${share}%` }} />
      </div>
      <p className={`text-xs ${over ? "font-medium text-red" : "text-dim"}`}>
        {over
          ? "This amount is more than you have available. Top up from My tasks or choose a lower price."
          : freeze === null
            ? "Nothing is frozen yet. The budget covers delivery. Optional review costs extra."
            : `Nothing is frozen yet. Confirming will move ${freeze.toFixed(2)} cr into escrow.`}
      </p>
    </div>
  );
}

type RebookState =
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "ready"; title: string; agentId: string | null };

/** Says which failed task is being rebooked, and that the agent that failed it won't be offered. */
function RebookNotice({ state }: { state: RebookState }) {
  if (state.kind === "none") return null;
  if (state.kind === "loading") {
    return <p className="text-sm text-dim">Loading the task to rebook…</p>;
  }
  if (state.kind === "failed") {
    return (
      <p role="alert" className="rounded-md border border-amber/30 bg-amber/10 px-3 py-2 text-sm text-fg">
        We couldn&apos;t load the task to rebook. Fill in the form to submit it again.
      </p>
    );
  }
  return (
    <div className="rounded-lg border border-l-4 border-line border-l-accent bg-surface px-4 py-3 text-sm">
      <p className="font-semibold text-fg">Rebooking &ldquo;{state.title}&rdquo;</p>
      <p className="mt-0.5 text-muted">
        {state.agentId
          ? "We filled in the task again. The agent that failed it is left off the shortlist."
          : "We filled in the task again. Change anything you like before you search."}{" "}
        The failed task stays as it was, already refunded; this books a new one.
      </p>
    </div>
  );
}

export default function Page() {
  return (
    <AppShell>
      <RoleGuard role="CLIENT">
        {/* useSearchParams (the rebook id) needs a Suspense boundary to prerender. */}
        <Suspense fallback={null}>
          <SubmitTask />
        </Suspense>
      </RoleGuard>
    </AppShell>
  );
}
