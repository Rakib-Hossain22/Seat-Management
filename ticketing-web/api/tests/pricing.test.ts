import assert from "node:assert/strict";
import { test } from "node:test";
import { priceBooking, refundSeat, type Promotions } from "../src/engine/pricing.ts";

const promotions: Promotions = {
  earlyBird: { percentBp: 1200, sections: ["GOLD", "SILVER"], validUntil: new Date("2027-01-01T00:00:00+06:00") },
  group: { percentBp: 800, minSeats: 4, validUntil: null },
  coupons: [{ code: "STAGE15", percentBp: 1500, minSubtotal: 500000, cap: 60000, validUntil: new Date("2027-01-10T00:00:00+06:00") }],
  serviceFee: { percentBp: 250, min: 4000, max: 15000 },
  vatBp: 500,
};
const SECTIONS: Record<string, [string, number]> = { A: ["VIP", 350000], C: ["GOLD", 225000], G: ["SILVER", 127500], H: ["SILVER", 127500] };
const seats = (...ids: string[]) => ids.map((id) => {
  const [row = "", number] = id.split("-");
  const [section, price] = SECTIONS[row]!;
  return { id, rowPosition: row.charCodeAt(0), number: Number(number), section, price };
});
const X = seats("C-1", "C-2", "G-1", "G-2", "G-3");
const Y = seats("A-1", "A-2", "A-3", "A-4", "A-5", "A-6");
const Z = seats("H-1", "H-2", "H-3", "H-4");
const before = new Date("2026-12-31T23:59:59+06:00");
const after = new Date("2027-01-01T00:00:00+06:00");

test("TC-08 early bird, coupon beats group", () => {
  const p = priceBooking(X, promotions, "STAGE15", before);
  assert.deepEqual([p.earlyBird, p.subtotal, p.discount, p.discountKind, p.serviceFee, p.vat, p.payable],
    [99900, 732600, 60000, "COUPON", 15000, 34380, 722000]);
});
test("TC-09 no early bird, group wins", () => {
  const p = priceBooking(X, promotions, "STAGE15", after);
  assert.deepEqual([p.earlyBird, p.subtotal, p.discount, p.discountKind, p.serviceFee, p.vat, p.payable],
    [0, 832500, 66600, "GROUP", 15000, 39045, 819900]);
});
test("TC-10 six VIP seats", () => {
  const p = priceBooking(Y, promotions, "STAGE15", after);
  assert.deepEqual([p.discount, p.discountKind, p.vat, p.payable], [168000, "GROUP", 97350, 2044400]);
});
test("TC-11 subtotal too low for the coupon", () => {
  const p = priceBooking(Z, promotions, "STAGE15", before);
  assert.deepEqual([p.subtotal, p.coupon, p.discount, p.serviceFee, p.vat, p.payable],
    [448800, "BELOW_MINIMUM", 35904, 10322, 21161, 444400]);
});
test("TC-12 net price per seat, whatever the input order", () => {
  for (const input of [X, [...X].reverse()]) {
    const p = priceBooking(input, promotions, "STAGE15", before);
    assert.deepEqual(p.seats, [
      { id: "C-1", net: 181783 }, { id: "C-2", net: 181784 },
      { id: "G-1", net: 103011 }, { id: "G-2", net: 103011 }, { id: "G-3", net: 103011 }]);
  }
});
test("TC-13 refund tiers at the 72 hour border", () => {
  const tiers = [{ minHours: 24, percentBp: 5000 }, { minHours: 72, percentBp: 9000 }];
  const start = new Date("2027-01-15T19:00:00+06:00");
  const refund = (at: string) => [181783, 103011].map((net) => refundSeat(net, tiers, start, new Date(at)));
  assert.deepEqual(refund("2027-01-12T19:00:00+06:00"), [163605, 92710]);
  assert.deepEqual(refund("2027-01-12T19:00:01+06:00"), [90892, 51506]);
  assert.deepEqual(refund("2027-01-14T19:00:01+06:00"), [0, 0]);
});
test("net prices always add up to subtotal - discount", () => {
  for (let n = 1; n <= 6; n++) for (let price = 1; price < 3000; price += 7) {
    const input = Array.from({ length: n }, (_, i) => ({ id: `${i}`, rowPosition: 1, number: i, section: "GOLD", price: price + i * 13 }));
    const p = priceBooking(input, { ...promotions, group: { percentBp: 833, minSeats: 1, validUntil: null } }, null, before);
    assert.equal(p.seats.reduce((a, s) => a + s.net, 0), p.subtotal - p.discount);
  }
});
