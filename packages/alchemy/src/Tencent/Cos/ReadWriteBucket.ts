import * as Tencent from "@distilled.cloud/tencent";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as HttpClient from "effect/unstable/http/HttpClient";
import type * as HttpClientError from "effect/unstable/http/HttpClientError";
import * as Binding from "../../Binding.ts";
import { isBindingHost } from "../Scf/Function.ts";
import type { Bucket } from "./Bucket.ts";

const Cos = Tencent.Cos;
type CosService = Tencent.Cos.Cos;
type CosError = Tencent.Cos.CosError;
type CosClientReq = CosService | HttpClient.HttpClient;
type CosClientErr = CosError | HttpClientError.HttpClientError;

/**
 * The runtime client for a bucket bound to a function. COS is reached over
 * the S3-compatible endpoint signed with the function's Tencent credentials
 * (resolved from the ambient `Cos` service).
 */
export interface ReadWriteBucketClient {
  readonly get: (
    key: string,
  ) => Effect.Effect<Uint8Array, CosClientErr, CosClientReq>;
  readonly put: (
    key: string,
    body: Uint8Array | string,
    contentType?: string,
  ) => Effect.Effect<void, CosClientErr, CosClientReq>;
  readonly head: (
    key: string,
  ) => Effect.Effect<void, CosClientErr, CosClientReq>;
  readonly del: (
    key: string,
  ) => Effect.Effect<void, CosClientErr, CosClientReq>;
}

export interface ReadWriteBucket extends Binding.Service<
  ReadWriteBucket,
  "Tencent.Cos.ReadWriteBucket",
  (bucket: Bucket) => Effect.Effect<ReadWriteBucketClient>
> {}

export const ReadWriteBucket = Binding.Service<ReadWriteBucket>(
  "Tencent.Cos.ReadWriteBucket",
);

/**
 * Native binding layer: registers the bucket name as an env var on the bound
 * SCF function at deploy time (guarded by `__ALCHEMY_RUNTIME__`) and returns
 * the typed client for runtime use.
 */
export const ReadWriteBucketBinding = Layer.effect(
  ReadWriteBucket,
  Effect.gen(function* () {
    return Effect.fn(function* (bucket: Bucket) {
      const BucketName = yield* bucket.bucketName;
      if (!globalThis.__ALCHEMY_RUNTIME__) {
        const host = yield* Binding.Host;
        if (isBindingHost(host)) {
          yield* host.bind`Allow(${host}, Tencent.Cos.ReadWriteBucket(${bucket}))`(
            {
              env: {
                BUCKET_NAME: String(BucketName),
              },
            },
          );
        }
      }
      const name = String(BucketName);
      const client: ReadWriteBucketClient = {
        get: (key) =>
          Cos.getObject({ bucket: name, key }).pipe(
            Effect.map((out) => out.body),
          ),
        put: (key, body, contentType) =>
          Cos.putObject({
            bucket: name,
            key,
            body,
            contentType: contentType ?? "application/octet-stream",
          }),
        head: (key) => Cos.headObject({ bucket: name, key }),
        del: (key) => Cos.deleteObject({ bucket: name, key }),
      };
      return client;
    });
  }),
);
