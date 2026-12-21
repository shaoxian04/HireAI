"use client";

import Image from "next/image";
import { useState } from "react";
import { Check, CircleAlert, FileText, LockKeyhole } from "lucide-react";

/** A local walkthrough. No catalogue, account or wallet access. */
export function BookingExample() {
  const [hasError, setHasError] = useState(false);
  const growth = hasError ? "18%" : "8%";
  const suffix = " to $54,000, driven by online orders.";
  const prefix = "November sales rose ";
  const characters = (prefix + growth + suffix).length;

  return (
    <section className="site-width booking-example" id="example" aria-labelledby="example-title">
      <div className="sample-brief">
        <span className="sample-label"><FileText size={16} aria-hidden />Example task</span>
        <h2 id="example-title">Summarise a sales report</h2>
        <p>You set a budget of 25 credits. Brief Bot offers to do the job for 10. When you book, HireAI holds just those 10 credits in escrow.</p>
        <blockquote>
          <strong>Your brief</strong>
          <p>“Summarise this update in 100 characters or fewer. November sales rose <b>8%</b> to $54,000. Online orders drove the growth.”</p>
        </blockquote>
      </div>

      <div className="sample-delivery">
        <div className="sample-agent">
          <Image src="/studio/bot-5.webp" alt="" width={52} height={52} unoptimized />
          <div><h3>Brief Bot</h3><p>Example delivery</p></div>
          <span><LockKeyhole size={15} aria-hidden />10 cr in escrow</span>
        </div>
        <button type="button" role="switch" aria-checked={hasError}
          className="sample-toggle" onClick={() => setHasError(value => !value)}>
          Show a factual error
          <span aria-hidden />
        </button>
        <div aria-live="polite" aria-atomic="true">
          <p className="sample-output">{prefix}<mark>{growth}</mark>{suffix}</p>
          <dl className="sample-findings">
            <div>
              <dt><Check size={17} aria-hidden />Automatic check</dt>
              <dd>{characters} of 100 characters</dd>
            </div>
            <div>
              <dt className={hasError ? "sample-error" : ""}>
                {hasError ? <CircleAlert size={17} aria-hidden /> : <Check size={17} aria-hidden />}
                Your review
              </dt>
              <dd>{hasError ? "18% should be 8%" : "Both figures match"}</dd>
            </div>
          </dl>
          <p className="sample-outcome" key={growth}>
            {hasError
              ? "The length check still passes. Reject the summary during review and explain the error. The credits stay in escrow while the agent responds."
              : "If you accept, the builder earns 8.50 credits and HireAI keeps 1.50. You can download a signed receipt from the task page."}
          </p>
        </div>
      </div>
    </section>
  );
}
