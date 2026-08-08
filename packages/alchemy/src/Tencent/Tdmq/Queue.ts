import * as tdmq from "@distilled.cloud/tencent/tdmq";
import * as Effect from "effect/Effect";
import { isResolved } from "../../Diff.ts";
import { createPhysicalName } from "../../PhysicalName.ts";
import * as Provider from "../../Provider.ts";
import { Resource } from "../../Resource.ts";
import { TencentEnvironment } from "../Environment.ts";
import type { Providers } from "../Providers.ts";

export type QueueName = string;

export type QueueProps = {
  /**
   * Name of the queue. If omitted, a unique name will be generated from the
   * app, stage, and logical ID.
   */
  queueName?: string;
  /**
   * Maximum message heap size in MB.
   * @default 1000
   */
  maxMsgHeapNum?: number;
  /**
   * Polling wait seconds (`0` - `30`).
   * @default 0
   */
  pollingWaitSeconds?: number;
  /**
   * Visibility timeout in seconds (`1` - `43200`).
   * @default 30
   */
  visibilityTimeout?: number;
  /**
   * Maximum message size in bytes (`1024` - `1048576`).
   * @default 65536
   */
  maxMsgSize?: number;
  /**
   * Message retention seconds.
   * @default 345600
   */
  msgRetentionSeconds?: number;
  /**
   * Whether to enable message tracing.
   * @default false
   */
  trace?: boolean;
};

export interface Queue extends Resource<
  "Tencent.Tdmq.Queue",
  QueueProps,
  {
    queueName: string;
    region: string;
    accountId: string;
  },
  never,
  Providers
> {}

export const Queue = Resource<Queue>("Tencent.Tdmq.Queue");

const DEFAULT_MAX_MSG_HEAP = 1000;
const DEFAULT_VISIBILITY = 30;

const createQueueName = (id: string) =>
  createPhysicalName({ id, maxLength: 60 });

export const QueueProvider = () =>
  Provider.effect(
    Queue,
    Effect.gen(function* () {
      const { accountId, region } = yield* TencentEnvironment.current;

      const list = () =>
        Effect.gen(function* () {
          // TDMQ CMQ-compat has no list-queues action in the bundled spec;
          // return an empty enumeration (nuke relies on per-stack state).
          return [];
        });

      return {
        list,
        read: Effect.fn(function* ({ id, olds }) {
          const queueName =
            (olds as any)?.queueName ?? (yield* createQueueName(id));
          const r = yield* tdmq
            .describeCmqQueueDetail({
              QueueName: queueName,
            })
            .pipe(
              Effect.catchTag("ResourceNotFound", () =>
                Effect.succeed(undefined),
              ),
            );
          if (r === undefined) return undefined;
          return r.QueueDescribe !== undefined
            ? { queueName, region, accountId }
            : undefined;
        }),
        diff: Effect.fn(function* ({ id, news, olds }) {
          if (!isResolved(news)) return undefined;
          const oldName = olds?.queueName ?? (yield* createQueueName(id));
          const newName = news.queueName ?? (yield* createQueueName(id));
          if (oldName !== newName) {
            return { action: "replace" } as const;
          }
          return undefined;
        }),
        reconcile: Effect.fn(function* ({ id, news = {}, output, session }) {
          const queueName = output?.queueName ?? (yield* createQueueName(id));

          // Observe — the queue may not exist yet (greenfield) or have been
          // deleted out-of-band.
          const existing = yield* tdmq
            .describeCmqQueueDetail({ QueueName: queueName })
            .pipe(
              Effect.map((r) => r.QueueDescribe !== undefined),
              Effect.catchTag("ResourceNotFound", () => Effect.succeed(false)),
            );

          // Ensure — create when missing.
          if (!existing) {
            yield* tdmq.createCmqQueue({
              QueueName: queueName,
              MaxMsgHeapNum: news.maxMsgHeapNum ?? DEFAULT_MAX_MSG_HEAP,
              PollingWaitSeconds: news.pollingWaitSeconds,
              VisibilityTimeout: news.visibilityTimeout ?? DEFAULT_VISIBILITY,
              MaxMsgSize: news.maxMsgSize,
              MsgRetentionSeconds: news.msgRetentionSeconds,
              Trace: news.trace,
            });
            yield* session.note(`Created Tencent TDMQ queue '${queueName}'`);
          } else {
            // TDMQ CMQ-compat has no queue-attribute update action in the
            // bundled spec; mutable props are create-only for now.
            yield* session.note(
              `Tencent TDMQ queue '${queueName}' already exists (mutable props are create-only)`,
            );
          }

          return { queueName, region, accountId };
        }),
        delete: Effect.fn(function* ({ output, session }) {
          if (!output) return;
          yield* tdmq
            .deleteCmqQueue({ QueueName: output.queueName })
            .pipe(Effect.catchTag("ResourceNotFound", () => Effect.void));
          yield* session.note(
            `Deleted Tencent TDMQ queue '${output.queueName}'`,
          );
        }),
      };
    }),
  );
