import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { actionKey, EMPTY_SEED } from "../domain/approval.ts";
import { isGraphInterrupt } from "@langchain/langgraph";
import { createApprovalHolder, DENIED_TEXT, gateWriteTools } from "./approval-gate.ts";

const recording = (name: string) => {
  const calls: unknown[] = [];
  const t = tool(
    async (input) => {
      calls.push(input);
      return `${name} ran`;
    },
    { name, description: `${name} tool`, schema: z.object({ id: z.string().optional(), service: z.string().optional() }) },
  );
  return { t, calls };
};

describe("gateWriteTools", () => {
  it("pauses on a new write call: records it, aborts the run, and never runs the tool", async () => {
    const resolve = recording("resolve_incident");
    const holder = createApprovalHolder();
    const [gated] = gateWriteTools([resolve.t], { holder, seed: EMPTY_SEED });
    await assert.rejects(gated!.invoke({ id: "INC-001" }), (error) => isGraphInterrupt(error));
    assert.deepEqual(holder.pending, { tool: "resolve_incident", args: { id: "INC-001" } });
    assert.equal(holder.controller.signal.aborted, true);
    assert.deepEqual(resolve.calls, []);
  });

  it("keeps the first pending call when a second one slips through", async () => {
    const open = recording("open_incident");
    const holder = createApprovalHolder();
    const [gated] = gateWriteTools([open.t], { holder, seed: EMPTY_SEED });
    await gated!.invoke({ service: "api" }).catch(() => {});
    await gated!.invoke({ service: "db" }).catch(() => {});
    assert.deepEqual(holder.pending, { tool: "open_incident", args: { service: "api" } });
  });

  it("answers an approved call with the stored result, whatever the key order", async () => {
    const resolve = recording("resolve_incident");
    const holder = createApprovalHolder();
    const seed = { approved: new Map([[actionKey("resolve_incident", { service: "s", id: "INC-001" }), '{"status":"resolved"}']]), denied: new Set<string>() };
    const [gated] = gateWriteTools([resolve.t], { holder, seed });
    assert.equal(await gated!.invoke({ id: "INC-001", service: "s" }), '{"status":"resolved"}');
    assert.equal(holder.pending, undefined);
    assert.equal(holder.controller.signal.aborted, false);
    assert.deepEqual(resolve.calls, []);
  });

  it("refuses a denied call without pausing", async () => {
    const resolve = recording("resolve_incident");
    const holder = createApprovalHolder();
    const seed = { approved: new Map<string, string>(), denied: new Set([actionKey("resolve_incident", { id: "INC-001" })]) };
    const [gated] = gateWriteTools([resolve.t], { holder, seed });
    assert.equal(await gated!.invoke({ id: "INC-001" }), DENIED_TEXT);
    assert.equal(holder.pending, undefined);
    assert.deepEqual(resolve.calls, []);
  });

  it("passes read tools through untouched", async () => {
    const list = recording("list_alerts");
    const holder = createApprovalHolder();
    const [gated] = gateWriteTools([list.t], { holder, seed: EMPTY_SEED });
    assert.equal(gated, list.t);
    assert.equal(await gated!.invoke({}), "list_alerts ran");
    assert.equal(holder.pending, undefined);
  });
});

describe("createApprovalHolder", () => {
  it("aborts with the request signal", () => {
    const request = new AbortController();
    const holder = createApprovalHolder(request.signal);
    assert.equal(holder.controller.signal.aborted, false);
    request.abort();
    assert.equal(holder.controller.signal.aborted, true);
    assert.equal(createApprovalHolder(AbortSignal.abort()).controller.signal.aborted, true);
  });
});

describe("gateWriteTools inside the strategies", () => {
  const OPEN = { title: "Payments backlog", service: "payments-worker", severity: "critical" };

  it("plan-execute stops at the first write call, keeps its partial trace, and never runs the tool", async () => {
    const { createPlanExecuteStrategy, PLAN_TOOL_NAME } = await import("./plan-and-execute.ts");
    const { createTools } = await import("./tools.ts");
    const { createStore } = await import("../store/in-memory-store.ts");
    const { ScriptedChatModel, toolCallTurn } = await import("../testing/scripted-chat-model.ts");
    const ops = createStore();
    const model = new ScriptedChatModel([
      toolCallTurn(PLAN_TOOL_NAME, { steps: ["Open an incident for payments-worker", "Summarize"] }),
      toolCallTurn("open_incident", OPEN),
    ]);
    const holder = createApprovalHolder();
    const tools = gateWriteTools([...createTools(ops)], { holder, seed: EMPTY_SEED });
    const result = await createPlanExecuteStrategy({ model, tools }).run("Open an incident", {
      maxIterations: 10,
      signal: holder.controller.signal,
    });
    assert.deepEqual(holder.pending, { tool: "open_incident", args: OPEN });
    assert.notEqual(result.stopReason, "completed");
    assert.ok(result.trace.some((event) => event.type === "plan"));
    assert.equal(ops.listIncidents("all").length, 0);
    assert.equal(model.calls, 2);
  });

  it("react stops after one model call", async () => {
    const { createReactStrategy } = await import("./react.ts");
    const { createTools } = await import("./tools.ts");
    const { createStore } = await import("../store/in-memory-store.ts");
    const { ScriptedChatModel, toolCallTurn, textTurn } = await import("../testing/scripted-chat-model.ts");
    const model = new ScriptedChatModel([toolCallTurn("open_incident", OPEN), textTurn("should never be asked")]);
    const holder = createApprovalHolder();
    const tools = gateWriteTools([...createTools(createStore())], { holder, seed: EMPTY_SEED });
    await createReactStrategy({ model, tools }).run("Open an incident", { maxIterations: 5, signal: holder.controller.signal });
    // Give LangGraph's background steps a chance: none may call the model again.
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(model.calls, 1);
    assert.ok(holder.pending);
  });
});
