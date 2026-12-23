import { test } from "node:test";
import assert from "node:assert/strict";
import { groupByTag, parseSdkFunctions, tagFileName } from "../lib/actions.mjs";
import { rewriteBundleImports } from "../lib/client-bundle.mjs";
import {
  cutCycles,
  exclusiveBoundsAsNumbers,
  renderSchemasFile,
  schemaConstName,
  withoutDescriptions,
} from "../lib/schemas.mjs";
import { camelCaseQueryNames, stripNamespace } from "../lib/spec.mjs";

test("query names become camelCase, other parameters and the input stay", () => {
  const spec = {
    paths: {
      "/api/roles/{Id}": {
        parameters: [
          { name: "X-Trace", in: "header" },
          { name: "Sorting", in: "query" },
        ],
        get: {
          tags: ["Role"],
          parameters: [
            { name: "MaxResultCount", in: "query" },
            { name: "Input.SkipCount", in: "query" },
            { name: "Id", in: "path" },
          ],
        },
      },
    },
  };
  const before = structuredClone(spec);
  const item = camelCaseQueryNames(spec).paths["/api/roles/{Id}"];
  assert.deepEqual(item.parameters.map((p) => p.name), ["X-Trace", "sorting"]);
  assert.deepEqual(item.get.parameters.map((p) => p.name), ["maxResultCount", "input.skipCount", "Id"]);
  assert.deepEqual(spec, before);
});

test("a shared parameter stops the run, because its name would not change", () => {
  const spec = { paths: { "/a": { get: { parameters: [{ $ref: "#/components/parameters/Filter" }] } } } };
  assert.throws(() => camelCaseQueryNames(spec), /shared parameters are not supported/);
});

test("the product's namespace leaves names and references", () => {
  const spec = {
    paths: { "/x": { get: { schema: { $ref: "#/components/schemas/Acme.Shop.A.UserDto" } } } },
    components: {
      schemas: {
        "Acme.Shop.A.UserDto": { properties: { role: { $ref: "#/components/schemas/Volo.Abp.RoleDto" } } },
        "Volo.Abp.RoleDto": { description: "Acme.Shop.A.UserDto" },
      },
    },
  };
  assert.deepEqual(stripNamespace(spec, "Acme.Shop"), {
    paths: { "/x": { get: { schema: { $ref: "#/components/schemas/A.UserDto" } } } },
    components: {
      schemas: {
        "A.UserDto": { properties: { role: { $ref: "#/components/schemas/Volo.Abp.RoleDto" } } },
        "Volo.Abp.RoleDto": { description: "Acme.Shop.A.UserDto" },
      },
    },
  });
  assert.equal(stripNamespace(spec, undefined), spec);
});

test("two schemas with the same short name stop the run", () => {
  const spec = { components: { schemas: { "Acme.A.B": {}, "A.B": {} } } };
  assert.throws(() => stripNamespace(spec, "Acme"), /two schemas are named "A\.B"/);
});

test("constant names", () => {
  assert.equal(schemaConstName("Volo.Abp.Identity.IdentityRoleDto"), "$Volo_Abp_Identity_IdentityRoleDto");
});

test("a schema inside itself becomes a valid stub, a shared one is kept", () => {
  const node = { type: "object", properties: {} };
  node.properties.children = { type: "array", items: node };
  assert.deepEqual(cutCycles(node).properties.children.items, { type: "object" });
  const shared = { type: "string" };
  assert.deepEqual(cutCycles({ a: shared, b: [shared] }), { a: shared, b: [shared] });
});

test("the documentation is removed, a field named description is not", () => {
  const schema = {
    description: "A type.",
    properties: {
      description: { type: "string", description: "The text." },
      tags: { items: { description: "A tag.", properties: { properties: { description: "Odd name." } } } },
      settings: { default: { description: "data" }, additionalProperties: { description: "A value." } },
    },
    oneOf: [{ description: "One." }],
  };
  assert.deepEqual(withoutDescriptions(schema), {
    properties: {
      description: { type: "string" },
      tags: { items: { properties: { properties: {} } } },
      settings: { default: { description: "data" }, additionalProperties: {} },
    },
    oneOf: [{}],
  });
});

test("schemas are rendered as constants and flattened", () => {
  const source = renderSchemasFile({ "A.B": { allOf: [{ type: "string" }], description: "x", nullable: true } });
  assert.match(source, /export const \$A_B = \{\n  "type": "string",\n  "nullable": true\n\} as const;/);
});

test("an exclusive bound takes the value of its inclusive one", () => {
  assert.deepEqual(
    exclusiveBoundsAsNumbers({
      type: "number",
      minimum: 0,
      exclusiveMinimum: true,
      maximum: 100,
      exclusiveMaximum: true,
    }),
    { type: "number", exclusiveMinimum: 0, exclusiveMaximum: 100 },
  );
});

test("an exclusive bound that is false, or has no value, is dropped", () => {
  assert.deepEqual(
    exclusiveBoundsAsNumbers({ type: "number", minimum: 1, exclusiveMinimum: false, exclusiveMaximum: true }),
    { type: "number", minimum: 1 },
  );
});

test("a numeric exclusive bound stays", () => {
  const schema = { type: "number", minimum: 0, exclusiveMinimum: 1, exclusiveMaximum: 9 };
  assert.deepEqual(exclusiveBoundsAsNumbers(schema), schema);
});

test("bounds are written as numbers in properties, items and allOf members", () => {
  const bound = { type: "integer", minimum: 0, exclusiveMinimum: true };
  assert.deepEqual(
    exclusiveBoundsAsNumbers({
      type: "object",
      properties: { size: bound, sizes: { type: "array", items: bound } },
      allOf: [bound, { type: "integer" }],
    }),
    {
      type: "object",
      properties: {
        size: { type: "integer", exclusiveMinimum: 0 },
        sizes: { type: "array", items: { type: "integer", exclusiveMinimum: 0 } },
      },
      allOf: [{ type: "integer", exclusiveMinimum: 0 }, { type: "integer" }],
    },
  );
});

test("property names, data and extensions keep their bound keywords", () => {
  const data = { minimum: 0, exclusiveMinimum: true };
  const schema = {
    type: "object",
    properties: {
      minimum: { type: "number" },
      exclusiveMinimum: { type: "boolean" },
      range: { type: "object", default: data, example: data, enum: [data], "x-range": data },
    },
  };
  assert.deepEqual(exclusiveBoundsAsNumbers(schema), schema);
});

test("the bounds' input is not changed", () => {
  const schema = { properties: { size: { minimum: 0, exclusiveMinimum: true } } };
  const before = structuredClone(schema);
  exclusiveBoundsAsNumbers(schema);
  assert.deepEqual(schema, before);
});

test("a wrapper's exclusive bound applies to the minimum of the type it wraps", () => {
  const source = renderSchemasFile({
    "A.B": { allOf: [{ type: "number", minimum: 0 }], exclusiveMinimum: true, description: "x" },
  });
  assert.match(source, /export const \$A_B = \{\n  "type": "number",\n  "exclusiveMinimum": 0\n\} as const;/);
});

test("an SDK function that is not recognised stops the run", () => {
  assert.throws(() => parseSdkFunctions("export const x = 1;\n"), /recognised 0 of 1/);
});

test("the error names the functions that were not recognised", () => {
  const sdk = `export const getRoles = <ThrowOnError extends boolean = false>(options?: Options<GetRolesData, ThrowOnError>) => (options?.client ?? client).get<GetRolesResponses, unknown, ThrowOnError>({ url: '/api/roles', ...options });
export const getFirst = 1;
export const getSecond = 2;
`;
  assert.throws(() => parseSdkFunctions(sdk), {
    message: "sdk-generator: recognised 1 of 3 SDK functions in sdk.gen.ts. Not recognised: getFirst, getSecond.",
  });
});

test("tag file names", () => {
  assert.equal(tagFileName("ClaimType"), "claim-type");
  assert.equal(tagFileName("Gdpr Custom"), "gdpr-custom");
  assert.equal(tagFileName(""), "default");
});

test("functions are grouped by tag, and excluded tags are left out", () => {
  const spec = {
    paths: {
      "/a": {
        parameters: [{ name: "shared", in: "query" }],
        get: {
          tags: ["One"],
          parameters: [
            { name: "filter", in: "query" },
            { name: "X-Trace", in: "header" },
          ],
        },
        post: { tags: ["Two"] },
      },
      "/b": { get: { tags: ["One"] } },
    },
  };
  const fn = (name, method, url) => ({ name, method, url });
  const functions = [fn("a", "get", "/a"), fn("b", "post", "/a"), fn("c", "get", "/b")];
  const groups = groupByTag(functions, spec, (tag) => tag !== "Two");
  assert.deepEqual([...groups].map(([tag, fns]) => [tag, fns.map((f) => f.name)]), [["one", ["a", "c"]]]);
  assert.deepEqual(groups.get("one").map((f) => f.queryNames), [["shared", "filter"], []]);
  assert.throws(() => groupByTag([fn("d", "put", "/a")], spec), /d \(put \/a\) is not in the spec/);
});

test("only the bundle's imports are rewritten", () => {
  assert.equal(
    rewriteBundleImports(`import a from './client'; import b from "./core/x.gen"; import c from './client.gen';`),
    `import a from '../client'; import b from "../core/x.gen"; import c from './client.gen';`,
  );
});
