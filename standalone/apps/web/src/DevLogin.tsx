/**
 * Local sign-in screen.
 *
 * Nexta does not own production logins: the host signs the user in and hands the
 * API a userId (see apps/api/src/adapters/auth.ts). For local work this page asks
 * the API's dev-login route for a session cookie for a seeded account id, so the
 * real routes, the real auth middleware and the real authorization all run.
 * The route 404s when NEXTA_DEV_AUTH is not 1 or NODE_ENV is production.
 */
import { useState } from "react";

const SEEDED = [
  { id: 1, label: "Ayesha Karim · CEO" },
  { id: 2, label: "Rafi Hossain · HR" },
  { id: 3, label: "Nabila Islam · Manager" },
  { id: 4, label: "Tanvir Ahmed · Intern" },
  { id: 5, label: "Sadia Noor · Intern (no login linked)" },
];

export default function DevLogin() {
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function signIn(userId: number) {
    setBusy(userId);
    setError(null);
    try {
      const response = await fetch("/api/auth/dev-login", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `login failed (${response.status})`);
      }
      window.location.assign("/nexta");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "login failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        background: "#071120",
        color: "#e7eef7",
        fontFamily: "Inter, system-ui, sans-serif",
      }}
    >
      <div style={{ width: 420, display: "grid", gap: 14 }}>
        <div style={{ fontSize: 13, letterSpacing: "0.18em", textTransform: "uppercase", color: "#8aa0b8" }}>
          Nexta
        </div>
        <h1 style={{ fontFamily: '"Instrument Serif", Georgia, serif', fontSize: 40, margin: 0, fontWeight: 400 }}>
          Pick a seeded account
        </h1>
        <p style={{ color: "#9db1c7", fontSize: 13, margin: 0 }}>
          Local only. The API refuses these logins unless NEXTA_DEV_AUTH=1.
        </p>
        <div style={{ display: "grid", gap: 8 }}>
          {SEEDED.map((account) => (
            <button
              key={account.id}
              onClick={() => signIn(account.id)}
              disabled={busy !== null}
              style={{
                textAlign: "left",
                padding: "12px 14px",
                borderRadius: 10,
                border: "1px solid #1d3145",
                background: busy === account.id ? "#12263a" : "#0d1c2b",
                color: "#e7eef7",
                fontSize: 14,
                cursor: "pointer",
              }}
            >
              {account.label}
            </button>
          ))}
        </div>
        {error ? <div style={{ color: "#ff9d9d", fontSize: 13 }}>{error}</div> : null}
      </div>
    </div>
  );
}
