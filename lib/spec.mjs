const REF_PREFIX = "#/components/schemas/";

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

/**
 * Gives every query parameter a camelCase name: `MaxResultCount` becomes
 * `maxResultCount`, `Input.SkipCount` becomes `input.skipCount`.
 *
 * ABP documents query names in PascalCase but binds them without regard to
 * case, and pages and grids put camelCase names in the URL. Returns a copy.
 */
export function camelCaseQueryNames(spec) {
  const copy = structuredClone(spec);
  for (const item of Object.values(copy.paths ?? {})) {
    const operations = Object.values(item).filter(
      (value) => value && typeof value === "object" && !Array.isArray(value),
    );
    for (const { parameters } of [item, ...operations]) {
      for (const parameter of parameters ?? []) {
        if (parameter.$ref) {
          throw new Error(
            `sdk-generator: shared parameters are not supported (${parameter.$ref}).`,
          );
        }
        if (parameter.in !== "query") continue;
        parameter.name = parameter.name.split(".").map(lowerFirst).join(".");
      }
    }
  }
  return copy;
}

/**
 * Drops a product's root namespace from its schema names:
 * `Acme.Shop.IdentityService.UserDto` becomes `IdentityService.UserDto`.
 *
 * Every product has the same base services under another root namespace.
 * Without it, code that uses those services compiles against the clients of any
 * product. Returns a copy. Throws when two schemas would get the same name.
 */
export function stripNamespace(spec, namespace) {
  if (!namespace) return spec;
  const prefix = `${namespace}.`;
  const rename = (name) =>
    name.startsWith(prefix) ? name.slice(prefix.length) : name;

  const schemas = {};
  for (const [name, schema] of Object.entries(spec.components?.schemas ?? {})) {
    const short = rename(name);
    if (short in schemas) {
      throw new Error(
        `sdk-generator: without the namespace "${namespace}", two schemas are named "${short}".`,
      );
    }
    schemas[short] = schema;
  }

  return JSON.parse(
    JSON.stringify({
      ...spec,
      components: { ...spec.components, schemas },
    }),
    (key, value) =>
      key === "$ref" && typeof value === "string" && value.startsWith(REF_PREFIX)
        ? REF_PREFIX + rename(value.slice(REF_PREFIX.length))
        : value,
  );
}
