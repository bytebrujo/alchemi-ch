import * as sts from "@distilled.cloud/tencent/sts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Binding from "../../Binding.ts";

export interface GetFederationTokenRequest extends Omit<
  sts.GetFederationTokenRequest,
  ""
> {}

/**
 * Runtime capability: request temporary credentials for a federated user.
 * The Tencent equivalent of AWS `sts:GetFederationToken` — used by proxy
 * applications that centrally mint temporary credentials and distribute
 * them to distributed terminal applications.
 *
 * No cloud resource is created; the capability is purely runtime. The caller
 * provides the distilled `TencentCredentials` + `HttpClient` services.
 * @binding
 * @section Getting Federation Tokens
 * @example Get a Federation Token at Runtime
 * ```typescript
 * // init — bind the operation
 * const getFederationToken = yield* Tencent.Scf.GetFederationToken;
 *
 * // runtime — get temporary credentials
 * const creds = yield* getFederationToken({
 *   Name: "federated-user",
 *   Policy: "{\"version\":\"2.0\",\"statement\":[]}",
 * });
 * ```
 */
export interface GetFederationToken extends Binding.Service<
  GetFederationToken,
  "Tencent.Scf.GetFederationToken",
  (
    request: GetFederationTokenRequest,
  ) => Effect.Effect<
    sts.GetFederationTokenResponse,
    sts.TencentOpError,
    sts.TencentOpContext
  >
> {}

export const GetFederationToken = Binding.Service<GetFederationToken>(
  "Tencent.Scf.GetFederationToken",
);

/**
 * Native binding layer: STS is hostless (no env vars to register); the
 * capability is provided on the SCF Function host so runtime code can call it.
 */
export const GetFederationTokenBinding = Layer.effect(
  GetFederationToken,
  Effect.gen(function* () {
    return Effect.fn(function* (request: GetFederationTokenRequest) {
      return yield* sts.getFederationToken(request);
    });
  }),
);
