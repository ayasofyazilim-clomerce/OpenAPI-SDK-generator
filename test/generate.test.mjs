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

test("an action passes its input to the runtime", () => {
  const source = read("project", "MiniService", "role.gen.ts");
  assert.ok(source.startsWith(`"use server";\n`));
  assert.match(
    source,
    /export async function deleteApiMiniRolesById\(\n  input: ActionInput<DeleteApiMiniRolesByIdData>\n\) \{\n  return call\(sdk\.deleteApiMiniRolesById<false>, input\);\n\}/,
  );
  assert.match(source, /input\?: ActionInput<GetApiMiniRolesData>/);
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
    description: "The kind of the role.",
  });
  assert.deepEqual(schemas.$MiniService_NodeDto.properties, {
    children: { type: "array", items: { type: "object" } },
    parent: { type: "object", description: "The parent." },
  });
});

test("the output type-checks and has no .js imports", () => {
  // The smallest runtime with the shape that the actions need.
  fs.writeFileSync(
    path.join(root, "runtime.ts"),
    `export type ActionInput<T> = Pick<T, Extract<keyof T, "body" | "path" | "query">>;
export async function call<I, R>(fn: (options: I) => Promise<R>, input?: I): Promise<R> {
  return fn(input as I);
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
