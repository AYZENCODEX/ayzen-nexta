// Sign-in screen for the SPA.
//
// It signs in through the repository-root API (POST /api/auth/login, argon2 + session cookie), not through a
// Nexta-local route: this workspace ships no server of its own. The user types their own username and
// password. This screen never ships seeded usernames, a default password or a one-click privileged login
// (the demo entry, demo/main.tsx, is the place for fake data).
import { useState, type FormEvent, type CSSProperties } from "react";

export default function DevLogin() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string | { message?: string } };
        const message = typeof body.error === "string" ? body.error : body.error?.message;
        throw new Error(message ?? `login failed (${response.status})`);
      }
      setPassword("");
      window.location.assign("/nexta");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "login failed");
    } finally {
      setBusy(false);
    }
  }

  const input: CSSProperties = {
    padding: "12px 14px",
    borderRadius: 10,
    border: "1px solid #1d3145",
    background: "#0d1c2b",
    color: "#e7eef7",
    fontSize: 14,
    width: "100%",
    boxSizing: "border-box",
  };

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
      <form onSubmit={signIn} style={{ width: 420, display: "grid", gap: 14 }}>
        <div style={{ fontSize: 13, letterSpacing: "0.18em", textTransform: "uppercase", color: "#8aa0b8" }}>
          Nexta
        </div>
        <h1 style={{ fontFamily: '"Instrument Serif", Georgia, serif', fontSize: 40, margin: 0, fontWeight: 400 }}>
          Sign in
        </h1>
        <p style={{ color: "#9db1c7", fontSize: 13, margin: 0 }}>Use your Nexta username and password.</p>
        <input
          name="username"
          autoComplete="username"
          placeholder="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
          style={input}
        />
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          placeholder="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          style={input}
        />
        <button
          type="submit"
          disabled={busy}
          style={{
            padding: "12px 14px",
            borderRadius: 10,
            border: "1px solid #1d3145",
            background: busy ? "#12263a" : "#16406b",
            color: "#e7eef7",
            fontSize: 14,
            cursor: busy ? "default" : "pointer",
          }}
        >
          {busy ? "Signing in..." : "Sign in"}
        </button>
        {error ? <div style={{ color: "#ff9d9d", fontSize: 13 }}>{error}</div> : null}
      </form>
    </div>
  );
}
