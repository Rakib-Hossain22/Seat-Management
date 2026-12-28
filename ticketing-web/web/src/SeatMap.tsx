import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, taka, type Booking, type EventInfo, type Seat } from "./api";
import { HoldPanel } from "./HoldPanel";

const POLL_MS = 5000; // a WebSocket replaces this later
const savedKey = (eventId: number) => `hold:${eventId}`;

export function SeatMap({ eventId }: { eventId: number }) {
  const [event, setEvent] = useState<EventInfo | null>(null);
  const [seats, setSeats] = useState<Seat[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [coupon, setCoupon] = useState("");
  const [hold, setHold] = useState<Booking | null>(null);
  const [notice, setNotice] = useState("");
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const selectedRef = useRef<string[]>([]);
  selectedRef.current = selected;
  // One key per attempt. It is kept after a network failure, so a retry returns the same hold.
  const attemptKey = useRef<string | null>(null);

  /** Removes seats somebody else took, says which ones, and keeps the rest. */
  const dropTaken = useCallback((taken: string[]) => {
    const lost = selectedRef.current.filter((id) => taken.includes(id));
    if (!lost.length) return;
    attemptKey.current = null;
    setSelected((s) => s.filter((id) => !lost.includes(id)));
    setNotice(`${lost.join(", ")} was just taken by someone else. Your other seats are still selected.`);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await api<{ event: EventInfo; seats: Seat[] }>(`/events/${eventId}/seats`);
      setEvent(data.event);
      setSeats(data.seats);
      setOffline(false);
      return data.seats;
    } catch { setOffline(true); return null; }
  }, [eventId]);

  useEffect(() => {
    const load = async () => {
      const latest = await refresh();
      if (latest && !attemptKey.current) dropTaken(latest.filter((s) => s.taken).map((s) => s.id));
    };
    void load();
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [refresh, dropTaken]);

  // After a page refresh, get the hold back from the server.
  useEffect(() => {
    const id = localStorage.getItem(savedKey(eventId));
    if (id) api<Booking>(`/bookings/${id}`).then(setHold).catch(() => {});
  }, [eventId]);

  function toggle(id: string) {
    attemptKey.current = null;
    if (selected.includes(id)) { setNotice(""); return setSelected(selected.filter((s) => s !== id)); }
    if (event && selected.length >= event.maxSeats) return setNotice(`You can book at most ${event.maxSeats} seats.`);
    setNotice("");
    setSelected([...selected, id]);
  }

  async function holdSeats() {
    setBusy(true);
    setNotice("");
    attemptKey.current ??= crypto.randomUUID();
    try {
      const booking = await api<Booking>("/holds", { eventId, seats: selected, coupon }, { "Idempotency-Key": attemptKey.current });
      attemptKey.current = null;
      localStorage.setItem(savedKey(eventId), booking.id);
      setSelected([]);
      setHold(booking);
    } catch (e) {
      if (e instanceof ApiError) {
        attemptKey.current = null;
        setNotice(e.message);
        dropTaken(e.violations.find((v) => v.rule === "SEAT_TAKEN")?.seats ?? []);
      } else setNotice("No connection. Press Hold again: you will not get two holds.");
    } finally {
      setBusy(false);
      void refresh();
    }
  }

  function startAgain() {
    localStorage.removeItem(savedKey(eventId));
    setHold(null);
    void refresh();
  }

  if (!event) return <main><p role="status">{offline ? "No connection. Trying again…" : "Loading seats…"}</p></main>;
  if (hold) return <HoldPanel booking={hold} onAgain={startAgain} />;

  const sections = Map.groupBy(seats, (s) => s.section);
  const total = seats.filter((s) => selected.includes(s.id)).reduce((sum, s) => sum + s.price, 0);
  return (
    <main>
      <header>
        <h1>{event.name}</h1>
        <p>{new Date(event.startsAt).toLocaleString("en-GB", { timeZone: event.timezone, dateStyle: "full", timeStyle: "short" })}</p>
      </header>
      {offline && <p role="status" className="notice bad">Reconnecting… the map may be out of date.</p>}
      <p className="legend"><span className="seat">7</span> Free <span className="seat on">✓</span> Selected <span className="seat taken">×</span> Taken</p>
      <div className="stage">Stage</div>
      {[...sections].map(([name, list]) => (
        <section key={name} aria-label={name}>
          <h2>{name} <span>{taka(list[0]!.price)} · {list.filter((s) => !s.taken).length} free</span></h2>
          <div className="scroll">
            {[...Map.groupBy(list, (s) => s.id.slice(0, s.id.lastIndexOf("-")))].map(([row, rowSeats]) => (
              <div className="row" key={row}>
                <b>{row}</b>
                {rowSeats.map((s) => {
                  const on = selected.includes(s.id);
                  return (
                    <button key={s.id} className={`seat${on ? " on" : ""}${s.taken ? " taken" : ""}`} disabled={s.taken || busy} aria-pressed={on}
                      aria-label={`${s.id}, ${name}, ${taka(s.price)}${s.taken ? ", taken" : ""}`} onClick={() => toggle(s.id)}>
                      {s.taken ? "×" : on ? "✓" : s.id.slice(row.length + 1)}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </section>
      ))}
      <footer>
        {notice && <p role="alert" className="notice bad">{notice}</p>}
        <p><strong>{selected.length ? selected.join(", ") : "No seats selected"}</strong>{selected.length > 0 && <> · {taka(total)} before discounts, fee and VAT</>}</p>
        <div className="actions">
          <input aria-label="Coupon code" placeholder="Coupon code" value={coupon} disabled={busy}
            onChange={(e) => { attemptKey.current = null; setCoupon(e.target.value); }} />
          <button className="main" disabled={!selected.length || busy} onClick={holdSeats}>{busy ? "Holding…" : "Hold seats"}</button>
        </div>
      </footer>
    </main>
  );
}
