import { createClient } from "@hey-api/openapi-ts";
import SwaggerParser from "@apidevtools/swagger-parser";
import fs from "node:fs";
import path from "node:path";
import {
  groupByTag,
  parseSdkFunctions,
  renderActionsFile,
  tagFileName,
} from "./lib/actions.mjs";
import { centralizeClientBundle } from "./lib/client-bundle.mjs";
import { renderSchemasFile } from "./lib/schemas.mjs";
import { camelCaseQueryNames, stripNamespace } from "./lib/spec.mjs";

/**
 * Tags that every ABP service repeats. No screen calls them per service, and an
 * action for each copy would only expose more endpoints.
 */
export const ABP_FRAMEWORK_TAGS = [
  "AbpApiDefinition",
  "AbpApplicationConfiguration",
  "AbpApplicationLocalization",
];

export function clean_URL(url) {
  return url.replace(/\/\//g, "/").replace(/:\//g, "://");
}

async function readSpec(api, base_url, webgateway_port) {
  if (api.inputFile) return JSON.parse(fs.readFileSync(api.inputFile, "utf8"));
  const url = clean_URL(
    `${base_url + (api.port || webgateway_port)}/${api.input}/swagger/v1/swagger.json`,
  );
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`sdk-generator: ${url} answered HTTP ${response.status}.`);
  }
  return response.json();
}

/**
 * Generates a typed client for each service in `api_list` and, with `actions`,
 * one `"use server"` file per OpenAPI tag. README.md describes the options.
 */
export async function generateApi({
  api_list,
  base_url,
  webgateway_port = "",
  outDir = ".",
  namespace,
  actions,
}) {
  for (const api of api_list) {
    const service = `${api.output}Service`;
    const serviceDir = path.join(outDir, service);
    const spec = stripNamespace(
      camelCaseQueryNames(await readSpec(api, base_url, webgateway_port)),
      namespace,
    );

    fs.rmSync(serviceDir, { recursive: true, force: true });
    // The references stay in place, so types keep their names and a recursive
    // type stays recursive.
    await createClient({
      input: structuredClone(spec),
      logs: { level: "warn" },
      output: {
        path: serviceDir,
        // The default, ".js", passes tsc and fails the Next.js build.
        module: { extension: "" },
        // Otherwise any tsconfig.json in a parent folder changes the output.
        tsConfigPath: null,
      },
      plugins: [
        "@hey-api/client-fetch",
        // Keeps `Volo_Abp_Identity_UserDto` from becoming `VoloAbpIdentityUserDto`.
        { name: "@hey-api/typescript", definitions: { case: "preserve" } },
        { name: "@hey-api/sdk" },
      ],
    });

    const { components } = await SwaggerParser.dereference(
      structuredClone(spec),
    );
    fs.writeFileSync(
      path.join(serviceDir, "schemas.gen.ts"),
      renderSchemasFile(components?.schemas ?? {}),
    );
    // Types and schemas only, so a client component can import them. The SDK
    // functions are server code and are imported from `sdk.gen`.
    fs.writeFileSync(
      path.join(serviceDir, "index.ts"),
      `export * from "./types.gen";\nexport * from "./schemas.gen";\n`,
    );
    centralizeClientBundle(outDir, serviceDir);

    if (actions) writeActions({ api, service, serviceDir, spec, actions });
    console.log(`✅ ${service}`);
  }
}

function writeActions({ api, service, serviceDir, spec, actions }) {
  const skipTags = actions.skipTags ?? ABP_FRAMEWORK_TAGS;
  const groups = groupByTag(
    parseSdkFunctions(
      fs.readFileSync(path.join(serviceDir, "sdk.gen.ts"), "utf8"),
    ),
    spec,
    (tag) => (api.tags ? api.tags.includes(tag) : !skipTags.includes(tag)),
  );
  for (const tag of api.tags ?? []) {
    if (!groups.has(tagFileName(tag))) {
      throw new Error(`sdk-generator: ${service} has no tag "${tag}".`);
    }
  }
  const dir = path.join(api.actionsDir ?? actions.outDir, service);
  fs.mkdirSync(dir, { recursive: true });
  // A tag that left the spec must not leave its actions behind. Hand-written
  // files in the same folder stay.
  for (const file of fs.readdirSync(dir)) {
    if (file.endsWith(".gen.ts")) fs.rmSync(path.join(dir, file));
  }
  for (const [tag, functions] of groups) {
    fs.writeFileSync(
      path.join(dir, `${tag}.gen.ts`),
      renderActionsFile({
        functions,
        service,
        runtimeImport: actions.runtimeImport,
        sdkImport: actions.sdkImport(service),
        typesImport: actions.typesImport(service),
      }),
    );
  }
}

export function filterApiListByOutput({ api_list, outputs, type = "include" }) {
  if (type === "include") {
    return api_list.filter((item) => outputs.includes(item.output));
  }
  return api_list.filter((item) => !outputs.includes(item.output));
}
