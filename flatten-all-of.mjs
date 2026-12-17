// Keywords that describe a field rather than restrict it. A field's own value
// replaces the one of the type it points at.
const ANNOTATIONS = new Set([
  "default",
  "deprecated",
  "description",
  "example",
  "externalDocs",
  "nullable",
  "readOnly",
  "title",
  "writeOnly",
]);

const isObject = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Turns `{ allOf: [type], description }` into the type itself with that
 * description, at every level of a schema.
 *
 * OpenAPI 3.0 ignores the siblings of a `$ref`, so a backend that documents a
 * field of an enum or object type has to wrap the reference in an `allOf` with
 * one member. The wrapper carries no meaning of its own, but code that reads
 * `schema.properties.x.enum` or `.properties` finds nothing behind it.
 *
 * Left as they are:
 * - an `allOf` with more than one member: that is a real composition;
 * - a member that is not a schema object, such as the "[Circular]" stub;
 * - a wrapper whose own keyword restricts the type in another way: both must
 *   hold, so neither can replace the other.
 *
 * Expects a tree, as JSON.parse gives. Run it after the cycles are cut.
 */
export function flattenSingleAllOf(node) {
  if (Array.isArray(node)) return node.map(flattenSingleAllOf);
  if (!isObject(node)) return node;

  const flat = Object.fromEntries(
    Object.entries(node).map(([key, value]) => [key, flattenSingleAllOf(value)]),
  );
  if (!Array.isArray(flat.allOf) || flat.allOf.length !== 1) return flat;

  const { allOf, ...own } = flat;
  const [member] = allOf;
  if (!isObject(member)) return flat;
  const conflicts = Object.keys(own).some(
    (key) =>
      key in member &&
      !ANNOTATIONS.has(key) &&
      JSON.stringify(own[key]) !== JSON.stringify(member[key]),
  );
  return conflicts ? flat : { ...member, ...own };
}
