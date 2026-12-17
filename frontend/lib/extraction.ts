import type { ContractDTO, ContractValue, ExtractionDTO } from "@/lib/types";

function sameValue(a: ContractValue | undefined, b: ContractValue) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * On the task page: the requirements found in the description that the frozen Contract does not check
 * as written (not mapped, or dropped or set differently before booking). The Client judges these.
 */
export function requirementsYouJudge(
  extraction: ExtractionDTO | null | undefined,
  contract: ContractDTO | null | undefined,
): { text: string; why: string }[] {
  if (!extraction) return [];
  return extraction.requirements.flatMap((requirement) => {
    if (requirement.method && requirement.method !== "CLIENT_REVIEW") return [];
    if (!requirement.mapped) {
      return [{ text: requirement.text, why: requirement.unmappedReason ?? "No automatic check fits it." }];
    }
    const kept =
      !!contract &&
      contract.template === extraction.template &&
      Object.entries(requirement.params ?? {}).every(([name, value]) => sameValue(contract.params[name], value));
    return kept
      ? []
      : [{ text: requirement.text, why: "The terms you booked don't check it as written, so it isn't checked automatically." }];
  });
}

/** A window in words: "24 hours", "1 hour", "30 minutes". */
export function windowInWords(seconds: number) {
  const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (seconds >= 3600 && seconds % 3600 === 0) return plural(seconds / 3600, "hour");
  if (seconds >= 60 && seconds % 60 === 0) return plural(seconds / 60, "minute");
  return plural(seconds, "second");
}
