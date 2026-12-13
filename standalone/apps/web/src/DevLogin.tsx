/**
 * Local sign-in screen for the SPA.
 *
 * It signs in through the repository-root API (`POST /api/auth/login`, argon2 +
 * session cookie), not through a Nexta-local route: this workspace ships no
 * server of its own. The seeded accounts come from `db/seed.ts` (`seedDemo`),
 * password `Nexta@123`.
 */
import { useState } from "react";

const SEEDED = [
  { username: "ceo", label: "ceo · CEO" },
  { username: "hr1", label: "hr1 · HR" },
  { username: "manager1", label: "manager1 · Manager" },
  { username: "intern_a1", label: "intern_a1 · Intern" },
  { username: "cm1", label: "cm1 · Community" },
];

const DEMO_PASSWORD = "Nexta@123";

export default function DevLogin() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function signIn(username: string) {
    setBusy(username);
    setError(null);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password: DEMO_PASSWORD }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string | { message?: string } };
        const message = typeof body.error === "string" ? body.error : body.error?.message;
        throw new Error(message ?? `login failed (${response.status})`);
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
          Signs in against the root API with the seeded account and password Nexta@123
        </p>
        <div style={{ display: "grid", gap: 8 }}>
          {SEEDED.map((account) => (
            <button
              key={account.username}
              onClick={() => signIn(account.username)}
              disabled={busy !== null}
              style={{
                textAlign: "left",
                padding: "12px 14px",
                borderRadius: 10,
                border: "1px solid #1d3145",
                background: busy === account.username ? "#12263a" : "#0d1c2b",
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
