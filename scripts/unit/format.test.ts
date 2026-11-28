/* Unit tests for the money helpers. The parseAmountToCents cases pin the regression where the
   decimal separator was normalised and then stripped again, storing 100x the entered amount. */
import { describe, expect, test } from "bun:test";
import { money, parseAmountToCents } from "../../src/lib/format.ts";

describe("parseAmountToCents", () => {
  const cases: Array<[string, number | null]> = [
    // Decimal amounts must keep their cents: these were stored 100x too large.
    ["42.50", 4250],
    ["9.99", 999],
    ["0.99", 99],
    ["12.5", 1250],
    ["42", 4200],
    ["$1,234.56", 123_456],
    ["1,234", 123_400],
    ["1.234,56", 123_456],
    ["2,500.00", 250_000],
    ["-12.50", -1250],
    ["", null],
    ["   ", null],
    ["abc", null],
    ["-", null],
  ];

  for (const [input, expected] of cases) {
    test(`${JSON.stringify(input)} parses to ${expected}`, () => {
      expect(parseAmountToCents(input)).toBe(expected);
    });
  }
});

describe("money", () => {
  test("shows cents rather than inflating them", () => {
    expect(money(4250)).toMatch(/^\$42[.,]50$/);
  });

  test("keeps the entered amount when a form value round-trips", () => {
    const typed = "42.50";
    const cents = parseAmountToCents(typed);
    expect(cents).not.toBeNull();
    expect(money(cents as number)).toMatch(/^\$42[.,]50$/);
  });

  test("uses the configured currency symbol", () => {
    expect(money(999, "EUR")).toMatch(/^€9[.,]99$/);
  });
});
