"use client";

export const OAUTH_NONCE_KEY = "hireai.oauth.nonce";

const API_ORIGIN = process.env.NEXT_PUBLIC_API_ORIGIN ?? "http://localhost:8080";

/**
 * Initiates the Google OAuth flow with a browser-bound nonce stored in sessionStorage.
 * The nonce is echoed back by the backend in the callback fragment and validated by
 * /auth/callback to prevent login-CSRF / session-fixation attacks.
 */
export function GoogleSignInButton() {
  function handleClick() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const nonce = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    sessionStorage.setItem(OAUTH_NONCE_KEY, nonce);
    window.location.href = `${API_ORIGIN}/oauth2/authorization/google?cb_nonce=${nonce}`;
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      className="flex w-full items-center justify-center gap-2 rounded-full border border-line-bright bg-surface px-3 py-2.5 text-sm font-medium text-fg transition hover:border-accent/50"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden>
        <path fill="#4285f4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.8c2.3-2 3.6-5.1 3.6-8.8Z"/>
        <path fill="#34a853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.8-3c-1 .7-2.4 1.1-4.1 1.1A7.2 7.2 0 0 1 5.2 14H1.3v3.3A12 12 0 0 0 12 24Z"/>
        <path fill="#fbbc05" d="M5.2 14a7.4 7.4 0 0 1 0-4.2V6.5H1.3a12 12 0 0 0 0 10.8Z"/>
        <path fill="#ea4335" d="M12 4.8c1.9 0 3.5.7 4.7 1.9l3.5-3.4A11.8 11.8 0 0 0 12 0C7.3 0 3.3 2.7 1.3 6.5l3.9 3.3A7.2 7.2 0 0 1 12 4.8Z"/>
      </svg>
      Continue with Google
    </button>
  );
}
