"use client";

import { useState, useTransition } from "react";
import { sendSignInEmail, verifySignInCode } from "@/lib/auth-actions";

export function SignInForm({ next }: { next: string }) {
  const [pending, startTransition] = useTransition();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function send() {
    setError(null);
    startTransition(async () => {
      const res = await sendSignInEmail(email, next);
      if (res.ok) setSent(true);
      else setError(res.error);
    });
  }

  function verify() {
    setError(null);
    startTransition(async () => {
      const res = await verifySignInCode(email, code);
      // A full page load, not a client-side one, so the new cookies are used
      // and the Chrome extension sees the page arrive (see /connect).
      if (res.ok) window.location.assign(next);
      else setError(res.error);
    });
  }

  if (!sent) {
    return (
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <label className="block">
          <span className="label">Email</span>
          <input
            className="input w-full"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        {error && <p className="text-sm text-red-700">{error}</p>}
        <button className="btn btn-primary w-full" disabled={pending || !email.trim()}>
          {pending ? "Sending…" : "Email me a sign-in link"}
        </button>
      </form>
    );
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        verify();
      }}
    >
      <p className="text-sm text-ink-2">
        Sent to <b>{email}</b>. Open the link in this browser, or type the code from the email here.
      </p>
      <label className="block">
        <span className="label">Code</span>
        <input
          className="input w-full font-mono tracking-widest"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </label>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button className="btn btn-primary w-full" disabled={pending || !code.trim()}>
        {pending ? "Checking…" : "Sign in"}
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm w-full"
        disabled={pending}
        onClick={() => {
          setSent(false);
          setCode("");
          setError(null);
        }}
      >
        Use another email or send again
      </button>
    </form>
  );
}
