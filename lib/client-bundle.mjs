import fs from "node:fs";
import path from "node:path";

const BUNDLE = ["client", "core"];

/** Points a service's imports at the shared bundle: `./client` → `../client`. */
export function rewriteBundleImports(source) {
  return source.replace(/(['"])\.\/(client|core)(?=['"/])/g, "$1../$2");
}

/**
 * Moves a service's copy of hey-api's fetch client to `outDir`, so all services
 * share one. The copies are identical: they hold no spec data.
 */
export function centralizeClientBundle(outDir, serviceDir) {
  for (const folder of BUNDLE) {
    const own = path.join(serviceDir, folder);
    if (!fs.existsSync(own)) {
      throw new Error(
        `sdk-generator: ${own} was not generated. hey-api's output changed.`,
      );
    }
    const shared = path.join(outDir, folder);
    fs.rmSync(shared, { recursive: true, force: true });
    fs.cpSync(own, shared, { recursive: true });
    fs.rmSync(own, { recursive: true, force: true });
  }
  for (const file of fs.readdirSync(serviceDir)) {
    if (!file.endsWith(".ts")) continue;
    const filePath = path.join(serviceDir, file);
    fs.writeFileSync(
      filePath,
      rewriteBundleImports(fs.readFileSync(filePath, "utf8")),
    );
  }
}
