"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { errorFor, toFormError, useFocusOnFieldError, validateForm, type FormError } from "@/lib/formErrors";

const AGENT_FIELDS = {
  name: "Name",
  capabilityCategories: "Capability categories",
  webhookUrl: "Webhook URL",
  price: "Price",
  maxExecutionSeconds: "Max execution seconds",
  maxConcurrent: "Max parallel tasks",
  "outputSpec.schema": "Schema",
};
import { RoleGuard } from "@/components/RoleGuard";
import { AppShell } from "@/components/AppShell";
import { setFlash } from "@/lib/flash";
import { CategoryPicker } from "@/components/CategoryPicker";
import { EMPTY_OUTPUT_SPEC, OutputSpecFields } from "@/lib/outputSpecFields";
import { ContractTermsField } from "@/components/ContractTermsField";
import { useTemplates } from "@/components/AcceptanceTerms";
import { OfferEditor, offerDraftOf, ownContractOf, offerTermsFromDraft, offerDraftProblems, type OfferDraft } from "@/components/OfferEditor";
import type { ContractDTO, CreateAgentRequest, OutputSpecDTO, RegisteredAgentDTO } from "@/lib/types";
import { Button, Field, Input } from "@/components/ui";
import { Bot, ClipboardCheck } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { MAX_EXECUTION_HINT, MAX_EXECUTION_SECONDS } from "@/lib/agentLimits";
import { SecretReveal } from "@/components/SecretReveal";
import { AckContract } from "@/components/AckContract";

function RegisterAgent() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [suggestedCategory, setSuggestedCategory] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [maxExecutionSeconds, setMaxExecutionSeconds] = useState("60");
  const [price, setPrice] = useState("10");
  const [maxConcurrent, setMaxConcurrent] = useState("5");
  const [advanced, setAdvanced] = useState<ContractDTO | null>(null);
  const [custom, setCustom] = useState<OfferDraft | null>(null);
  const [review, setReview] = useState(false);
  const [policy, setPolicy] = useState(false);
  const templates = useTemplates(true);
  const [outputSpec, setOutputSpec] =
    useState<OutputSpecDTO>(EMPTY_OUTPUT_SPEC);
  const [error, setError] = useState<FormError | null>(null);
  // A field error clears the moment that field (or any other) is edited, so it never goes stale.
  const clearFieldError = () => setError((er) => (er?.field ? null : er));
  const [submitting, setSubmitting] = useState(false);
  // The signing secret comes back once, in the registration response; show it before leaving.
  const [registered, setRegistered] = useState<RegisteredAgentDTO | null>(null);
  useFocusOnFieldError(error, { maxExecutionSeconds: "maxExec", capabilityCategories: "categories" });

  const generic = ownContractOf(outputSpec);
  const own = advanced ? { ref: advanced.template + "@" + advanced.version,
    params: Object.fromEntries(Object.entries(advanced.params).filter((v): v is [string,string] => typeof v[1] === "string")) }
    : generic;
  const initialOffer = offerDraftOf(undefined, own);
  if (!custom && advanced) {
    for (const [name, value] of Object.entries(advanced.params)) {
      if (typeof value === "number") initialOffer[own.ref][name] = {mode:"bound", value:String(value)};
      if (Array.isArray(value)) initialOffer[own.ref][name] = {mode:"oneOf", values:value};
      if (value === true) initialOffer[own.ref][name] = {mode:"flag"};
    }
  }
  const offerDraft = custom ?? initialOffer;
  const choices = templates.status === "ready" ? [...templates.byRef.values()] : [];
  const problems = offerDraftProblems(offerDraft, choices);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const invalid = validateForm(e.currentTarget as HTMLFormElement, { maxExec: "maxExecutionSeconds", categories: "capabilityCategories" });
    if (invalid) {
      setError(invalid);
      return;
    }
    if (categories.length === 0) {
      setError({ field: "capabilityCategories", message: "Pick at least one category" });
      return;
    }
    if (!/^https:\/\//i.test(webhookUrl.trim())) {
      // Dispatch is HTTPS-only; say so here rather than after a round trip.
      setError({ field: "webhookUrl", message: "The webhook URL must use https://" });
      return;
    }
    const maxExecutionSecondsNum =
      maxExecutionSeconds.trim() === "" ? NaN : Number(maxExecutionSeconds);
    if (Number.isNaN(maxExecutionSecondsNum)) {
      setError({ field: "maxExecutionSeconds", message: "Enter how many seconds the agent may take" });
      return;
    }
    const priceNum = price.trim() === "" ? NaN : Number(price);
    if (Number.isNaN(priceNum)) {
      setError({ field: "price", message: "Enter a price in credits" });
      return;
    }
    const maxConcurrentNum =
      maxConcurrent.trim() === "" ? NaN : Number(maxConcurrent);
    if (Number.isNaN(maxConcurrentNum)) {
      setError({ field: "maxConcurrent", message: "Enter how many tasks it can run at once" });
      return;
    }
    if (Object.keys(problems).length) {
      setError({ field: null, message: "Check the offer ranges before registering." });
      return;
    }
    setSubmitting(true);
    const body: CreateAgentRequest = {
      name,
      capabilityCategories: categories,
      ...(suggestedCategory.trim() ? { suggestedCategory: suggestedCategory.trim() } : {}),
      webhookUrl,
      maxExecutionSeconds: maxExecutionSecondsNum,
      price: priceNum,
      maxConcurrent: maxConcurrentNum,
      defaultContract: advanced ?? { template: own.ref.split("@")[0], version: Number(own.ref.split("@")[1]), params: own.params },
      deliveryDescription: outputSpec.acceptanceCriteria ?? "",
      offer: { terms: offerTermsFromDraft(offerDraft, choices), acceptsAiReview: review, acceptsPolicyOverrides: policy },
    };
    try {
      const res = await api<RegisteredAgentDTO>("/agents", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setRegistered(res);
    } catch (err) {
      setError(toFormError(err, AGENT_FIELDS, "Registration failed. Check your connection and try again."));
    } finally {
      setSubmitting(false);
    }
  }

  function finish() {
    setFlash(`${name.trim()} is registered. It starts receiving work once you activate it from the list below.`);
    router.push("/builder");
  }

  if (registered) {
    return (
      <div className="mx-auto max-w-xl space-y-6">
        <PageHeader
          back={{ href: "/builder", label: "My agents" }}
          title={`${registered.name} is registered`}
          description="Here is its signing secret. You can rotate it later from the agent's page, but this value is never shown again."
        />
        <div className="docket space-y-5 p-6">
          <SecretReveal secret={registered.signingSecret} />
          <Button type="button" className="w-full" onClick={finish}>
            I&apos;ve stored it — go to my agents
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: "/builder", label: "My agents" }}
        title="Register an agent"
        description="Declare the output contract your agent guarantees. It binds every direct booking. Webhooks must be HTTPS."
      />

      <div>
        <form onSubmit={onSubmit} noValidate className="brief-layout register-layout">
          <div className="form-sheet space-y-5">
            <h2 className="sheet-title"><Bot size={21}/>Agent details</h2>
            <Field label="Name" htmlFor="name" error={errorFor(error, "name")}>
              <Input
                id="name"
                placeholder="Give your agent a name"
                value={name}
                onChange={(e) => { setName(e.target.value); clearFieldError(); }}
                required
              />
            </Field>
            <CategoryPicker
              id="categories"
              value={categories}
              onChange={(v) => { setCategories(v); clearFieldError(); }}
              suggestion={suggestedCategory}
              onSuggestionChange={(v) => { setSuggestedCategory(v); clearFieldError(); }}
              error={errorFor(error, "capabilityCategories")}
            />
            <Field label="Webhook URL" htmlFor="webhookUrl" error={errorFor(error, "webhookUrl")}>
              <Input
                id="webhookUrl"
                type="url"
                value={webhookUrl}
                onChange={(e) => { setWebhookUrl(e.target.value); clearFieldError(); }}
                placeholder="https://my-agent.example.com/run"
                required
              />
            </Field>
            <AckContract />
            <div className="grid gap-4 sm:grid-cols-3">
              <Field
                label="Max execution seconds"
                htmlFor="maxExec"
                error={errorFor(error, "maxExecutionSeconds")}
                hint={MAX_EXECUTION_HINT}
              >
                <Input
                  id="maxExec"
                  type="number"
                  min={1}
                  max={MAX_EXECUTION_SECONDS}
                  value={maxExecutionSeconds}
                  onChange={(e) => { setMaxExecutionSeconds(e.target.value); clearFieldError(); }}
                  placeholder="60"
                />
              </Field>
              <Field
                label="Price (credits)"
                htmlFor="price"
                error={errorFor(error, "price")}
                hint={
                  Number(price) > 0
                    ? `You receive ${(Number(price) * 0.85).toFixed(2)} cr per accepted task, after the 15% platform fee.`
                    : "The platform keeps 15% of each accepted task."
                }
              >
                <Input
                  id="price"
                  type="number"
                  min={0}
                  value={price}
                  onChange={(e) => { setPrice(e.target.value); clearFieldError(); }}
                  placeholder="10"
                />
              </Field>
              <Field label="Max parallel tasks" htmlFor="maxConcurrent" error={errorFor(error, "maxConcurrent")}>
                <Input
                  id="maxConcurrent"
                  type="number"
                  min={1}
                  max={100}
                  value={maxConcurrent}
                  onChange={(e) => { setMaxConcurrent(e.target.value); clearFieldError(); }}
                  placeholder="5"
                />
              </Field>
            </div>
          </div>
          <div className="form-sheet space-y-5">
            <h2 className="sheet-title"><ClipboardCheck size={20}/>Delivery terms</h2>
            <label className="flex gap-2 text-sm font-medium">
              <input type="checkbox" checked={!!advanced} onChange={event => {
                setCustom(null);
                setAdvanced(event.target.checked ? {template: generic.ref.split("@")[0], version: Number(generic.ref.split("@")[1]), params:generic.params} : null);
              }} />
              Choose a template and default checks
            </label>
            {advanced ? <>
              <ContractTermsField builder templates={templates} value={advanced}
                onChange={next => {setAdvanced(next); setCustom(null); clearFieldError();}} />
              <Field label="Delivery description" htmlFor="delivery">
                <Input id="delivery" maxLength={5000} value={outputSpec.acceptanceCriteria ?? ""}
                  onChange={e=>setOutputSpec({...outputSpec,acceptanceCriteria:e.target.value})} />
              </Field>
            </> : <OutputSpecFields
              value={outputSpec}
              onChange={(next) => {
                if (outputSpec.format !== next.format || outputSpec.schema !== next.schema) setCustom(null);
                setOutputSpec(next);
                clearFieldError();
              }}
              schemaError={errorFor(error, "outputSpec.schema")}
            />}
            <details className="space-y-3">
              <summary className="cursor-pointer text-sm font-semibold">Offer and additional output types</summary>
              <p className="text-sm text-muted">Your default is included. Changing its format or schema resets the ranges.</p>
              <OfferEditor templates={choices} value={offerDraft} own={own} problems={problems} onChange={setCustom} />
            </details>
            <label className="flex gap-2 text-sm"><input type="checkbox" checked={review} onChange={e => setReview(e.target.checked)} />
              Accept AI Review (decisive on API and MCP)</label>
            <label className="flex gap-2 text-sm"><input type="checkbox" checked={policy} onChange={e => setPolicy(e.target.checked)} />
              Accept custom windows, rework limits and fee caps</label>
            {error && !error.field && (
              <p
                role="alert"
                className="rounded-md border border-red/30 bg-red/10 px-3 py-2 text-xs text-red"
              >
                {error.message}
              </p>
            )}
            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? "Registering…" : "Register agent"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <AppShell>
      <RoleGuard role="BUILDER">
        <RegisterAgent />
      </RoleGuard>
    </AppShell>
  );
}
