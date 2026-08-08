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
  value: GcpAuthConfig["method"];
  label: string;
  hint?: string;
}> = [
  {
    value: "env",
    label: "Environment Variables",
    hint: "GOOGLE_ACCESS_TOKEN + GOOGLE_PROJECT_ID",
  },
  {
    value: "stored",
    label: "Access Token + Project ID",
    hint: "enter token interactively, stored in ~/.alchemy/credentials",
  },
];

export type GcpAuthConfig = { method: "env" } | { method: "stored" };

export interface GcpStoredCredentials {
  accessToken: string;
  projectId?: string;
}

export interface GcpResolvedCredentials {
  accessToken: Redacted.Redacted<string>;
  project?: string;
  source: { type: GcpAuthConfig["method"]; details?: string };
}

export const GCP_AUTH_PROVIDER_NAME = "GCP";

const DEFAULT_PROJECT = "";

/**
 * Layer that registers the GCP {@link AuthProvider} into the
 * {@link AuthProviders} registry when built. Include this in the GCP
 * `providers()` layer so `alchemy login` can discover it.
 */
export const GcpAuth = AuthProviderLayer<
  GcpAuthConfig,
  GcpResolvedCredentials
>()(
  GCP_AUTH_PROVIDER_NAME,
  Effect.gen(function* () {
    const store = yield* CredentialsStore;

    const loginStored = Effect.fn(function* (profileName: string) {
      const accessToken = yield* Clank.password({
        message: "GCP Access Token (gcloud auth print-access-token)",
        validate: (v) => (v.length === 0 ? "Required" : undefined),
      }).pipe(retryOnce);
      const projectId = yield* Clank.text({
        message: "GCP Project ID",
        validate: (v) => (v.length === 0 ? "Required" : undefined),
      }).pipe(retryOnce);

      yield* store.write<GcpStoredCredentials>(profileName, "gcp-stored", {
        accessToken,
        projectId: projectId || undefined,
      });
      yield* Clank.success("GCP: credentials saved.");
      return { method: "stored" as const };
    });

    const configureInteractive = (profileName: string) =>
      Clank.select({
        message: "GCP authentication method",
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
      config: GcpAuthConfig,
    ): Effect.Effect<GcpResolvedCredentials, AuthError> =>
      Match.value(config).pipe(
        Match.when(
          { method: "env" },
          Effect.fn(function* () {
            const accessToken = yield* getEnvRedactedRequired(
              "GOOGLE_ACCESS_TOKEN",
            );
            const project = yield* getEnv("GOOGLE_PROJECT_ID");
            return {
              accessToken,
              project: project ?? undefined,
              source: { type: "env" as const },
            };
          }),
        ),
        Match.when({ method: "stored" }, () =>
          store.read<GcpStoredCredentials>(profileName, "gcp-stored").pipe(
            Effect.flatMap((creds) =>
              creds == null
                ? Effect.fail(
                    new AuthError({
                      message:
                        "GCP stored credentials not found. Run: alchemy login --configure",
                    }),
                  )
                : Effect.succeed({
                    accessToken: Redacted.make(creds.accessToken),
                    project: creds.projectId ?? undefined,
                    source: { type: "stored" as const },
                  }),
            ),
          ),
        ),
        Match.exhaustive,
      );

    const logout = (profileName: string, config: GcpAuthConfig) =>
      Match.value(config).pipe(
        Match.when({ method: "env" }, () => Effect.void),
        Match.when({ method: "stored" }, () =>
          store
            .delete(profileName, "gcp-stored")
            .pipe(
              Effect.andThen(Clank.success("GCP: stored credentials removed")),
            ),
        ),
        Match.exhaustive,
      );

    const login = (profileName: string, config: GcpAuthConfig) =>
      Match.value(config)
        .pipe(
          Match.when({ method: "env" }, () => Effect.void),
          Match.when({ method: "stored" }, () =>
            store
              .read<GcpStoredCredentials>(profileName, "gcp-stored")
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

    const prettyPrint = (profileName: string, config: GcpAuthConfig) =>
      resolveCredentials(profileName, config).pipe(
        Effect.tap((creds) => {
          const sourceStr = creds.source.details
            ? `${creds.source.type} - ${creds.source.details}`
            : creds.source.type;
          return Effect.all([
            Console.log(`  accessToken: ${displayRedacted(creds.accessToken)}`),
            Console.log(`  project: ${creds.project ?? "(none)"}`),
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
