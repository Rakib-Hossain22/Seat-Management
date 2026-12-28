import { useEffect, useState } from "react";
import { taka, type Booking } from "./api";

const COUPON_TEXT: Record<string, string> = {
  UNKNOWN: "We do not know this coupon.", EXPIRED: "This coupon has ended.",
  BELOW_MINIMUM: "The subtotal is too low for this coupon.", GROUP_IS_BETTER: "The group discount saves you more, so we used it instead of the coupon.",
};

export function HoldPanel({ booking, onAgain }: { booking: Booking; onAgain: () => void }) {
  // The browser clock can be wrong, so measure how far it is from the server clock.
  const [offset] = useState(() => new Date(booking.serverTime).getTime() - Date.now());
  const secondsLeft = () => Math.max(0, Math.ceil((new Date(booking.expiresAt).getTime() - Date.now() - offset) / 1000));
  const [left, setLeft] = useState(secondsLeft);
  useEffect(() => {
    const timer = setInterval(() => setLeft(secondsLeft()), 500);
    return () => clearInterval(timer);
  }, []);

  const p = booking.price;
  const seats = p.seats.map((s) => s.id).join(", ");
  if (left === 0) return (
    <main className="narrow">
      <h1>Your hold has ended</h1>
      <p>{seats} went back on sale because the time to pay ran out. You have not been charged.</p>
      <button className="main" onClick={onAgain}>Choose seats again</button>
    </main>
  );
  return (
    <main className="narrow">
      <h1>{seats} held for you</h1>
      <p className="timer" role="timer">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</p>
      <dl>
        <div><dt>Gross</dt><dd>{taka(p.gross)}</dd></div>
        <div><dt>Early bird</dt><dd>−{taka(p.earlyBird)}</dd></div>
        <div><dt>{p.discountKind === "GROUP" ? "Group discount" : p.discountKind === "COUPON" ? "Coupon discount" : "Discount"}</dt><dd>−{taka(p.discount)}</dd></div>
        <div><dt>Service fee</dt><dd>{taka(p.serviceFee)}</dd></div>
        <div><dt>VAT</dt><dd>{taka(p.vat)}</dd></div>
        <div className="total"><dt>Payable</dt><dd>{taka(p.payable)}</dd></div>
      </dl>
      {COUPON_TEXT[p.coupon] && <p className="notice">{COUPON_TEXT[p.coupon]}</p>}
      <p>Payment is not built yet.</p>
    </main>
  );
}
