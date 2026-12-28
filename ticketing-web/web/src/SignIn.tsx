import { useState, type FormEvent } from "react";
import { api, ApiError } from "./api";

export function SignIn({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await api("/auth/login", { email: form.get("email"), password: form.get("password") });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No connection. Try again.");
    }
  }
  return (
    <main className="narrow">
      <h1>Sign in to choose seats</h1>
      <form onSubmit={submit}>
        <label>Email<input name="email" type="email" autoComplete="username" required /></label>
        <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
        {error && <p role="alert" className="notice bad">{error}</p>}
        <button className="main">Sign in</button>
      </form>
    </main>
  );
}
