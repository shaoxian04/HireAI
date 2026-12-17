"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui";
import type { DirectBookRequest, TaskDTO } from "@/lib/types";

interface Attempt {
  body: DirectBookRequest;
  key: string;
}

/** Keep only an unresolved booking in this tab. Source bytes and credentials are never included. */
function remember(name: string, attempt?: Attempt) {
  try {
    if (attempt) sessionStorage.setItem(name, JSON.stringify(attempt));
    else sessionStorage.removeItem(name);
  } catch {
    /* The in-page key still protects retries when tab storage is disabled. */
  }
}

export function useBookingAttempt() {
  const { userId } = useAuth();
  const router = useRouter();
  const name = "hireai.unconfirmed." + userId;
  const [retry, setRetry] = useState<Attempt | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!userId) return;
    try {
      const stored = sessionStorage.getItem(name);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate this tab's outstanding request
      if (stored) setRetry(JSON.parse(stored));
    } catch {
      remember(name);
    }
  }, [name, userId]);

  async function send(body: DirectBookRequest, key: string) {
    remember(name, { body, key });
    try {
      const task = await api<TaskDTO>("/tasks/direct", {
        method: "POST",
        headers: { "Idempotency-Key": key },
        body: JSON.stringify(body),
      });
      remember(name);
      return task;
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401) remember(name);
      throw e;
    }
  }

  async function resume(attempt: Attempt) {
    setBusy(true);
    try {
      const task = await send(attempt.body, attempt.key);
      router.push("/client/tasks/" + task.id);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Check your tasks before placing another order.");
      setBusy(false);
    }
  }

  const recovery = retry && (
    <section className="docket space-y-3 p-5" aria-label="Unconfirmed booking">
      <h2 className="font-semibold">Did your last booking go through?</h2>
      <p className="text-sm text-muted">
        We lost confirmation for “{retry.body.title}”. Retry the same booking with its original terms and payment
        authorization. A completed order will open without a second charge.
      </p>
      {message && (
        <p role="alert" className="text-sm text-red">
          {message}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button disabled={busy} onClick={() => resume(retry)}>
          Retry last booking
        </Button>
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => {
            remember(name);
            setRetry(null);
          }}
        >
          Dismiss
        </Button>
      </div>
    </section>
  );
  return { send, recovery };
}
