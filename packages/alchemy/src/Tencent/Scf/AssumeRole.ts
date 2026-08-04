import * as sts from "@distilled.cloud/tencent/sts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Binding from "../../Binding.ts";

export interface AssumeRoleRequest extends Omit<sts.AssumeRoleRequest, ""> {}

/**
 * Runtime capability: assume a Tencent CAM role and receive temporary
 * credentials. Bind this to a function in its init phase to get a callable
 * that returns `{ TmpSecretId, TmpSecretKey, Token, ExpiredTime }` — the
 * Tencent equivalent of AWS `sts:AssumeRole`.
 *
 * No cloud resource is created; the capability is purely runtime. The caller
 * provides the distilled `TencentCredentials` + `HttpClient` services.
 * @binding
 * @section Assuming a Role
 * @example Assume a Role at Runtime
 * ```typescript
 * // init — bind the operation
 * const assumeRole = yield* Tencent.Scf.AssumeRole;
 *
 * // runtime — get temporary credentials
 * const creds = yield* assumeRole({
 *   RoleArn: "qcs::cam::uin/12345678:role/test-role",
 *   RoleSessionName: "alchemy-session",
 * });
 * ```
 */
export interface AssumeRole extends Binding.Service<
  AssumeRole,
  "Tencent.Scf.AssumeRole",
  (
    request: AssumeRoleRequest,
  ) => Effect.Effect<
    sts.AssumeRoleResponse,
    sts.TencentOpError,
    sts.TencentOpContext
  >
> {}

export const AssumeRole = Binding.Service<AssumeRole>("Tencent.Scf.AssumeRole");

/**
 * Native binding layer: STS is hostless (no env vars to register); the
 * capability is provided on the SCF Function host so runtime code can call it.
 */
export const AssumeRoleBinding = Layer.effect(
  AssumeRole,
  Effect.gen(function* () {
    return Effect.fn(function* (request: AssumeRoleRequest) {
      return yield* sts.assumeRole(request);
    });
  }),
);
