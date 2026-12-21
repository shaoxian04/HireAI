"use client";

import { RichText } from "@/components/RichText";
import { useEffect, useRef, useState } from "react";
import { ClipboardList, FileCheck2, PackageOpen } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api, ApiError, isPendingError } from "@/lib/api";
import { RoleGuard } from "@/components/RoleGuard";
import { AppShell } from "@/components/AppShell";
import { StatusTrack } from "@/components/StatusTrack";
import { InspectionReport } from "@/components/InspectionReport";
import { ReworkNotice } from "@/components/ReworkNotice";
import { AiReviewReport } from "@/components/AiReviewReport";
import { TaskFailurePanel } from "@/components/TaskFailurePanel";
import { DeliverablePanel, LegacyDeliverableLink } from "@/components/DeliverablePanel";
import WebhookDeliveryStatus from "@/components/WebhookDeliveryStatus";
import type {
  TaskDTO, TaskResultDTO, TaskStatus, DisputeOutcomeDTO, ValidationReportDTO, DispatchAttemptDTO,
} from "@/lib/types";
import { Badge, Skeleton } from "@/components/ui";
import { ResultView } from "@/components/ResultView";
import { ResultReviewBar } from "@/components/ResultReviewBar";
import { RatingPrompt } from "@/components/RatingPrompt";
import { DisputeProgressPanel } from "@/components/DisputeProgressPanel";
import { Coverage } from "@/components/AcceptancePlan";
import { ContractPanel } from "@/components/AcceptanceTerms";
import { ItemsPanel } from "@/components/ItemsPanel";
import { InspectionCard } from "@/components/sampling/InspectionSummary";
import { settlementStamp } from "@/lib/settlement";
import { ReceiptsPanel } from "@/components/ReceiptsPanel";
import { VersionFallbackNotice } from "@/components/VersionFallbackNotice";
import { DispatchHistory } from "@/components/ContractDeclines";
import { AgentResponsePending, ClientDecisionPanel, RevisedResultNotice } from "@/components/RejectionPanel";

const POLL_MS = 2000;
/** Polling slows down while nothing changes (a long-running task), up to this ceiling. */
const POLL_MAX_MS = 30_000;
/** Unchanged polls before each slow-down step. */
const POLL_PATIENCE = 3;

/** Statuses after which there is nothing left to poll for. */
const TERMINAL: ReadonlySet<TaskStatus> = new Set<TaskStatus>([
  "RESOLVED",
  "TIMED_OUT",
  "SPEC_VIOLATION",
  "FAILED",
  "CANCELLED",
]);

/**
 * Statuses where the agent's result row exists and should be displayed. RESULT_RECEIVED is a
 * brief transient before the validation gate runs; PENDING_REVIEW is where the client actually
 * reviews (accept/reject/dispute all requireStatus(PENDING_REVIEW) in the domain).
 */
/** "TIMED_OUT" → "timed out": machine enums read as words in prose. */
function humanize(v: string | null | undefined): string {
  return v ? v.toLowerCase().replace(/_/g, " ") : "—";
}

const RESULT_READY: ReadonlySet<TaskStatus> = new Set<TaskStatus>([
  "RESULT_RECEIVED",
  "PENDING_REVIEW",
  "AWAITING_AGENT_RESPONSE",
  "AWAITING_CLIENT_DECISION",
  "DISPUTED",
  "RESOLVED",
]);

/** Item statuses that have settled (paid or refunded), so each has a receipt. */
const SETTLED_ITEM: ReadonlySet<string> = new Set(["ACCEPTED", "SPEC_VIOLATION", "FAILED"]);

/** Terminal auto-refund failures that get a plain-English panel. */
const TERMINAL_FAILURE: ReadonlySet<TaskStatus> = new Set<TaskStatus>([
  "SPEC_VIOLATION",
  "TIMED_OUT",
  "FAILED",
  "CANCELLED",
]);

function TaskDetail() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const [task, setTask] = useState<TaskDTO | null>(null);
  const [result, setResult] = useState<TaskResultDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<DisputeOutcomeDTO | null>(null);
  const [validation, setValidation] = useState<ValidationReportDTO | null>(null);
  const [attempts, setAttempts] = useState<DispatchAttemptDTO[]>([]);

  // Keep the latest result in a ref so the interval closure can read it without re-subscribing.
  const resultRef = useRef<TaskResultDTO | null>(null);
  useEffect(() => {
    resultRef.current = result;
  }, [result]);

  // Fetch the arbitration outcome once, when the task lands on its settled state. DISPUTED is
  // handled by the poll effect below instead, since the outcome moves through several statuses
  // (ARBITRATING -> RULED -> ESCALATED -> RESOLVED) before the task itself leaves DISPUTED.
  useEffect(() => {
    if (!task) return;
    if (task.status !== "RESOLVED" || (!task.rejectionReason && !task.rejection && (task.resolution === "ACCEPTED" || task.contract?.aiReview))) return;
    let cancelled = false;
    api<DisputeOutcomeDTO>(`/disputes/by-task/${task.id}`)
      .then((o) => { if (!cancelled) setOutcome(o); })
      .catch((e) => {
        if (cancelled) return;
        // 404 = this task has no dispute (accepted, or a changed-mind reject) — expected, not an error.
        if (e instanceof ApiError && e.status === 404) return;
        if (!isPendingError(e)) console.error(e);
      });
    return () => { cancelled = true; };
  }, [task]);

  // The validation report: on a spec-violation it explains what failed (the failure drawer); once
  // a result is shown it is the inspection report above it. Best-effort: a 404 (no report) or any
  // error just leaves both off.
  // While the task is back with its agent (QUEUED/EXECUTING) it may be a rework (#98): the report
  // then says what failed. A first dispatch has no report yet, so that fetch is a quiet 404.
  const hasResult = !!result;
  const itemChecks = !!task?.items?.length;
  const reworkable = task?.status === "QUEUED" || task?.status === "EXECUTING";
  useEffect(() => {
    if (itemChecks || (task?.status !== "SPEC_VIOLATION" && !hasResult && !reworkable)) return;
    let cancelled = false;
    const fetchReport = () =>
      api<ValidationReportDTO>(`/tasks/${id}/validation`)
        .then((v) => { if (!cancelled) setValidation(v); })
        .catch(() => { /* no report — panel still renders without the drawer */ });
    if (!reworkable) fetchReport();
    // A rework can happen without the status the poller sees ever changing (EXECUTING → a result
    // the checks reject → EXECUTING again), so the report is re-read while the task is with its agent.
    const t = reworkable ? setInterval(fetchReport, POLL_MS) : undefined;
    return () => { cancelled = true; if (t) clearInterval(t); };
  }, [task?.status, id, hasResult, reworkable, itemChecks]);

  // The hand-off history (#75, #93): re-read whenever the status moves, so a failover or a declined
  // contract shows up. Best-effort: on any error the section just stays off.
  useEffect(() => {
    if (!task?.status) return;
    let cancelled = false;
    api<DispatchAttemptDTO[]>(`/tasks/${id}/attempts`)
      .then((a) => { if (!cancelled) setAttempts(a ?? []); })
      .catch(() => { /* no history shown */ });
    return () => { cancelled = true; };
  }, [task?.status, id]);

  // While the task is under dispute, poll the outcome so the client sees it move live through
  // ARBITRATING -> RULED (accept/appeal) -> ESCALATED -> RESOLVED.
  //
  // Depend on the STATUS (and the stable route `id`), not the whole `task` object: the main
  // poller below calls setTask() with a brand-new object every tick regardless of whether
  // anything changed, so depending on `task` tore this interval down and recreated it every
  // tick in phase-lock with the main poll — its own setInterval callback then never got a
  // chance to fire, and the outcome was never re-fetched. Fetch immediately on the DISPUTED
  // transition too, so the panel appears within the first cycle rather than only after 2s.
  useEffect(() => {
    if (task?.status !== "DISPUTED") return;
    let cancelled = false;
    const fetchOutcome = () =>
      api<DisputeOutcomeDTO>(`/disputes/by-task/${id}`)
        .then((o) => { if (!cancelled) setOutcome(o); })
        .catch((e) => { if (!cancelled && !isPendingError(e)) console.error(e); });
    fetchOutcome();
    const t = setInterval(fetchOutcome, POLL_MS);
    return () => { cancelled = true; clearInterval(t); };
  }, [task?.status, id]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    // Back-off: poll every 2 s while things move; after a few polls with no change, double the
    // wait (to 30 s at most); any status change snaps it back to 2 s.
    let delay = POLL_MS;
    let unchanged = 0;
    let lastStatus: TaskStatus | null = null;

    const stop = () => {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const schedule = () => {
      if (!cancelled && !stopped) timer = setTimeout(run, delay);
    };

    async function tick() {
      try {
        const t = await api<TaskDTO>(`/tasks/${id}`);
        if (cancelled) return;
        setTask(t);

        // A revision (#95) replaces the result: fetch it again when the task returns to review.
        if (t.status === "PENDING_REVIEW" && lastStatus !== null && lastStatus !== "PENDING_REVIEW") {
          resultRef.current = null;
        }
        // The validated agent result exists from RESULT_RECEIVED onward; fetch it once. A multi-Item
        // task's results arrive per Item on the task itself, so there is no single result to fetch.
        if (RESULT_READY.has(t.status) && !resultRef.current && !t.items?.length) {
          try {
            const r = await api<TaskResultDTO>(`/tasks/${id}/result`);
            if (cancelled) return;
            setResult(r);
          } catch (e) {
            // 404 = result row not written yet; keep polling. Anything else is a real error.
            if (!(e instanceof ApiError && e.status === 404)) {
              setError(e instanceof ApiError ? e.message : "Failed to load result");
              stop();
              return;
            }
          }
        }

        // Stop only at a terminal state. PENDING_REVIEW waits on the client's decision, and
        // DISPUTED resolves asynchronously once the arbitrator rules, so both keep polling.
        if (TERMINAL.has(t.status)) stop();

        // waiting on a result row that is about to land is not "nothing changing"
        const awaitingResult = RESULT_READY.has(t.status) && !resultRef.current && !t.items?.length;
        if (t.status !== lastStatus || awaitingResult) {
          delay = POLL_MS;
          unchanged = 0;
        } else if (++unchanged >= POLL_PATIENCE) {
          delay = Math.min(delay * 2, POLL_MAX_MS);
          unchanged = 0;
        }
        lastStatus = t.status;
      } catch (e) {
        if (cancelled) return;
        setError(e instanceof ApiError ? e.message : "Failed to load task");
        stop();
      }
    }

    async function run() {
      await tick();
      schedule();
    }

    run(); // immediate first fetch, then a self-scheduling loop with back-off
    return () => {
      cancelled = true;
      stop();
    };
  }, [id]);

  if (error) {
    return (
      <div className="mx-auto max-w-3xl">
        <p role="alert" className="rounded-lg border border-red/30 bg-red/10 px-4 py-3 text-sm text-red">
          {error}
        </p>
      </div>
    );
  }

  if (!task) {
    return (
      <div role="status" className="mx-auto max-w-3xl space-y-4">
        <span className="sr-only">Loading task…</span>
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-4 w-1/3" />
        <Skeleton className="mt-6 h-40 w-full" />
      </div>
    );
  }

  const multiItem = !!task.items?.length;

  const inFlight =
    !result &&
    !(multiItem && RESULT_READY.has(task.status)) &&
    !RESULT_READY.has(task.status) &&
    !TERMINAL.has(task.status) &&
    task.status !== "AWAITING_AGENT";

  // Once a task is in a dispute (or resolved via one), the execution pipeline is history — the
  // dispute timeline below tells the story instead.
  const inDispute = task.status === "DISPUTED" || !!outcome;
  const settledItems = (task.items ?? []).filter((i) => SETTLED_ITEM.has(i.status)).length;

  // Where the budget is now. A terminal failure is auto-refunded, so it is no longer "in escrow".
  const money = task.resolution
    ? "settled"
    : TERMINAL_FAILURE.has(task.status)
      ? "refunded"
      : "held in escrow";

  return (
    <div className="task-room space-y-5">
      <Link href="/client/tasks" className="inline-block text-sm font-medium text-muted transition hover:text-accent">
        ← My tasks
      </Link>

      {/* The task as a work order: what was asked, what it costs, where the money is, where it's at. */}
      <article className="task-heading panel overflow-hidden">
        <header className="space-y-4 px-6 pb-6 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <span className="font-mono text-xs text-dim">Work order #{task.id.slice(0, 8)}</span>
            <Badge status={task.resolution ?? task.status} />
          </div>
          <h1 className="display text-[clamp(1.65rem,3vw,2.4rem)] text-fg">{task.title}</h1>
          <dl className="flex flex-wrap gap-x-10 gap-y-3 text-sm">
            <div>
              <dt className="text-xs text-dim">Budget</dt>
              <dd className="tabular mt-0.5 text-base font-bold text-fg">{task.budget} credits</dd>
            </div>
            {multiItem && (
              <div>
                <dt className="text-xs text-dim">Items</dt>
                <dd className="tabular mt-0.5 text-base font-bold text-fg">
                  {task.itemCount} × {Number(task.itemPrice).toFixed(2)} cr
                </dd>
              </div>
            )}
            <div>
              <dt className="text-xs text-dim">Payment</dt>
              <dd
                className={`mt-0.5 text-base font-bold ${
                  money === "held in escrow" ? "text-accent" : money === "refunded" ? "text-muted" : "text-green"
                }`}
              >
                {money.charAt(0).toUpperCase() + money.slice(1)}
              </dd>
            </div>
          </dl>
        </header>

        {/* pipeline — hidden once the task is in dispute; the dispute timeline replaces it */}
        {!inDispute && (
          <div className="border-t border-line bg-surface-2 px-6 py-5">
            <StatusTrack status={task.status} labels />
            {inFlight && (
              <p aria-live="polite" className="mt-4 flex items-center gap-2 text-sm font-medium text-cyan">
                <span className="dot-live relative size-1.5 rounded-full bg-cyan text-cyan" />
                Working on it — this page updates automatically.
              </p>
            )}
          </div>
        )}
      </article>

      <div className={multiItem ? "space-y-5" : "task-columns"}>
        <aside className="task-terms panel">


        <section className="px-6 py-5">
          <h2 className="sheet-title"><ClipboardList size={19}/>Brief</h2>
          <RichText text={task.description} className="mt-2 text-[0.9375rem] leading-relaxed text-muted" />
        </section>

        {/* The Contract frozen at submit: what the result is accepted against (ADR 0009). */}
        <section aria-labelledby="contract-h" className="border-t border-line px-6 py-5">
          <h2 id="contract-h" className="sheet-title"><FileCheck2 size={19}/>
            Contract
          </h2>
          <div className="mt-2">
            <ContractPanel contract={task.contract} />
            {task.contract && task.extraction?.formatVersion === 2 && (
              <Coverage frozen contract={task.contract} extraction={task.extraction} />
            )}
            {task.templateFallback && (
              <div className="mt-3">
                <VersionFallbackNotice fallback={task.templateFallback} context="task" />
              </div>
            )}
          </div>
        </section>


        </aside>
        <div className="task-delivery min-w-0 space-y-5">
      {inFlight && !result && !multiItem && (
        <section className="delivery-wait panel">
          <h2 className="eyebrow">Delivery in progress</h2>
          <p className="mt-2 text-sm text-muted">The inspection report and result will appear here when ready.</p>
        </section>
      )}
      {reworkable && <ReworkNotice report={validation} />}

      {/* Renders nothing for a WEB task or an API task with no webhook subscription. */}
      <WebhookDeliveryStatus taskId={task.id} />

      {task.status === "AWAITING_AGENT" && (
        <section aria-live="polite" className="rounded-lg border border-amber/30 bg-amber/10 p-4">
          <h2 className="text-sm font-semibold text-amber">Awaiting an agent</h2>
          <p className="mt-1.5 text-sm text-muted">
            No agent takes this category and its output terms within your budget yet. We&apos;ll check
            again shortly; if none turns up, the task is cancelled and your credits are refunded.
          </p>
          {task.failureDetail && <p className="mt-2 text-sm text-fg">{task.failureDetail}</p>}
        </section>
      )}

      {TERMINAL_FAILURE.has(task.status) && (
        <TaskFailurePanel
          taskId={task.id}
          status={task.status}
          failureReason={task.failureReason}
          budget={task.budget}
          detail={validation}
          failureDetail={task.failureDetail}
        />
      )}

      <DispatchHistory attempts={attempts} />

      {multiItem && <InspectionCard task={task} />}
      {multiItem && <ItemsPanel task={task} onChange={setTask} />}

      {!result && !multiItem && RESULT_READY.has(task.status) && (
        <section
          role="status"
          className="flex items-start gap-3 rounded-xl border border-dashed border-line-bright bg-surface px-5 py-4"
        >
          <span aria-hidden className="mt-1.5 size-2 shrink-0 animate-pulse rounded-full bg-accent" />
          <div>
            <p className="font-semibold text-fg">Loading the agent&apos;s result</p>
            <p className="mt-0.5 text-sm text-muted">
              The result has passed validation and is on its way to this page; it is checked every few seconds.
              Accept and dispute appear with it.
            </p>
          </div>
        </section>
      )}

      {result && validation && (
        <InspectionReport
          report={validation}
          spec={task.outputSpec}
          awaitingYou={task.status === "PENDING_REVIEW"}
          autoAccepted={!!task.autoAccepted}
          contract={task.contract}
          extraction={task.extraction}
        />
      )}

      {task.contract?.aiReview && (
        <AiReviewReport taskId={task.id} taskStatus={task.status} frozen={task.contract.aiReview} />
      )}

      {result && (
        <section className="panel space-y-4 p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="sheet-title"><PackageOpen size={20}/>Result</h2>
            <p className="text-xs text-dim">
              The agent reported: <span className="text-muted">{humanize(result.agentStatus)}</span>
            </p>
          </div>
          <ResultView payload={result.resultPayloadJson} />
          {result.deliverable ? (
            <DeliverablePanel
              deliverable={result.deliverable}
              sourceUrl={result.resultUrl}
              downloadPath={`/tasks/${task.id}/deliverable`}
              fileStem={`deliverable-${task.id}`}
            />
          ) : (
            result.resultUrl && <LegacyDeliverableLink url={result.resultUrl} />
          )}
          {task.status === "PENDING_REVIEW" && task.rejection?.response === "REVISE" && (
            <RevisedResultNotice rejection={task.rejection} />
          )}
          {task.status === "AWAITING_AGENT_RESPONSE" && task.rejection && (
            <AgentResponsePending rejection={task.rejection} />
          )}
          {task.status === "AWAITING_CLIENT_DECISION" && task.rejection && (
            <ClientDecisionPanel
              taskId={task.id}
              budget={task.budget}
              rejection={task.rejection}
              onDecided={setTask}
            />
          )}
          {task.status === "PENDING_REVIEW" && (
            <ResultReviewBar
              taskId={task.id}
              budget={task.budget}
              reviewDeadline={task.reviewDeadline}
              onResolved={setTask}
            />
          )}
        </section>
      )}

      {task.resolution && multiItem && (
        <section aria-live="polite" className="panel relative overflow-hidden p-6">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="space-y-1">
              <h2 className="eyebrow">Settlement</h2>
              <p className="text-[0.9375rem] text-fg">
                <span className="tabular font-bold text-green">{Number(task.payoutAmount ?? 0).toFixed(2)} cr</span>{" "}paid
                to the builder for {task.items!.filter((i) => i.status === "ACCEPTED" || i.status === "PRO_RATA").length} of {task.itemCount} Items
              </p>
              {task.refundAmount ? (
                <p className="text-sm text-muted">
                  <span className="tabular font-semibold text-fg">{Number(task.refundAmount).toFixed(2)} cr</span>{" "}refunded
                  to your wallet for the Items that weren&apos;t delivered as the contract asks.
                </p>
              ) : null}
              {task.autoAccepted && (
                <p className="text-sm text-muted">
                  The Items you hadn&apos;t reviewed were accepted automatically when the review window closed.
                </p>
              )}
            </div>
            <SettlementStampMark task={task} />
          </div>
          {task.resolution === "ACCEPTED" && (
            <div className="mt-5 border-t border-line pt-5">
              <RatingPrompt taskId={task.id} />
            </div>
          )}
        </section>
      )}

      {task.resolution && !multiItem && (
        <section aria-live="polite" className="panel relative overflow-hidden p-6">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="space-y-1">
              <h2 className="eyebrow">Settlement</h2>
              {task.resolution === "ACCEPTED" ? (
                <>
                  <p className="text-[0.9375rem] text-fg">
                    <span className="tabular font-bold text-green">{Number(task.payoutAmount ?? 0).toFixed(2)} cr</span> paid to the builder
                  </p>
                  {task.autoAccepted && (
                    <p className="text-sm text-muted">
                      Accepted automatically: the review window closed before you decided.
                    </p>
                  )}
                  {task.rejection?.decisionSilent && (
                    <p className="text-sm text-muted">
                      Accepted automatically: the agent stood by its result and you didn&apos;t decide in time.
                    </p>
                  )}
                </>
              ) : task.resolution === "PARTIALLY_ACCEPTED" ? (
                <>
                  <p className="text-[0.9375rem] text-fg">
                    <span className="tabular font-bold text-green">{Number(task.payoutAmount ?? 0).toFixed(2)} cr</span> paid to the builder
                    {" · "}<span className="tabular font-bold text-fg">{Number(task.refundAmount ?? 0).toFixed(2)} cr</span> refunded to your wallet
                  </p>
                  <p className="text-sm text-muted">The work was ruled partly fulfilled, so the price was split.</p>
                </>
              ) : (
                <>
                  <p className="text-[0.9375rem] text-fg">
                    <span className="tabular font-bold text-fg">{Number(task.refundAmount ?? 0).toFixed(2)} cr</span> refunded to your wallet
                    {task.rejectionReason ? <span className="text-muted"> — “{task.rejectionReason}”</span> : null}
                  </p>
                  {task.rejection?.response === "CONCEDE" && (
                    <p className="text-sm text-muted">The agent conceded your rejection.</p>
                  )}
                </>
              )}
            </div>
            <SettlementStampMark task={task} />
          </div>
          {task.resolution === "ACCEPTED" && (
            // Rating is a separate call, so it can be skipped here and left later.
            <div className="mt-5 border-t border-line pt-5">
              <RatingPrompt taskId={task.id} />
            </div>
          )}
        </section>
      )}

      {outcome && (
        <DisputeProgressPanel
          outcome={outcome}
          rejectionReason={task.rejectionReason ?? null}
          onChange={setOutcome}
        />
      )}

      {/* Receipts exist once something has settled: the whole task, or (multi-Item) any one Item. */}
      {(TERMINAL.has(task.status) || settledItems > 0) && (
        <ReceiptsPanel taskId={task.id} refreshKey={`${task.status}:${settledItems}`} />
      )}
        </div>
      </div>
    </div>
  );
}

const STAMP_TONE = { paid: "text-green", refunded: "text-fg", split: "text-violet" } as const;

/** The Settlement card's stamp, always agreeing with how the task settled. */
function SettlementStampMark({ task }: { task: TaskDTO }) {
  const s = settlementStamp(task);
  return (
    <span aria-hidden style={{ animationDelay: "250ms" }} className={`inspect-stamp stamp mr-2 ${STAMP_TONE[s.tone]}`}>
      {s.stamp}
      <small>{s.note}</small>
    </span>
  );
}

export default function Page() {
  return (
    <AppShell>
      <RoleGuard role="CLIENT">
        <TaskDetail />
      </RoleGuard>
    </AppShell>
  );
}
