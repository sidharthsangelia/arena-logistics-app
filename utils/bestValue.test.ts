import { test } from "node:test";
import assert from "node:assert/strict";

import { pickBestValue } from "@/lib/rates/bestValue";

const q = (totalWithTax: number, tatDays: number, id = `${totalWithTax}/${tatDays}`) => ({
  id,
  totalWithTax,
  tatDays,
});

test("needs at least two rates to call one the best value", () => {
  assert.equal(pickBestValue([]), null);
  assert.equal(pickBestValue([q(100, 3)]), null);
});

test("a slightly dearer but much faster rate beats the cheapest", () => {
  assert.equal(pickBestValue([q(1000, 7), q(1040, 3)])?.id, "1040/3");
});

test("paying double for one day saved is not the best value", () => {
  assert.equal(pickBestValue([q(1000, 4), q(2000, 3)])?.id, "1000/4");
});

test("a rate with no transit time can win on price but not on speed", () => {
  assert.equal(pickBestValue([q(500, 0), q(1000, 3)])?.id, "500/0");
  assert.equal(pickBestValue([q(1000, 0), q(1010, 3)])?.id, "1010/3");
});

test("with no transit times at all it is simply the cheapest", () => {
  assert.equal(pickBestValue([q(900, 0), q(800, 0)])?.id, "800/0");
});
