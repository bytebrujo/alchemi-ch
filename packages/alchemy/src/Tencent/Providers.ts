import * as Retry from "@distilled.cloud/tencent/Retry";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/unstable/http/FetchHttpClient";
import { CredentialsStoreLive } from "../Auth/Credentials.ts";
import { ProfileLive } from "../Auth/Profile.ts";
import * as Provider from "../Provider.ts";
import { TencentAuth } from "./Auth/AuthProvider.ts";
import * as Cos from "./Cos/index.ts";
import * as Credentials from "./Credentials.ts";
import { Default as DefaultEnvironment } from "./Environment.ts";
import * as Scf from "./Scf/index.ts";
import * as Tag from "./Tag/index.ts";
import * as Tdmq from "./Tdmq/index.ts";

export class Providers extends Provider.ProviderCollection<Providers>()(
  "Tencent",
) {}

// `providers()` returns a Layer whose inferred type would otherwise need to
// name the distilled `Cos` service via a nested namespace (TS2883); annotate
// it so the type is portable.
export type ProviderRequirements = Layer.Services<ReturnType<typeof providers>>;

export const providers = (): Layer.Layer<Providers, never, any> =>
  Layer.effect(
    Providers,
    Provider.collection([Scf.Function, Tag.Tag, Cos.Bucket, Tdmq.Queue]),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(
        // Nested mergeAll groups — a flat ~200-argument mergeAll exceeds
        // tsc's variadic inference and silently drops the tail layers.
        Layer.mergeAll(
          Scf.FunctionProvider(),
          Tag.TagProvider(),
          Cos.BucketProvider(),
          Tdmq.QueueProvider(),
        ),
      ),
    ),
    // The distilled ops require TencentCredentials + HttpClient; provide
    // both so every lifecycle operation is self-contained.
    Layer.provideMerge(Credentials.fromAuthProvider()),
    Layer.provideMerge(FetchHttpClient.layer),
    Layer.provideMerge(Cos.CosLive),
    Layer.provideMerge(DefaultEnvironment),
    Layer.provideMerge(ProfileLive),
    Layer.provideMerge(TencentAuth),
    Layer.provideMerge(CredentialsStoreLive),
    Layer.provideMerge(Layer.succeed(Retry.Retry, Retry.makeDefault)),
    Layer.orDie,
  );
