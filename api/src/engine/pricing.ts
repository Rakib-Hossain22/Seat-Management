// Pure functions: no database, no clock. Money is integer poisha, percentages are basis points.
export type PricedSeat = { id: string; rowPosition: number; number: number; section: string; price: number };
export type Promotions = {
  earlyBird: { percentBp: number; sections: string[]; validUntil: Date | null } | null;
  group: { percentBp: number; minSeats: number; validUntil: Date | null } | null;
  coupons: { code: string; percentBp: number; minSubtotal: number; cap: number | null; validUntil: Date | null }[];
  serviceFee: { percentBp: number; min: number; max: number };
  vatBp: number;
};
export type CouponResult = "NONE" | "UNKNOWN" | "EXPIRED" | "BELOW_MINIMUM" | "GROUP_IS_BETTER" | "APPLIED";
export type Price = {
  gross: number; earlyBird: number; subtotal: number;
  discount: number; discountKind: "GROUP" | "COUPON" | null; coupon: CouponResult;
  serviceFee: number; vat: number; payable: number;
  seats: { id: string; net: number }[];
};

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
/** Integer division rounded half-up. Only for non-negative numbers. */
const divideHalfUp = (value: number, by: number) => Math.floor((2 * value + by) / (2 * by));
const percent = (amount: number, bp: number) => divideHalfUp(amount * bp, 10_000);
const isValid = (until: Date | null, at: Date) => until === null || at < until;

export function priceBooking(input: PricedSeat[], promotions: Promotions, coupon: string | null, at: Date): Price {
  const seats = [...input].sort((a, b) => a.rowPosition - b.rowPosition || a.number - b.number);

  // 1. Gross
  const gross = sum(seats.map((s) => s.price));

  // 2. Early bird, rounded seat by seat
  const eb = promotions.earlyBird;
  const afterEarlyBird = seats.map((s) =>
    eb && isValid(eb.validUntil, at) && eb.sections.includes(s.section) ? s.price - percent(s.price, eb.percentBp) : s.price);
  const subtotal = sum(afterEarlyBird);

  // 3. One booking discount: the larger one, group on a tie
  const g = promotions.group;
  const groupAmount = g && isValid(g.validUntil, at) && seats.length >= g.minSeats ? percent(subtotal, g.percentBp) : 0;
  const offer = couponOffer(promotions, coupon, subtotal, at);
  const useCoupon = offer.amount > groupAmount;
  const discount = useCoupon ? offer.amount : groupAmount;
  const discountKind = useCoupon ? "COUPON" : groupAmount > 0 ? "GROUP" : null;
  const couponResult = offer.result === "APPLIED" && !useCoupon ? "GROUP_IS_BETTER" : offer.result;

  // 4-6. Fee, VAT, payable
  const net = subtotal - discount;
  const fee = promotions.serviceFee;
  const serviceFee = Math.min(fee.max, Math.max(fee.min, percent(net, fee.percentBp)));
  const vat = percent(net + serviceFee, promotions.vatBp);
  const payable = divideHalfUp(net + serviceFee + vat, 100) * 100;

  const shares = splitDiscount(afterEarlyBird, discount);
  return {
    gross, earlyBird: gross - subtotal, subtotal, discount, discountKind, coupon: couponResult, serviceFee, vat, payable,
    seats: seats.map((s, i) => ({ id: s.id, net: afterEarlyBird[i]! - shares[i]! })),
  };
}

function couponOffer(p: Promotions, code: string | null, subtotal: number, at: Date): { amount: number; result: CouponResult } {
  if (!code) return { amount: 0, result: "NONE" };
  const c = p.coupons.find((x) => x.code === code);
  if (!c) return { amount: 0, result: "UNKNOWN" };
  if (!isValid(c.validUntil, at)) return { amount: 0, result: "EXPIRED" };
  if (subtotal < c.minSubtotal) return { amount: 0, result: "BELOW_MINIMUM" };
  return { amount: Math.min(percent(subtotal, c.percentBp), c.cap ?? Infinity), result: "APPLIED" };
}

/** Largest-remainder split. `prices` must be in seat order, because ties go to the earlier seat. */
function splitDiscount(prices: number[], discount: number): number[] {
  const total = sum(prices);
  if (total === 0) return prices.map(() => 0);
  const shares = prices.map((p) => Math.floor((discount * p) / total));
  const byRemainder = prices
    .map((p, index) => ({ index, remainder: (discount * p) % total }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  const left = discount - sum(shares);
  for (const { index } of byRemainder.slice(0, left)) shares[index]!++;
  return shares;
}

export type RefundTier = { minHours: number; percentBp: number };
/** Refund for one seat. Service fee and VAT are never refunded. */
export function refundSeat(net: number, tiers: RefundTier[], startsAt: Date, at: Date): number {
  const msLeft = startsAt.getTime() - at.getTime();
  const tier = [...tiers].sort((a, b) => b.minHours - a.minHours).find((t) => msLeft >= t.minHours * 3_600_000);
  return tier ? percent(net, tier.percentBp) : 0;
}
