import { describe, expect, test } from "bun:test";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { createTurnTimestampsExtension, type TimingSettings } from "./index";

type Presenter = Parameters<ExtensionAPI["registerTranscriptPresenter"]>[0];
const start = new Date(2026, 9, 3, 21, 47, 12).getTime();
const iso = (ms: number) => new Date(ms).toISOString();
const tool = (id: string) => ({ type: "toolCall" as const, id, toolName: "bash", args: {}, isPartial: false, isError: false });

function harness(settings: Partial<TimingSettings> = {}) {
	const handlers = new Map<string, (event: unknown, context: typeof ctx) => unknown>();
	const entries: { customType: string; data: unknown }[] = [];
	const refreshes: string[][] = [];
	let branch: readonly unknown[] = [];
	const ctx = { cwd: "/tmp", sessionManager: { getBranch: () => branch }, ui: { refreshTranscript: (ids: string[]) => refreshes.push(ids) } };
	let present: Presenter = () => undefined;
	const pi = {
		setLabel() {}, logger: { warn() {} },
		on: handlers.set.bind(handlers),
		registerTranscriptPresenter(fn: Presenter) { present = fn; },
		appendEntry(customType: string, data: unknown) { entries.push({ customType, data }); },
	};
	// The host owns ExtensionAPI; tests supply just the callbacks this extension consumes.
	const api = pi as unknown as ExtensionAPI;
	createTurnTimestampsExtension(async () => ({ showTurnTiming: true, showToolTiming: false, showToolMilliseconds: true, showToolDuration: false, ...settings }))(api);
	const fire = (type: string, event = {}) => handlers.get(type)?.({ type, ...event }, ctx);
	return {
		entries, refreshes, fire,
		present: (block: Parameters<Presenter>[0]) => present(block),
		start: () => fire("turn_start", { turnIndex: 1, timestamp: start }),
		end: () => fire("turn_end", { turnIndex: 1, toolResults: [] }),
		call: (toolCallId: string, parentToolCallId?: string) => fire("tool_call", { toolCallId, toolName: "bash", parentToolCallId }),
		result: (toolCallId: string, parentToolCallId?: string) => fire("tool_result", { toolCallId, toolName: "bash", isError: false, parentToolCallId }),
		restore: (event: string, records: readonly unknown[]) => { branch = records; return fire(event); },
	};
}

describe("turn timestamps", () => {
	test("presents the last completed top-level call, preserving each tool's own timing", async () => {
		const h = harness({ showToolTiming: true });
		const originalNow = Date.now;
		let now = start;
		Date.now = () => now;
		try {
			await h.start();
			await h.call("a");
			now += 50;
			await h.call("b");
			await h.call("child", "a");
			await h.result("child", "a");
			now += 100;
			await h.result("b");
			now += 350;
			await h.result("a");
			now += 100;
			await h.end();
			expect(h.present(tool("b"))).toEqual({ compact: { rows: ["◷ tool 2026-10-03 21:47:12.050–21:47:12.150"] } });
			expect(h.present(tool("a"))).toEqual({ compact: { rows: ["◷ 2026-10-03", "turn 21:47:12–21:47:12 (500ms)", "tool 21:47:12.000–21:47:12.500"] } });
			expect(h.present(tool("child"))).toBeUndefined();
			expect(h.refreshes.flat()).toContain("a");
			expect(h.entries.at(-1)).toEqual({ customType: "omp-turn-timestamps.turn", data: { turnIndex: 1, startedAt: iso(start), completedAt: iso(start + 500), elapsedMs: 500, displayToolCallId: "a" } });
		} finally { Date.now = originalNow; }
	});

	test("only presents enabled timing and leaves untimed turns as metadata", async () => {
		const originalNow = Date.now;
		Date.now = () => start + 1000;
		try {
			for (const [settings, rows] of [
				[{}, ["◷ turn 2026-10-03 21:47:12–21:47:13 (1s)"]],
				[{ showTurnTiming: false, showToolTiming: true, showToolMilliseconds: false, showToolDuration: true }, ["◷ tool 2026-10-03 21:47:13–21:47:13 (0ms)"]],
				[{ showTurnTiming: false }, undefined],
			] as const) {
				const h = harness(settings);
				await h.start(); await h.call("call"); await h.result("call"); await h.end();
				expect(h.present(tool("call"))).toEqual(rows ? { compact: { rows } } : undefined);
			}
			const h = harness();
			await h.start(); await h.end();
			expect(h.entries).toEqual([{ customType: "omp-turn-timestamps.turn", data: { turnIndex: 1, startedAt: iso(start), completedAt: iso(start + 1000), elapsedMs: 1000 } }]);
			expect(h.refreshes).toEqual([]);
		} finally { Date.now = originalNow; }
	});

	test("restores 0.4 timing records and stops presenting calls absent from the selected branch", async () => {
		const h = harness();
		const data = { startedAt: iso(start), completedAt: iso(start + 650) };
		await h.restore("session_start", [
			{ type: "custom", customType: "omp-turn-timestamps.tool", data: { ...data, toolCallId: "restored", toolDisplay: { showDuration: true, showMilliseconds: false } } },
			{ type: "custom", customType: "omp-turn-timestamps.turn", data: { ...data, displayToolCallId: "restored" } },
		]);
		expect(h.present(tool("restored"))).toEqual({ compact: { rows: ["◷ 2026-10-03", "turn 21:47:12–21:47:12 (650ms)", "tool 21:47:12–21:47:12 (650ms)"] } });
		expect(h.present({ type: "message", id: "restored", message: { role: "custom", customType: "other", content: "keep", display: true, timestamp: start } })).toBeUndefined();
		expect(h.present(tool("other"))).toBeUndefined();
		await h.restore("session_tree", []);
		expect(h.present(tool("restored"))).toBeUndefined();
	});
});
