import test from "node:test";
import assert from "node:assert/strict";
import { escapeCsvCell } from "../src/csv.ts";

test("quotes ordinary values and doubles embedded quotes", () => {
  assert.equal(escapeCsvCell('Alice "Ace"'), '"Alice ""Ace"""');
  assert.equal(escapeCsvCell("hello;world"), '"hello;world"');
});

test("neutralizes spreadsheet formulas after optional whitespace", () => {
  for (const value of ["=1+1", "+SUM(A1:A2)", "-2+3", "@SUM(A1)", "  =1+1", "\t+1"]) {
    assert.equal(escapeCsvCell(value), '"' + "'" + value + '"');
  }
});

test("keeps safe values unchanged and handles nullish input", () => {
  assert.equal(escapeCsvCell("P1kacz"), '"P1kacz"');
  assert.equal(escapeCsvCell(null), '""');
  assert.equal(escapeCsvCell(undefined), '""');
});
