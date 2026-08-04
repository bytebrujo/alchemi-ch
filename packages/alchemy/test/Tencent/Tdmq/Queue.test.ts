import * as Tencent from "@/Tencent";
import { Queue } from "@/Tencent/Tdmq";
import * as Test from "@/Test/Alchemy";
import * as tdmq from "@distilled.cloud/tencent/tdmq";
import { expect } from "alchemy-test";
import * as Effect from "effect/Effect";
import { isSuccess } from "effect/Result";

const { test } = Test.make({ providers: Tencent.providers() });

type TestOpts = Parameters<typeof test.provider>[2];

const provider = Object.assign(
  ((
    name: string,
    fn: (stack: Test.ScratchStack) => Effect.Effect<void>,
    opts?: TestOpts,
  ) =>
    test.provider(
      name,
      fn,
      opts ?? { timeout: 240_000 },
    )) as typeof test.provider,
  {
    skipIf: (cond: boolean) =>
      ((
        name: string,
        fn: (stack: Test.ScratchStack) => Effect.Effect<void>,
        opts?: TestOpts,
      ) =>
        test.provider.skipIf(cond)(
          name,
          fn,
          opts ?? { timeout: 240_000 },
        )) as typeof test.provider,
  },
);

// TDMQ CMQ-compat queue create is gated on account entitlement
// (`ResourceUnavailable.CreateFailed`). The full lifecycle only runs when the
// account is entitled — set TENCENT_TEST_TDMQ=1 to enable it.
const gated = !process.env.TENCENT_TEST_TDMQ;

// Ungated probe: describeCmqQueueDetail on a missing queue surfaces the typed
// ResourceNotFound tag (proves the request is well-formed).
provider("describeCmqQueueDetail is well-formed (probe)", (stack) =>
  Effect.gen(function* () {
    yield* stack.destroy();
    const res = yield* tdmq
      .describeCmqQueueDetail({ QueueName: "alchemy-probe-queue" })
      .pipe(Effect.result);
    if (isSuccess(res)) {
      return;
    }
    expect(res.failure._tag).toBe("ResourceNotFound");
  }),
);

provider.skipIf(gated)(
  "create and delete a queue",
  (stack) =>
    Effect.gen(function* () {
      yield* stack.destroy();

      const queue = yield* stack.deploy(
        Effect.gen(function* () {
          return yield* Queue("TestQueue", {
            visibilityTimeout: 60,
            maxMsgSize: 1024,
          });
        }),
      );

      expect(queue.queueName).toBeDefined();

      yield* stack.destroy();

      // Deleted out-of-band.
      const after = yield* tdmq
        .describeCmqQueueDetail({ QueueName: queue.queueName })
        .pipe(Effect.result);
      if (isSuccess(after)) {
        expect("queue still exists after destroy").toBe("deleted");
        return;
      }
      expect(after.failure._tag).toBe("ResourceNotFound");
    }),
  { timeout: 240_000 },
);
