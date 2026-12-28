import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, ApiError } from "./api";
import { SeatMap } from "./SeatMap";
import { SignIn } from "./SignIn";
import "./style.css";

function App() {
  const [state, setState] = useState<"loading" | "signedOut" | "error" | { eventId: number }>("loading");

  async function start() {
    setState("loading");
    try {
      await api("/auth/me");
      const events = await api<{ id: number }[]>("/events");
      setState(events[0] ? { eventId: events[0].id } : "error");
    } catch (e) {
      setState(e instanceof ApiError && e.status === 401 ? "signedOut" : "error");
    }
  }
  useEffect(() => { void start(); }, []);

  if (state === "loading") return <main><p role="status">Loading…</p></main>;
  if (state === "signedOut") return <SignIn onDone={start} />;
  if (state === "error") return <main><p role="alert">We could not load the event.</p><button className="main" onClick={start}>Try again</button></main>;
  return <SeatMap eventId={state.eventId} />;
}
createRoot(document.getElementById("root")!).render(<App />);
