import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Redacted from "effect/Redacted";
import {
  AuthError,
  AuthProviderLayer,
  type ConfigureContext,
} from "../../Auth/AuthProvider.ts";
import { CredentialsStore, displayRedacted } from "../../Auth/Credentials.ts";
import {
  getEnv,
  getEnvRedacted,
  getEnvRedactedRequired,
  getEnvRequired,
  retryOnce,
} from "../../Auth/Env.ts";
import * as Clank from "../../Util/Clank.ts";

const options: Array<{
  value: TencentAuthConfig["method"];
  label: string;
  hint?: string;
}> = [
  {
    value: "env",
    label: "Environment Variables",
    hint: "TENCENT_SECRET_ID + TENCENT_SECRET_KEY (+ optional TENCENT_TOKEN, TENCENT_REGION)",
  },
  {
    value: "stored",
    label: "SecretId + SecretKey",
    hint: "enter credentials interactively, stored in ~/.alchemy/credentials",
  },
];

export type TencentAuthConfig = { method: "env" } | { method: "stored" };

export interface TencentStoredCredentials {
  secretId: string;
  secretKey: string;
  token?: string;
  region?: string;
}

export interface TencentResolvedCredentials {
  type: "secretIdKey";
  secretId: Redacted.Redacted<string>;
  secretKey: Redacted.Redacted<string>;
  token?: Redacted.Redacted<string>;
  region: string;
  source: { type: TencentAuthConfig["method"]; details?: string };
}

export const TENCENT_AUTH_PROVIDER_NAME = "Tencent";

const DEFAULT_REGION = "ap-guangzhou";

/**
 * Layer that registers the Tencent {@link AuthProvider} into the
 * {@link AuthProviders} registry when built. Include this in the Tencent
 * `providers()` layer so `alchemy login` can discover it.
 */
export const TencentAuth = AuthProviderLayer<
  TencentAuthConfig,
  TencentResolvedCredentials
>()(
  TENCENT_AUTH_PROVIDER_NAME,
  Effect.gen(function* () {
    const store = yield* CredentialsStore;

    const loginStored = Effect.fn(function* (profileName: string) {
      const secretId = yield* Clank.text({
        message: "Tencent Cloud SecretId",
        validate: (v) => (v.length === 0 ? "Required" : undefined),
      }).pipe(retryOnce);
      const secretKey = yield* Clank.password({
        message: "Tencent Cloud SecretKey",
        validate: (v) => (v.length === 0 ? "Required" : undefined),
      }).pipe(retryOnce);
      const token = yield* Clank.text({
        message: "Token (optional, for temporary credentials)",
        validate: (v) => undefined,
      }).pipe(retryOnce);
      const region = yield* Clank.text({
        message: "Region (Enter for ap-guangzhou)",
        defaultValue: DEFAULT_REGION,
        validate: (v) => undefined,
      }).pipe(retryOnce);

      yield* store.write<TencentStoredCredentials>(
        profileName,
        "tencent-stored",
        {
          secretId,
          secretKey,
          token: token || undefined,
          region: region || DEFAULT_REGION,
        },
      );
      yield* Clank.success("Tencent: credentials saved.");
      return { method: "stored" as const };
    });

    const configureInteractive = (profileName: string) =>
      Clank.select({
        message: "Tencent Cloud authentication method",
        options,
      }).pipe(
        Effect.flatMap((method) =>
          Match.value(method).pipe(
            Match.when("env", () => Effect.succeed({ method: "env" as const })),
            Match.when("stored", () => loginStored(profileName)),
            Match.exhaustive,
          ),
        ),
      );

    const configure = (profileName: string, ctx: ConfigureContext) =>
      Effect.gen(function* () {
        return ctx.ci
          ? { method: "env" as const }
          : yield* configureInteractive(profileName);
      }).pipe(
        Effect.mapError(
          (e) =>
            new AuthError({
              message: "failed to configure credentials",
              cause: e,
            }),
        ),
      );

    const resolveCredentials = (
      profileName: string,
      config: TencentAuthConfig,
    ): Effect.Effect<TencentResolvedCredentials, AuthError> =>
      Match.value(config).pipe(
        Match.when(
          { method: "env" },
          Effect.fn(function* () {
            const secretId = yield* getEnvRequired("TENCENT_SECRET_ID");
            const secretKey =
              yield* getEnvRedactedRequired("TENCENT_SECRET_KEY");
            const token = yield* getEnvRedacted("TENCENT_TOKEN");
            const region = yield* getEnv("TENCENT_REGION");
            return {
              type: "secretIdKey" as const,
              secretId: Redacted.make(secretId),
              secretKey,
              token: token ?? undefined,
              region: region ?? DEFAULT_REGION,
              source: { type: "env" as const },
            };
          }),
        ),
        Match.when({ method: "stored" }, () =>
          store
            .read<TencentStoredCredentials>(profileName, "tencent-stored")
            .pipe(
              Effect.flatMap((creds) =>
                creds == null
                  ? Effect.fail(
                      new AuthError({
                        message:
                          "Tencent stored credentials not found. Run: alchemy login --configure",
                      }),
                    )
                  : Effect.succeed({
                      type: "secretIdKey" as const,
                      secretId: Redacted.make(creds.secretId),
                      secretKey: Redacted.make(creds.secretKey),
                      token: creds.token
                        ? Redacted.make(creds.token)
                        : undefined,
                      region: creds.region ?? DEFAULT_REGION,
                      source: { type: "stored" as const },
                    }),
              ),
            ),
        ),
        Match.exhaustive,
      );

    const logout = (profileName: string, config: TencentAuthConfig) =>
      Match.value(config).pipe(
        Match.when({ method: "env" }, () => Effect.void),
        Match.when({ method: "stored" }, () =>
          store
            .delete(profileName, "tencent-stored")
            .pipe(
              Effect.andThen(
                Clank.success("Tencent: stored credentials removed"),
              ),
            ),
        ),
        Match.exhaustive,
      );

    const login = (profileName: string, config: TencentAuthConfig) =>
      Match.value(config)
        .pipe(
          Match.when({ method: "env" }, () => Effect.void),
          Match.when({ method: "stored" }, () =>
            store
              .read<TencentStoredCredentials>(profileName, "tencent-stored")
              .pipe(
                Effect.flatMap((creds) =>
                  creds == null ? loginStored(profileName) : Effect.void,
                ),
              ),
          ),
          Match.exhaustive,
        )
        .pipe(
          Effect.mapError(
            (e) => new AuthError({ message: "login failed", cause: e }),
          ),
        );

    const prettyPrint = (profileName: string, config: TencentAuthConfig) =>
      resolveCredentials(profileName, config).pipe(
        Effect.tap((creds) => {
          const sourceStr = creds.source.details
            ? `${creds.source.type} - ${creds.source.details}`
            : creds.source.type;
          return Effect.all([
            Console.log(`  secretId: ${creds.secretId.pipe(Redacted.value)}`),
            Console.log(`  secretKey: ${displayRedacted(creds.secretKey)}`),
            Console.log(`  region: ${creds.region}`),
            Console.log(`  source: ${sourceStr}`),
          ]);
        }),
      );

    return {
      configure,
      logout,
      login,
      prettyPrint,
      read: resolveCredentials,
    };
  }),
);
