export type Seat = { id: string; section: string; price: number; taken: boolean };
export type EventInfo = { id: number; name: string; startsAt: string; timezone: string; maxSeats: number };
export type Violation = { rule: string; seats: string[]; message: string };
export type Booking = {
  id: string; eventId: number; status: string; expiresAt: string; serverTime: string;
  price: {
    gross: number; earlyBird: number; subtotal: number; discount: number; discountKind: "GROUP" | "COUPON" | null;
    coupon: string; serviceFee: number; vat: number; payable: number; seats: { id: string; net: number }[];
  };
};

export class ApiError extends Error {
  status: number;
  violations: Violation[];
  constructor(status: number, body: { error?: string; violations?: Violation[] }) {
    super(body.error ?? body.violations?.map((v) => v.message).join(". ") ?? "Something went wrong");
    this.status = status;
    this.violations = body.violations ?? [];
  }
}

export async function api<T>(path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`/api${path}`, body === undefined ? undefined : {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data);
  return data as T;
}

export const taka = (poisha: number) => `৳${(poisha / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
