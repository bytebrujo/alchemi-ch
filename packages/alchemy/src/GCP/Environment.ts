import type { Config as GcpCredsConfig } from "@distilled.cloud/gcp/Credentials";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Context from "effect/Context";
import * as Redacted from "effect/Redacted";
import { GcpCredentials } from "./Credentials.ts";
import { fromAuthProvider } from "./Credentials.ts";
import { GcpAuth } from "./Auth/AuthProvider.ts";
import { CredentialsStoreLive } from "../Auth/Credentials.ts";

export interface GcpEnvironmentShape {
  readonly projectId: string;
  readonly credentials: Effect.Effect<GcpCredsConfig>;
}

export class GcpEnvironment extends Context.Service<
  GcpEnvironment,
  Effect.Effect<GcpEnvironmentShape>
>()("GCP::Environment") {
  static current = GcpEnvironment.use((env) => env);
  readonly kind = "Environment" as const;
}

/**
 * The default GCP environment layer: resolves credentials via the Alchemy
 * auth provider (profile `testing` for the test account), resolves the
 * project ID from the credential config.
 */
export const Default = Layer.effect(
  GcpEnvironment,
  Effect.gen(function* () {
    const resolveCredentials = yield* GcpCredentials;
    const creds = yield* resolveCredentials;

    const projectId = creds.project ?? "";
    if (projectId.length === 0) {
      return yield* Effect.fail(
        new Error(
          "GCP: GOOGLE_PROJECT_ID is required (set GOOGLE_PROJECT_ID or configure stored credentials)",
        ),
      );
    }

    return Effect.succeed({
      projectId,
      credentials: Effect.succeed({
        accessToken: creds.accessToken,
        project: creds.project,
      }),
    });
  }),
).pipe(
  Layer.provideMerge(fromAuthProvider()),
  Layer.provideMerge(GcpAuth),
  Layer.provideMerge(CredentialsStoreLive),
  Layer.orDie,
);
