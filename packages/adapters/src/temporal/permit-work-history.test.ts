import { defaultPayloadConverter } from "@temporalio/common";
import { temporal } from "@temporalio/proto";
import { describe, expect, it } from "vitest";
import { permitWorkScheduled } from "./permit-work-history.js";

const owner = { permitId: "permit-a-0", workflowId: "wf", runId: "run" };

function scheduled(activityId: string, type: string, input?: unknown) {
  return {
    activityTaskScheduledEventAttributes: {
      activityId,
      activityType: { name: type },
      input: input === undefined ? null : { payloads: [defaultPayloadConverter.toPayload(input)] },
    },
  };
}

describe("permit work history (owner 2026-10-07)", () => {
  const reserve = scheduled("2", "reserveResources", { permitId: "permit-a-0" });

  it("proves no work when only stop/release follow this permit's reservation", () => {
    const events = [
      scheduled("1", "prepareProductEnrichment"),
      reserve,
      scheduled("4", "stopResourceExecution"),
      scheduled("5", "releaseResources"),
    ];
    expect(permitWorkScheduled(events, owner)).toBe(false);
  });

  it("counts the gated activity, any other activity type, or an unknown history as work", () => {
    expect(permitWorkScheduled([reserve, scheduled("permit-a-0", "enrichProduct")], owner)).toBe(
      true,
    );
    expect(permitWorkScheduled([reserve, scheduled("3", "prepareResourceExecution")], owner)).toBe(
      true,
    );
    expect(
      permitWorkScheduled(
        [scheduled("2", "reserveResources", { permitId: "permit-other-0" })],
        owner,
      ),
    ).toBe(true);
    expect(permitWorkScheduled([], owner)).toBe(true);
  });
});

describe("reservation outcomes (owner 2026-10-09)", () => {
  const { HistoryEvent } = temporal.api.history.v1;
  const reserve = HistoryEvent.fromObject({
    eventId: "13",
    ...scheduled("13", "reserveResources", owner),
  });
  const completed = HistoryEvent.fromObject({
    eventId: "15",
    activityTaskCompletedEventAttributes: { scheduledEventId: "13" },
  });
  const timedOut = HistoryEvent.fromObject({
    eventId: "15",
    activityTaskTimedOutEventAttributes: { scheduledEventId: "13", startedEventId: "14" },
  });
  const work = scheduled(owner.permitId, "enrichProduct");
  const review = scheduled("19", "reviewProductEnrichment");

  it("handles the production timeout followed by a failed Review and workflow completion", () => {
    const leaked = { ...owner, permitId: "permit-01a11a15-d703-795b-9372-576fa9f83ae4-0" };
    const reservation = scheduled("13", "reserveResources", leaked);
    const events = [
      HistoryEvent.fromObject({
        eventId: "13",
        activityTaskScheduledEventAttributes: {
          ...reservation.activityTaskScheduledEventAttributes,
          taskQueue: { name: "v3.resources.v1" },
          startToCloseTimeout: { seconds: "10" },
        },
      }),
      HistoryEvent.fromObject({
        eventId: "14",
        activityTaskStartedEventAttributes: { scheduledEventId: "13" },
      }),
      timedOut,
      HistoryEvent.fromObject({ eventId: "19", ...review }),
      HistoryEvent.fromObject({
        eventId: "21",
        activityTaskFailedEventAttributes: { scheduledEventId: "19" },
      }),
      HistoryEvent.fromObject({ eventId: "25", workflowExecutionCompletedEventAttributes: {} }),
    ];
    expect(permitWorkScheduled(events, leaked)).toBe(false);
  });

  it.each(["activityTaskFailedEventAttributes", "activityTaskCanceledEventAttributes"])(
    "proves no work after a reservation ends with %s",
    (attribute) => {
      const outcome = HistoryEvent.fromObject({ [attribute]: { scheduledEventId: "13" } });
      expect(permitWorkScheduled([reserve, outcome, review], owner)).toBe(false);
    },
  );

  it("uses the last completed reservation of the same permit after a timeout", () => {
    const retried = HistoryEvent.fromObject({
      eventId: "20",
      ...scheduled("20", "reserveResources", owner),
    });
    const outcome = HistoryEvent.fromObject({
      eventId: "22",
      activityTaskCompletedEventAttributes: { scheduledEventId: "20" },
    });
    const events = [reserve, timedOut, review, retried, outcome];
    expect(permitWorkScheduled([...events, work], owner)).toBe(true);
    expect(permitWorkScheduled([...events, scheduled("23", "releaseResources")], owner)).toBe(
      false,
    );
  });

  it("KAN-243: in a closed run, gated work scheduled but never started is no work", () => {
    const outcome = HistoryEvent.fromObject({
      eventId: "15",
      activityTaskCompletedEventAttributes: { scheduledEventId: "13" },
    });
    const enrich = HistoryEvent.fromObject({ eventId: "17", ...work });
    const timedOutUnstarted = HistoryEvent.fromObject({
      eventId: "18",
      activityTaskTimedOutEventAttributes: { scheduledEventId: "17" },
    });
    const started = HistoryEvent.fromObject({
      eventId: "18",
      activityTaskStartedEventAttributes: { scheduledEventId: "17" },
    });
    const closed = HistoryEvent.fromObject({
      eventId: "30",
      workflowExecutionCompletedEventAttributes: {},
    });
    expect(permitWorkScheduled([reserve, outcome, enrich, timedOutUnstarted, closed], owner)).toBe(
      false,
    );
    // KAN-301: a started gated Activity is left to its stop journal (the caller settles only without a stop row).
    expect(permitWorkScheduled([reserve, outcome, enrich, started, closed], owner)).toBe(false);
    // While the run is open, scheduled work still counts.
    expect(permitWorkScheduled([reserve, outcome, enrich, timedOutUnstarted], owner)).toBe(true);
  });

  it("KAN-301: the 12-13 captureProduct that failed before arming its journal is no work", () => {
    const leaked = { ...owner, permitId: "permit-01a27134-4476-7aa1-ab2d-6407278e8500-0" };
    const event = (eventId: string, attributes: Record<string, unknown>) =>
      HistoryEvent.fromObject({ eventId, ...attributes });
    const history = [
      event("9", scheduled("1", "reserveResources", leaked)),
      event("10", { activityTaskStartedEventAttributes: { scheduledEventId: "9" } }),
      event("11", { activityTaskCompletedEventAttributes: { scheduledEventId: "9" } }),
      event("15", scheduled(leaked.permitId, "captureProduct")),
      event("16", { activityTaskStartedEventAttributes: { scheduledEventId: "15" } }),
      event("17", { activityTaskFailedEventAttributes: { scheduledEventId: "15" } }),
      event("21", scheduled("3", "releaseResources", leaked)),
      event("22", { activityTaskStartedEventAttributes: { scheduledEventId: "21" } }),
      event("29", scheduled("4", "stopResourceExecution", { ...leaked, cleanupFailure: null })),
      event("30", { activityTaskStartedEventAttributes: { scheduledEventId: "29" } }),
      // The Review step after the gate ended does not hold this permit.
      event("365", scheduled("35", "reviewProduct")),
      event("366", { activityTaskStartedEventAttributes: { scheduledEventId: "365" } }),
      event("371", { workflowExecutionCompletedEventAttributes: {} }),
    ];
    expect(permitWorkScheduled(history, leaked)).toBe(false);
    // Another Activity started inside the gate (before the release) has no journal of its own: it counts.
    const inside = [
      ...history.slice(0, 6),
      event("18", scheduled("2", "helperActivity")),
      event("19", { activityTaskStartedEventAttributes: { scheduledEventId: "18" } }),
      ...history.slice(6),
    ];
    expect(permitWorkScheduled(inside, leaked)).toBe(true);
    // Without this permit's release or stop, every started Activity after the reservation counts.
    const unsettled = history.filter(
      (item) => !["21", "22", "29", "30"].includes(String(item.eventId)),
    );
    expect(permitWorkScheduled(unsettled, leaked)).toBe(true);
  });

  it("uses the last failed reservation even if an earlier poll completed", () => {
    const earlier = HistoryEvent.fromObject({
      eventId: "2",
      ...scheduled("2", "reserveResources", owner),
    });
    const outcome = HistoryEvent.fromObject({
      eventId: "4",
      activityTaskCompletedEventAttributes: { scheduledEventId: "2" },
    });
    expect(permitWorkScheduled([earlier, outcome, reserve, timedOut, review], owner)).toBe(false);
  });

  it.each([
    "workflowExecutionCompletedEventAttributes",
    "workflowExecutionFailedEventAttributes",
    "workflowExecutionCanceledEventAttributes",
    "workflowExecutionTimedOutEventAttributes",
    "workflowExecutionTerminatedEventAttributes",
    "workflowExecutionContinuedAsNewEventAttributes",
  ])("proves no work without reservation completion when the run ends with %s", (attribute) => {
    const closed = HistoryEvent.fromObject({ [attribute]: {} });
    expect(permitWorkScheduled([reserve, review, closed], owner)).toBe(false);
    expect(permitWorkScheduled([review, closed], owner)).toBe(true);
  });

  it("matches outcomes by scheduledEventId, not activity order or another permit", () => {
    const other = HistoryEvent.fromObject({
      eventId: "20",
      ...scheduled("20", "reserveResources", { permitId: "other-permit" }),
    });
    const failed = HistoryEvent.fromObject({
      activityTaskFailedEventAttributes: { scheduledEventId: "20" },
    });
    expect(permitWorkScheduled([reserve, completed, other, failed, work], owner)).toBe(true);
    expect(permitWorkScheduled([reserve, failed, review], owner)).toBe(true);
  });

  it("still counts any work after completion, including a stop with this permit's activityId", () => {
    expect(permitWorkScheduled([reserve, completed, review], owner)).toBe(true);
    expect(
      permitWorkScheduled(
        [reserve, completed, scheduled(owner.permitId, "stopResourceExecution")],
        owner,
      ),
    ).toBe(true);
    expect(
      permitWorkScheduled([reserve, completed, scheduled("16", "stopResourceExecution")], owner),
    ).toBe(false);
  });
});
