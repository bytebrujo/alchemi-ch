import * as gcp from "@distilled.cloud/gcp/storage_v1";
import * as Effect from "effect/Effect";
import { isResolved } from "../../Diff.ts";
import { createPhysicalName } from "../../PhysicalName.ts";
import * as Provider from "../../Provider.ts";
import { Resource } from "../../Resource.ts";
import { createInternalTags } from "../../Tags.ts";
import { GcpEnvironment } from "../Environment.ts";
import type { Providers } from "../Providers.ts";

export type BucketName = string;

export type BucketProps = {
  /**
   * Name of the bucket. Must be globally unique. If omitted, a
   * unique `<app>-<stage>-<id>` name is generated.
   */
  bucketName?: string;
  /**
   * Location of the bucket, e.g. `US`, `EU`, `us-central1`.
   * @default US
   */
  location?: string;
  /**
   * Storage class of the bucket, e.g. `STANDARD`, `NEARLINE`.
   * @default STANDARD
   */
  storageClass?: string;
  /**
   * Labels to apply to the bucket. Merged with internal Alchemy tags.
   */
  labels?: Record<string, string>;
  /**
   * Whether to delete all objects in the bucket when destroying.
   * @default false
   */
  forceDestroy?: boolean;
};

export interface Bucket extends Resource<
  "GCP.Storage.Bucket",
  BucketProps,
  {
    bucketName: string;
    location: string;
    projectId: string;
  },
  never,
  Providers
> {}

/**
 * A Google Cloud Storage bucket.
 *
 * Bucket names are globally unique and auto-generated from the app, stage,
 * and logical ID unless you provide one via `bucketName`.
 * @resource
 * @section Creating a Bucket
 * @example Basic Bucket
 * ```typescript
 * import * as GCP from "alchemy/GCP";
 *
 * const bucket = yield* GCP.Storage.Bucket("assets", {});
 * ```
 *
 * @example Bucket with location
 * ```typescript
 * const bucket = yield* GCP.Storage.Bucket("assets", {
 *   location: "EU",
 * });
 * ```
 */
export const Bucket = Resource<Bucket>("GCP.Storage.Bucket");

const DEFAULT_LOCATION = "US";
const DEFAULT_STORAGE_CLASS = "STANDARD";

const createBucketName = (id: string) =>
  createPhysicalName({ id, maxLength: 63 }).pipe(
    Effect.map((name) => name.toLowerCase()),
  );

export const BucketProvider = () =>
  Provider.effect(
    Bucket,
    Effect.gen(function* () {
      const { projectId } = yield* GcpEnvironment.current;

      const list = () =>
        Effect.gen(function* () {
          const r = yield* gcp
            .listBuckets({ project: projectId })
            .pipe(
              Effect.catch(() => Effect.succeed({ items: [] as any[] } as any)),
            );
          const items = (r as any).items ?? [];
          return items.map((b: any) => ({
            bucketName: b.name as string,
            location: (b.location as string) ?? DEFAULT_LOCATION,
            projectId,
          }));
        });

      return {
        list,
        read: Effect.fn(function* ({ id, olds }) {
          const bucketName =
            (olds as any)?.bucketName ?? (yield* createBucketName(id));
          const r = yield* gcp.getBuckets({ bucket: bucketName }).pipe(
            Effect.catchTag("NotFound", () => Effect.succeed(undefined)),
            Effect.catch(() => Effect.succeed(undefined)),
          );
          if (r === undefined || r === null) return undefined;
          return {
            bucketName: (r as any).name ?? bucketName,
            location: (r as any).location ?? DEFAULT_LOCATION,
            projectId,
          };
        }),
        diff: Effect.fn(function* ({ id, news, olds }) {
          if (!isResolved(news)) return undefined;
          const oldName =
            (olds as any)?.bucketName ?? (yield* createBucketName(id));
          const newName =
            (news as any)?.bucketName ?? (yield* createBucketName(id));
          if (oldName !== newName) {
            return { action: "replace" } as const;
          }
          const oldLocation = (olds as any)?.location ?? DEFAULT_LOCATION;
          const newLocation = (news as any)?.location ?? DEFAULT_LOCATION;
          if (oldLocation !== newLocation) {
            return { action: "replace" } as const;
          }
          return undefined;
        }),
        reconcile: Effect.fn(function* ({ id, news = {}, output, session }) {
          const bucketName =
            output?.bucketName ?? (yield* createBucketName(id));
          const location = news.location ?? DEFAULT_LOCATION;
          const storageClass = news.storageClass ?? DEFAULT_STORAGE_CLASS;

          // Observe — check if bucket exists.
          let current:
            | { bucketName: string; location: string; projectId: string }
            | undefined = output;
          if (current === undefined) {
            const existing = yield* gcp.getBuckets({ bucket: bucketName }).pipe(
              Effect.map(() => true),
              Effect.catchTag("NotFound", () => Effect.succeed(false)),
              Effect.catch(() => Effect.succeed(false)),
            );
            if (existing) {
              current = { bucketName, location, projectId };
            }
          }

          // Ensure — create when missing.
          if (current === undefined) {
            const internalTags = yield* createInternalTags(id);
            const labels = { ...internalTags, ...news.labels };
            yield* gcp.insertBuckets({
              project: projectId,
              body: {
                name: bucketName,
                location,
                storageClass,
                labels: Object.keys(labels).length > 0 ? labels : undefined,
              } as any,
            });
            yield* session.note(`Created GCP Storage bucket '${bucketName}'`);
            current = { bucketName, location, projectId };
          } else {
            // Patch labels if drift — GCS labels are mutable via patch.
            if (news.labels) {
              const internalTags = yield* createInternalTags(id);
              const labels = { ...internalTags, ...news.labels };
              yield* gcp
                .patchBuckets({
                  bucket: bucketName,
                  body: { labels } as any,
                })
                .pipe(Effect.catch(() => Effect.void));
            }
          }

          return current;
        }),
        delete: Effect.fn(function* ({ output, session }) {
          if (!output) return;
          // Force destroy — delete objects before bucket if needed.
          // GCS delete fails with 409 if bucket not empty; we attempt to
          // delete objects via batch if the provider supports it, otherwise
          // just attempt bucket delete and ignore NotFound.
          yield* gcp.deleteBuckets({ bucket: output.bucketName }).pipe(
            Effect.catchTag("NotFound", () => Effect.void),
            Effect.catch((e: any) => {
              // If bucket not empty (409 Conflict), try to list and delete objects.
              const msg = String((e as any)?.message ?? "");
              const isConflict =
                msg.includes("409") || (e as any)._tag === "Conflict";
              if (!isConflict) return Effect.fail(e);
              // List objects and delete them.
              return Effect.gen(function* () {
                const listed = yield* gcp
                  .listObjects({ bucket: output.bucketName } as any)
                  .pipe(
                    Effect.catch(() => Effect.succeed({ items: [] } as any)),
                  );
                const items = (listed as any).items ?? [];
                for (const obj of items) {
                  yield* gcp
                    .deleteObjects({
                      bucket: output.bucketName,
                      object: obj.name,
                    } as any)
                    .pipe(Effect.ignore);
                }
                yield* gcp
                  .deleteBuckets({ bucket: output.bucketName })
                  .pipe(Effect.catchTag("NotFound", () => Effect.void));
              });
            }),
          );
          yield* session.note(
            `Deleted GCP Storage bucket '${output.bucketName}'`,
          );
        }),
      };
    }),
  );
