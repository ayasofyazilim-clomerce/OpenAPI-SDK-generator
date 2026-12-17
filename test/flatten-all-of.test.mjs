import { test } from "node:test";
import assert from "node:assert/strict";
import { flattenSingleAllOf } from "../lib/flatten-all-of.mjs";

const STATE = { enum: [1, 2], type: "integer", description: "The state.", format: "int32" };

test("a documented enum field becomes the enum with the field's description", () => {
  assert.deepEqual(
    flattenSingleAllOf({ properties: { state: { allOf: [STATE], description: "The state of the order." } } }),
    { properties: { state: { ...STATE, description: "The state of the order." } } },
  );
});

test("a wrapper without siblings becomes the type, with its own description", () => {
  assert.deepEqual(flattenSingleAllOf({ allOf: [STATE] }), STATE);
});

test("nullable on the wrapper is kept", () => {
  assert.deepEqual(flattenSingleAllOf({ allOf: [STATE], nullable: true }), { ...STATE, nullable: true });
});

test("wrappers inside wrappers, arrays and items are flattened", () => {
  assert.deepEqual(
    flattenSingleAllOf({
      allOf: [{ type: "object", properties: { list: { type: "array", items: { allOf: [STATE] } } } }],
      description: "Outer",
    }),
    { type: "object", properties: { list: { type: "array", items: STATE } }, description: "Outer" },
  );
});

test("an allOf with more than one member stays, and its members are flattened", () => {
  assert.deepEqual(flattenSingleAllOf({ allOf: [{ allOf: [STATE] }, { type: "object" }] }), {
    allOf: [STATE, { type: "object" }],
  });
});

test("a cut cycle stays as it is", () => {
  const node = { allOf: ["[Circular]"], description: "The parent." };
  assert.deepEqual(flattenSingleAllOf(node), node);
});

test("a wrapper that restricts the type differently stays", () => {
  const node = { allOf: [{ type: "string", maxLength: 10 }], maxLength: 5 };
  assert.deepEqual(flattenSingleAllOf(node), node);
});

test("a property that is named allOf is not a wrapper", () => {
  const node = { properties: { allOf: { type: "string" } } };
  assert.deepEqual(flattenSingleAllOf(node), node);
});

test("the input is not changed", () => {
  const node = { allOf: [{ ...STATE }], description: "x" };
  const before = structuredClone(node);
  flattenSingleAllOf(node);
  assert.deepEqual(node, before);
});
