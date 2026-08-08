import * as scf from "@distilled.cloud/tencent/scf";
import * as Effect from "effect/Effect";
import { isFailure } from "effect/Result";
import * as Schedule from "effect/Schedule";
import { isResolved } from "../../Diff.ts";
import { createPhysicalName } from "../../PhysicalName.ts";
import * as Provider from "../../Provider.ts";
import { Resource, type ResourceBinding } from "../../Resource.ts";
import { createInternalTags, diffTags } from "../../Tags.ts";
import { zipCode } from "../../Util/zip.ts";
import { TencentEnvironment } from "../Environment.ts";
import type { Providers } from "../Providers.ts";

export type FunctionRuntime = string;
export type FunctionName = string;
export type FunctionId = string;

export type FunctionProps = {
  /**
   * Name of the function. If omitted, a unique name will be generated from
   * the app, stage, and logical ID.
   */
  functionName?: string;
  /**
   * Runtime of the function, e.g. `Nodejs16.13`, `Python3.9`.
   * @default Nodejs16.13
   */
  runtime?: FunctionRuntime;
  /**
   * The entrypoint handler, e.g. `index.handler`.
   */
  handler: string;
  /**
   * JavaScript/TypeScript source of the function (compiled to `index.mjs`
   * and zipped for upload). Equivalent to the Lambda resource's `main`.
   */
  source: string;
  /**
   * Description of the function.
   */
  description?: string;
  /**
   * Memory size in MB (`128` - `3072`).
   * @default 128
   */
  memorySize?: number;
  /**
   * Function execution timeout in seconds (`1` - `900`).
   * @default 3
   */
  timeout?: number;
  /**
   * Environment variables made available to the function.
   */
  environment?: Record<string, string>;
  /**
   * Tags to apply to the function. Merged with internal Alchemy tags.
   */
  tags?: Record<string, string>;
};

export interface Function extends Resource<
  "Tencent.Scf.Function",
  FunctionProps,
  {
    functionName: string;
    functionId: string;
    runtime: string;
    handler: string;
    status: string;
    region: string;
    accountId: string;
  },
  {
    env?: Record<string, any>;
  },
  Providers
> {}

/**
 * A Tencent Cloud Serverless Cloud Function (SCF), the Worker/Lambda-parallel
 * runtime host.
 *
 * A function name is auto-generated from the app, stage, and logical ID
 * unless you provide one via `functionName`. Source is bundled to `index.mjs`
 * and uploaded as a zip; environment variables and tags can be attached at
 * create time.
 * @resource
 * @section Creating a Function
 * @example Basic Function
 * ```typescript
 * import * as Tencent from "alchemy/Tencent";
 *
 * const fn = yield* Tencent.Scf.Function("api", {
 *   handler: "index.handler",
 *   source: `export function handler() {
 *     return { statusCode: 200, body: "hello" };
 *   }`,
 * });
 * ```
 *
 * @example Function with env and timeout
 * ```typescript
 * const fn = yield* Tencent.Scf.Function("api", {
 *   handler: "index.handler",
 *   source: `export function handler() { return { statusCode: 200 }; }`,
 *   memorySize: 256,
 *   timeout: 10,
 *   environment: { LOG_LEVEL: "debug" },
 * });
 * ```
 */
export const Function = Resource<Function>("Tencent.Scf.Function");

/**
 * True for any Alchemy host that accepts the `{ env }` binding contract —
 * the SCF `Function` for now.
 */
export const isBindingHost = (value: any): value is Function => {
  return (
    typeof value === "object" &&
    value !== null &&
    "Type" in value &&
    value.Type === "Tencent.Scf.Function"
  );
};

const DEFAULT_RUNTIME = "Nodejs16.13";
const DEFAULT_MEMORY = 128;
const DEFAULT_TIMEOUT = 3;

const createFunctionName = (id: string) =>
  createPhysicalName({ id, maxLength: 60 });

const envToVariables = (env?: Record<string, string>): scf.Variable[] =>
  Object.entries(env ?? {}).map(([Key, Value]) => ({ Key, Value }));

const tagsToTagsList = (tags: Record<string, string>): scf.Tag[] =>
  Object.entries(tags).map(([Key, Value]) => ({ Key, Value }));

/** Observe the function's current state; `undefined` when it does not exist. */
const getFunctionOrUndefined = (functionName: string) =>
  scf
    .getFunction({ FunctionName: functionName })
    .pipe(
      Effect.catchTag("ResourceNotFoundFunction", () =>
        Effect.succeed(undefined),
      ),
    );

/** Wait for the function to report `Active`. */
const waitUntilActive = (functionName: string) =>
  scf.getFunction({ FunctionName: functionName }).pipe(
    Effect.repeat({
      schedule: Schedule.spaced("2 seconds"),
      times: 30,
      until: (r) => r.Status === "Active" || r.Status === "Failed",
    }),
    Effect.flatMap((r) =>
      r.Status === "Active"
        ? Effect.void
        : Effect.fail(
            new Error(
              `Tencent SCF function '${functionName}' entered status '${r.Status}'`,
            ) as never,
          ),
    ),
  );

export const FunctionProvider = () =>
  Provider.effect(
    Function,
    Effect.gen(function* () {
      const { accountId, region } = yield* TencentEnvironment.current;

      return {
        list: () =>
          Effect.gen(function* () {
            const r = yield* scf.listFunctions({});
            // ListFunctions returns a bare `FunctionsList` of function-name strings.
            return (r.Functions ?? []).map((functionName) => ({
              functionName,
              functionId: "",
              runtime: DEFAULT_RUNTIME,
              handler: "",
              status: "Active",
              region,
              accountId,
            }));
          }),
        read: Effect.fn(function* ({ id, olds }) {
          const functionName =
            (olds as any)?.functionName ?? (yield* createFunctionName(id));
          const r = yield* scf
            .getFunction({ FunctionName: functionName })
            .pipe(
              Effect.catchTag("ResourceNotFoundFunction", () =>
                Effect.succeed(undefined),
              ),
            );
          if (r === undefined) return undefined;
          return {
            functionName: r.FunctionName ?? functionName,
            functionId: r.FunctionId ?? "",
            runtime: r.Runtime ?? DEFAULT_RUNTIME,
            handler: r.Handler ?? "",
            status: r.Status ?? "",
            region,
            accountId,
          };
        }),
        diff: Effect.fn(function* ({ id, news, olds }) {
          if (!isResolved(news)) return undefined;
          const oldName = olds?.functionName ?? (yield* createFunctionName(id));
          const newName = news.functionName ?? (yield* createFunctionName(id));
          if (oldName !== newName) {
            return { action: "replace" } as const;
          }
          if (
            (olds?.runtime ?? DEFAULT_RUNTIME) !==
            (news.runtime ?? DEFAULT_RUNTIME)
          ) {
            return { action: "replace" } as const;
          }
          return undefined;
        }),
        reconcile: Effect.fn(function* ({
          id,
          news = {},
          output,
          session,
          bindings,
        }) {
          const functionName =
            output?.functionName ?? (yield* createFunctionName(id));
          const internalTags = yield* createInternalTags(id);
          const allTags = { ...internalTags, ...news.tags };
          // Environment = props env merged with binding-contributed env vars
          // (capabilities like a bucket bind the runtime via `host.bind`).
          const boundEnv = (bindings ?? [])
            .filter(
              (b) =>
                (
                  b as ResourceBinding<Function["Binding"]> & {
                    action?: string;
                  }
                ).action !== "delete",
            )
            .map((b) => b?.data?.env)
            .reduce<Record<string, any>>(
              (acc, env) => ({ ...acc, ...env }),
              {},
            );
          const mergedEnv = { ...(news.environment ?? {}), ...boundEnv };
          const variables = envToVariables(mergedEnv);
          const handler = news.handler ?? "";
          const source = news.source ?? "";
          const runtime = news.runtime ?? DEFAULT_RUNTIME;
          const memorySize = news.memorySize ?? DEFAULT_MEMORY;
          const timeout = news.timeout ?? DEFAULT_TIMEOUT;
          const description = news.description;

          // Observe — the function may not exist yet (greenfield), exist under
          // our ownership (update), or have been deleted out-of-band.
          let current = yield* getFunctionOrUndefined(functionName);

          // Ensure — create when missing.
          if (current === undefined) {
            const archive = yield* zipCode(source);
            const zipBase64 = Buffer.from(archive).toString("base64");
            const created = yield* scf
              .createFunction({
                FunctionName: functionName,
                Runtime: runtime,
                Handler: handler,
                MemorySize: memorySize,
                Timeout: timeout,
                Description: description,
                Environment: { Variables: variables },
                Code: { ZipFile: zipBase64 },
                Tags: tagsToTagsList(allTags),
              })
              .pipe(Effect.result);
            // Tolerate the race where a peer reconciler created the function
            // between our observe and our create.
            if (isFailure(created)) {
              current = yield* getFunctionOrUndefined(functionName);
              if (current === undefined) {
                return yield* Effect.fail(
                  created.failure as unknown as scf.TencentOpError,
                );
              }
            }
            yield* session.note(
              `Created Tencent SCF function '${functionName}'`,
            );
            yield* waitUntilActive(functionName);
          } else {
            // Sync configuration + code so drift converges.
            yield* scf.updateFunctionConfiguration({
              FunctionName: functionName,
              Description: description,
              MemorySize: memorySize,
              Timeout: timeout,
              Runtime: runtime,
              Environment: { Variables: variables },
            });
            if (current.Handler !== handler) {
              const archive = yield* zipCode(source);
              const zipBase64 = Buffer.from(archive).toString("base64");
              yield* scf.updateFunctionCode({
                FunctionName: functionName,
                Handler: handler,
                ZipFile: zipBase64,
              });
            }
            yield* waitUntilActive(functionName);
          }

          // Sync tags — diff observed cloud tags against desired. SCF tags are
          // applied at create; surface any drift via the session for now.
          const observed: Record<string, string> = {};
          if (current !== undefined) {
            for (const t of current.Tags ?? []) {
              if (t.Key !== undefined && t.Value !== undefined) {
                observed[t.Key] = t.Value;
              }
            }
          }
          const { removed, upsert } = diffTags(observed, allTags);
          if (removed.length > 0 || upsert.length > 0) {
            yield* session.note(
              `Tencent SCF function '${functionName}' tag drift: +${upsert.length} -${removed.length}`,
            );
          }

          return {
            functionName,
            functionId: current?.FunctionId ?? "",
            runtime,
            handler,
            status: current?.Status ?? "Active",
            region,
            accountId,
          };
        }),
        delete: Effect.fn(function* ({ id, output, session }) {
          const functionName =
            output?.functionName ?? (yield* createFunctionName(id));
          yield* scf
            .deleteFunction({ FunctionName: functionName })
            .pipe(
              Effect.catchTag("ResourceNotFoundFunction", () => Effect.void),
            );
          yield* session.note(`Deleted Tencent SCF function '${functionName}'`);
        }),
      };
    }),
  );
