# @ayasofyazilim-clomerce/sdk-generator

Generates typed TypeScript clients from the OpenAPI documents of an ABP gateway,
and one `"use server"` file per OpenAPI tag, so an app does not write a server
action by hand for each endpoint.

## Install

Published to GitHub Packages, so the consuming repo needs the scope mapped in
its `.npmrc`:

```
@ayasofyazilim-clomerce:registry=https://npm.pkg.github.com
```

Authentication belongs in your own `~/.npmrc`, never in the repo:

```
//npm.pkg.github.com/:_authToken=<PAT with read:packages>
```

```bash
pnpm add -D --save-exact @ayasofyazilim-clomerce/sdk-generator
```

It needs Node.js 22.18 or newer.

## Use

This package is a library. Each consuming repo keeps its own small `index.mjs`
next to its `API_LIST.json`, because that list is repo-specific:

```js
import SDKGenerator from "@ayasofyazilim-clomerce/sdk-generator";
import API_LIST from "./API_LIST.json" with { type: "json" };

await SDKGenerator.generateApi({
  api_list: API_LIST,
  base_url: "https://dev-api.example.com",
  namespace: "Acme.Shop",
  actions: {
    outDir: "../actions/core",
    runtimeImport: "@repo/core-api/runtime",
    sdkImport: (service) => `@repo/core-api/${service}/sdk.gen`,
    typesImport: (service) => `@repo/core-api/${service}`,
  },
});
```

| Option | |
| --- | --- |
| `api_list` | The services: `input` is the path before `/swagger/v1/swagger.json`, `output` the name before `Service`. Optional: `port`, `tags` (only these tags get actions), `actionsDir` (another folder for this service's actions) and `inputFile` (a local document instead of the gateway) |
| `base_url`, `webgateway_port` | The gateway |
| `outDir` | Where the clients go. Default: the working directory |
| `namespace` | The product's root namespace. It is dropped from the schema names |
| `actions` | Where the server actions go and what they import. Without it, only the clients are written. `skipTags` replaces the default list of skipped tags |

## Output

```
<outDir>/client, core                one shared fetch client
<outDir>/<Service>/types.gen.ts      types
<outDir>/<Service>/schemas.gen.ts    $ schemas, for forms and grids
<outDir>/<Service>/sdk.gen.ts        one function per endpoint
<outDir>/<Service>/client.gen.ts     the client that sdk.gen.ts falls back to
<outDir>/<Service>/index.ts          exports the types and the schemas
<actions.outDir>/<Service>/<tag>.gen.ts
```

Every run replaces the folder of a service, and the `*.gen.ts` files in its
actions folder. Other files in the actions folder stay.

### Server actions

```ts
export async function getApiIdentityRoles(
  input?: ActionInput<GetApiIdentityRolesData>
) {
  return call(sdk.getApiIdentityRoles<false>, input, { service: "IdentityService", query: ["filter", "maxResultCount"] });
}
```

The app owns `call` and `ActionInput` (`runtimeImport`). `call` builds the client
with the session, turns errors into an answer and writes the log.

**The arguments of a server action come from the browser.** `call` must pass on
only `body`, `path` and `query`. Otherwise a caller can set `baseUrl` and have
the user's token sent to another host. Of `query`, it must pass on only the names
in the third argument, the parameters that the endpoint documents: a page hands
over everything that is in the address bar.

The tags that every ABP service repeats (`AbpApiDefinition`,
`AbpApplicationConfiguration`, `AbpApplicationLocalization`) get no actions.
Their functions are still in `sdk.gen.ts`.

### Names without the product's namespace

Every product has the same base services under another root namespace. With
`namespace: "Acme.Shop"`, `Acme.Shop.IdentityService.UserDto` becomes
`IdentityService_UserDto`, so shared code compiles against the clients of any
product. The run stops when two schemas would get the same name.

### Query names are camelCase

ABP documents `MaxResultCount` and binds it without regard to case. The types say
`maxResultCount`, as pages and grids write it in the URL.

### The `$` schemas are written out

Forms and grids read `properties` directly, so references are resolved.

- A schema that contains itself gets `{ type: "object" }` for the inner one.
- A documented enum or object field arrives as `{ allOf: [type], description }`,
  because OpenAPI 3.0 ignores the siblings of a `$ref`. It becomes the type
  itself. An `allOf` with more than one member
  stays as it is.
- Exclusive bounds are written as JSON Schema writes them, because form
  validators reject the booleans of OpenAPI 3.0. `minimum: 0` with
  `exclusiveMinimum: true` becomes `exclusiveMinimum: 0`. A `false`, or a
  `true` without a `minimum`, sets no bound and is left out. The same goes for
  `exclusiveMaximum` and `maximum`.
- The `description` keyword is left out. It is the backend's API documentation,
  in one language, and forms would show it as help text. It stays in
  `types.gen.ts`, as comments.

## Coming from 0.1.x

0.1.x generated one class per service on hey-api's legacy client. 0.2.0 is
another client, not a drop-in update:

| 0.1.x | 0.2.0 |
| --- | --- |
| `new IdentityServiceClient({ TOKEN, BASE })` | a client from `client/`, passed as an option |
| `client.role.getApiIdentityRoles({ filter })` | `getApiIdentityRoles({ client, query: { filter } })` |
| `{ id, requestBody }` | `{ path: { id }, body }` |
| the answer, or a thrown `ApiError` | `{ data, error, request, response }` |
| `"[Circular]"` in a `$` schema | `{ type: "object" }` |

Generate 0.2.0 into another folder and move one service at a time.

## Release

Push a tag on the merge commit; the `publish` workflow tests and publishes to
GitHub Packages. The tag must match the version in `package.json`:

```bash
git tag v0.2.0
git push origin v0.2.0
```

## Pinned versions

- **`@hey-api/openapi-ts` 0.99.0.** `lib/actions.mjs` reads the generated
  `sdk.gen.ts`, and `lib/client-bundle.mjs` expects its folders. Both stop the
  run when the output has another shape, so run `npm test` after a bump.
- **`@apidevtools/swagger-parser` 13.0.0.** `10.1.0` does not know OpenAPI
  `3.0.4`, which the gateway serves. The exact pin keeps a stale lockfile from
  bringing it back.
