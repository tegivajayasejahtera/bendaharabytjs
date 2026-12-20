import test from "node:test";
import assert from "node:assert/strict";
import { csvField } from "../../src/export/csv.js";

test("csvField: string fields starting with = + - @ TAB CR are guard-prefixed; numbers are not", () => {
  assert.equal(csvField("=1+2"), "'=1+2");
  assert.equal(csvField("+SUM(A1)"), "'+SUM(A1)");
  assert.equal(csvField("-1+2"), "'-1+2");
  assert.equal(csvField("@import"), "'@import");
  assert.equal(csvField("\t=x"), "'\t=x");
  assert.equal(csvField("\r=x"), "\"'\r=x\"");
  assert.equal(csvField("plain"), "plain");
  assert.equal(csvField("= with space"), "'= with space");
  // numbers / amounts stay prefix-free and unquoted
  assert.equal(csvField(12345), "12345");
  assert.equal(csvField(-50000), "-50000");
  assert.equal(csvField(0), "0");
  assert.equal(csvField(null), "");
  assert.equal(csvField(undefined), "");
});

test("csvField: a =HYPERLINK note is guarded inside the quoted field", () => {
  const note = csvField('=HYPERLINK("x")');
  assert.ok(note.startsWith('"'), "quoted because it contains a double-quote");
  assert.ok(note.startsWith("\"'="), "cell content begins with '=");
});
