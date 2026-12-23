import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateApi } from "../generator.mjs";

const fixture = fileURLToPath(new URL("./fixtures/mini-abp.json", import.meta.url));
const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc");
let root;
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), "utf8");

before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "sdkgen-"));
  // Left by an earlier run, and written by hand next to the generated files.
  const project = path.join(root, "project", "MiniService");
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(project, "old-tag.gen.ts"), "");
  fs.writeFileSync(path.join(project, "by-hand.ts"), "export {};\n");
  await generateApi({
    api_list: [
      { inputFile: fixture, output: "Mini", actionsDir: path.join(root, "project") },
      { inputFile: fixture, output: "Other" },
    ],
    outDir: path.join(root, "api"),
    namespace: "Acme.Shop",
    actions: {
      outDir: path.join(root, "core-actions"),
      runtimeImport: "../../runtime",
      sdkImport: (service) => `../../api/${service}/sdk.gen`,
      typesImport: (service) => `../../api/${service}`,
    },
  });
});
after(() => fs.rmSync(root, { recursive: true, force: true }));

test("all services share one fetch client", () => {
  assert.deepEqual(fs.readdirSync(path.join(root, "api")).sort(), [
    "MiniService",
    "OtherService",
    "client",
    "core",
  ]);
  assert.equal(fs.existsSync(path.join(root, "api", "MiniService", "client")), false);
});

test("actions go to the service's own folder, one file per tag, without the ABP tags", () => {
  assert.deepEqual(fs.readdirSync(path.join(root, "project", "MiniService")).sort(), [
    "by-hand.ts",
    "role.gen.ts",
    "tree-node.gen.ts",
  ]);
  assert.deepEqual(fs.readdirSync(path.join(root, "core-actions")), ["OtherService"]);
});

test("a service can list the tags that get actions", async () => {
  const run = (tags) =>
    generateApi({
      api_list: [{ inputFile: fixture, output: "Mini", tags }],
      outDir: path.join(root, "some", "api"),
      actions: {
        outDir: path.join(root, "some", "actions"),
        runtimeImport: "../../../runtime",
        sdkImport: (service) => `../../api/${service}/sdk.gen`,
        typesImport: (service) => `../../api/${service}`,
      },
    });
  await run(["TreeNode"]);
  assert.deepEqual(fs.readdirSync(path.join(root, "some", "actions", "MiniService")), ["tree-node.gen.ts"]);
  await assert.rejects(run(["Rolle"]), /MiniService has no tag "Rolle"/);
});

test("an action passes its input to the runtime", () => {
  const source = read("project", "MiniService", "role.gen.ts");
  assert.ok(source.startsWith(`"use server";\n`));
  assert.match(
    source,
    /export async function deleteApiMiniRolesById\(\n  input: ActionInput<DeleteApiMiniRolesByIdData>\n\) \{\n  return call\(sdk\.deleteApiMiniRolesById<false>, input, \{"service":"MiniService","query":\[\]\}\);\n\}/,
  );
  assert.match(source, /input\?: ActionInput<GetApiMiniRolesData>/);
  assert.ok(source.includes(`sdk.getApiMiniRoles<false>, input, {"service":"MiniService","query":["filter","maxResultCount"]})`));
});

// hey-api prints the options of an anonymous GET without a body on one line.
test("an anonymous GET without a body gets an action", () => {
  assert.match(
    read("project", "MiniService", "role.gen.ts"),
    /export async function getApiMiniRolesCount\(\n  input\?: ActionInput<GetApiMiniRolesCountData>\n\)/,
  );
});

test("types have the short names and camelCase query names", () => {
  const types = read("api", "MiniService", "types.gen.ts");
  assert.match(types, /export type MiniService_RoleCreateDto = /);
  assert.doesNotMatch(types, /Acme/);
  assert.match(types, /query\?: \{\s+filter\?: string;\s+maxResultCount\?: number;/);
});

test("schemas are flat and cycles are valid stubs", () => {
  const schemas = {};
  new Function(
    "out",
    read("api", "MiniService", "schemas.gen.ts")
      .replace(/^export const (\$\w+) =/gm, "out.$1 =")
      .replaceAll("as const", ""),
  )(schemas);
  assert.deepEqual(schemas.$MiniService_RoleCreateDto.properties.kind, {
    enum: [1, 2],
    type: "integer",
    format: "int32",
  });
  assert.deepEqual(schemas.$MiniService_RoleCreateDto.properties.weight, {
    maximum: 100,
    exclusiveMinimum: 0,
    type: "number",
  });
  assert.deepEqual(schemas.$MiniService_NodeDto.properties, {
    children: { type: "array", items: { type: "object" } },
    parent: { type: "object" },
  });
});

test("the output type-checks and has no .js imports", () => {
  // The smallest runtime with the contract of README.md: `call` adds the client.
  fs.writeFileSync(
    path.join(root, "runtime.ts"),
    `import { createClient, type Client } from "./api/client";

export type ActionInput<T> = Pick<T, Extract<keyof T, "body" | "path" | "query">>;
type Result = { data?: unknown; error?: unknown };
type DataOf<R> = R extends { error: undefined; data: infer D } ? D : never;
export async function call<I extends object, R extends Result>(
  fn: (options: I & { client: Client }) => Promise<R>,
  input: ActionInput<I> | undefined,
  endpoint: { service: string; query: readonly string[] },
): Promise<DataOf<R> | undefined> {
  const values = (input as { query?: Record<string, unknown> } | undefined)?.query ?? {};
  const query = Object.fromEntries(endpoint.query.map((name) => [name, values[name]]));
  const result = await fn({ ...input, query, client: createClient() } as unknown as I & { client: Client });
  return result.data as DataOf<R> | undefined;
}
`,
  );
  fs.writeFileSync(
    path.join(root, "usage.ts"),
    `import { deleteApiMiniRolesById, getApiMiniRoles } from "./project/MiniService/role.gen";

export async function usage(): Promise<string | undefined> {
  const roles = await getApiMiniRoles({ query: { maxResultCount: 1 } });
  // @ts-expect-error the types of the answer reach the caller
  roles?.nothing;
  // @ts-expect-error a browser must not choose the host
  await getApiMiniRoles({ baseUrl: "https://other.example" });
  // @ts-expect-error the id is required
  await deleteApiMiniRolesById();
  return roles?.items?.[0]?.name;
}
`,
  );
  for (const file of fs.readdirSync(root, { recursive: true })) {
    if (file.endsWith(".ts")) assert.doesNotMatch(read(file), /from ['"][^'"]+\.js['"]/, file);
  }
  fs.writeFileSync(
    path.join(root, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        target: "es2022",
        module: "esnext",
        moduleResolution: "bundler",
        lib: ["es2022", "dom", "dom.iterable"],
        types: [],
      },
      include: ["**/*.ts"],
    }),
  );
  execFileSync(process.execPath, [tsc, "-p", root], { stdio: "pipe", encoding: "utf8" });
});
