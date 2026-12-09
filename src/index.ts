import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import type { Timing, ToolDisplayOptions } from "./format";
import { TimingCards } from "./tool-card";

const PLUGIN_NAME = "omp-turn-timestamps";
const TURN_RECORD_TYPE = "omp-turn-timestamps.turn";
const TOOL_RECORD_TYPE = "omp-turn-timestamps.tool";

export interface TimingSettings {
	showTurnTiming: boolean;
	showToolTiming: boolean;
	showToolMilliseconds: boolean;
	showToolDuration: boolean;
}

const DEFAULT_SETTINGS: TimingSettings = {
	showTurnTiming: true,
	showToolTiming: false,
	showToolMilliseconds: true,
	showToolDuration: false,
};

type SettingsLoader = (cwd: string) => Promise<TimingSettings>;

interface ActiveTurn {
	turnIndex: number;
	startedAtMs: number;
	lastResult?: { id: string; at: number };
	settings: Promise<TimingSettings>;
}

interface TurnTimestampDetails {
	turnIndex: number;
	startedAt: string;
	completedAt: string;
	elapsedMs: number;
	displayToolCallId?: string;
}

interface ToolTimestampDetails extends TurnTimestampDetails {
	toolCallId: string;
	toolName: string;
	isError: boolean;
	toolDisplay: ToolDisplayOptions;
}

function toolDisplayOptions(settings: TimingSettings): ToolDisplayOptions {
	return {
		showMilliseconds: settings.showToolMilliseconds,
		showDuration: settings.showToolDuration,
	};
}

function toolDisplayFromUnknown(value: unknown): ToolDisplayOptions {
	if (typeof value !== "object" || value === null) {
		return {
			showMilliseconds: DEFAULT_SETTINGS.showToolMilliseconds,
			showDuration: DEFAULT_SETTINGS.showToolDuration,
		};
	}
	const candidate = value as { showMilliseconds?: unknown; showDuration?: unknown };
	return {
		showMilliseconds: booleanSetting(candidate.showMilliseconds, DEFAULT_SETTINGS.showToolMilliseconds),
		showDuration: booleanSetting(candidate.showDuration, DEFAULT_SETTINGS.showToolDuration),
	};
}

function booleanSetting(value: unknown, fallback: boolean): boolean {
	return typeof value === "boolean" ? value : fallback;
}

export async function loadTimingSettings(cwd: string): Promise<TimingSettings> {
	const { getPluginSettings } = await import("@oh-my-pi/pi-coding-agent/extensibility/plugins");
	const settings = await getPluginSettings(PLUGIN_NAME, cwd);
	return {
		showTurnTiming: booleanSetting(settings.showTurnTiming, DEFAULT_SETTINGS.showTurnTiming),
		showToolTiming: booleanSetting(settings.showToolTiming, DEFAULT_SETTINGS.showToolTiming),
		showToolMilliseconds: booleanSetting(settings.showToolMilliseconds, DEFAULT_SETTINGS.showToolMilliseconds),
		showToolDuration: booleanSetting(settings.showToolDuration, DEFAULT_SETTINGS.showToolDuration),
	};
}

function timingDetails(
	turnIndex: number,
	timing: Timing,
	displayToolCallId?: string,
): TurnTimestampDetails {
	return {
		turnIndex,
		startedAt: new Date(timing.startedAtMs).toISOString(),
		completedAt: new Date(timing.completedAtMs).toISOString(),
		elapsedMs: Math.max(0, timing.completedAtMs - timing.startedAtMs),
		...(displayToolCallId ? { displayToolCallId } : {}),
	};
}

function timingFromDetails(details: unknown): Timing | undefined {
	if (typeof details !== "object" || details === null) return undefined;
	const candidate = details as { startedAt?: unknown; completedAt?: unknown };
	if (typeof candidate.startedAt !== "string" || typeof candidate.completedAt !== "string") return undefined;
	const startedAtMs = Date.parse(candidate.startedAt);
	const completedAtMs = Date.parse(candidate.completedAt);
	if (!Number.isFinite(startedAtMs) || !Number.isFinite(completedAtMs)) return undefined;
	return { startedAtMs, completedAtMs };
}

function hydrateToolCardTimings(entries: readonly unknown[], cards: TimingCards): void {
	for (const entry of entries) {
		if (typeof entry !== "object" || entry === null) continue;
		const candidate = entry as { type?: unknown; customType?: unknown; data?: unknown };
		if (candidate.type !== "custom" || typeof candidate.customType !== "string") continue;

		if (candidate.customType === TOOL_RECORD_TYPE) {
			if (typeof candidate.data !== "object" || candidate.data === null) continue;
			const details = candidate.data as { toolCallId?: unknown; toolDisplay?: unknown };
			const timing = timingFromDetails(candidate.data);
			if (typeof details.toolCallId !== "string" || !timing) continue;
			cards.set(details.toolCallId, {
				tool: timing,
				toolDisplay: toolDisplayFromUnknown(details.toolDisplay),
			});
			continue;
		}

		if (candidate.customType === TURN_RECORD_TYPE) {
			if (typeof candidate.data !== "object" || candidate.data === null) continue;
			const details = candidate.data as { displayToolCallId?: unknown };
			const timing = timingFromDetails(candidate.data);
			if (typeof details.displayToolCallId !== "string" || !timing) continue;
			cards.set(details.displayToolCallId, { turn: timing });
		}
	}
}

function createExtension(loadSettings: SettingsLoader) {
	return function turnTimestamps(pi: ExtensionAPI) {
		let activeTurn: ActiveTurn | undefined;
		const toolStarts = new Map<string, number>();
		const cards = new TimingCards();
		let cachedSettings = DEFAULT_SETTINGS;

		pi.setLabel("Turn timestamps");
		pi.registerTranscriptPresenter(cards.present);

		const refreshSettings = async (cwd: string): Promise<TimingSettings> => {
			try {
				cachedSettings = await loadSettings(cwd);
			} catch (error) {
				pi.logger.warn("Failed to load turn timestamp settings; using cached/default values", {
					extension: PLUGIN_NAME,
					error: String(error),
				});
			}
			return cachedSettings;
		};

		const restoreCardTimings = async (_event: unknown, ctx: ExtensionContext) => {
			activeTurn = undefined;
			toolStarts.clear();
			const changed = new Set(cards.byId.keys());
			cards.byId.clear();
			hydrateToolCardTimings(ctx.sessionManager.getBranch(), cards);
			for (const id of cards.byId.keys()) changed.add(id);
			if (changed.size) ctx.ui.refreshTranscript([...changed]);
			await refreshSettings(ctx.cwd);
		};

		pi.on("session_start", restoreCardTimings);
		pi.on("session_switch", restoreCardTimings);
		pi.on("session_branch", restoreCardTimings);
		pi.on("session_tree", restoreCardTimings);

		pi.on("turn_start", (event, ctx) => {
			activeTurn = {
				turnIndex: event.turnIndex,
				startedAtMs: event.timestamp,
				settings: refreshSettings(ctx.cwd),
			};
			toolStarts.clear();
		});

		pi.on("tool_call", event => {
			if (activeTurn && !event.parentToolCallId) toolStarts.set(event.toolCallId, Date.now());
		});

		pi.on("tool_result", async (event, ctx) => {
			const turn = activeTurn;
			if (!turn || event.parentToolCallId) return;
			const completedAtMs = Date.now();
			turn.lastResult = { id: event.toolCallId, at: completedAtMs };
			const startedAtMs = toolStarts.get(event.toolCallId);
			toolStarts.delete(event.toolCallId);
			const settings = await turn.settings;
			if (!settings.showToolTiming || startedAtMs === undefined) return;
			const timing = { startedAtMs, completedAtMs };
			const display = toolDisplayOptions(settings);
			const details: ToolTimestampDetails = {
				...timingDetails(turn.turnIndex, timing),
				toolCallId: event.toolCallId,
				toolName: event.toolName,
				isError: event.isError,
				toolDisplay: display,
			};
			pi.appendEntry(TOOL_RECORD_TYPE, details);
			cards.set(event.toolCallId, { tool: timing, toolDisplay: display });
			ctx.ui.refreshTranscript([event.toolCallId]);
		});

		pi.on("turn_end", async (event, ctx) => {
			const turn = activeTurn;
			if (!turn || turn.turnIndex !== event.turnIndex) return;
			const endedAt = Date.now();
			const settings = await turn.settings;
			const last = settings.showTurnTiming ? turn.lastResult : undefined;
			const timing = { startedAtMs: turn.startedAtMs, completedAtMs: last?.at ?? endedAt };
			pi.appendEntry(TURN_RECORD_TYPE, timingDetails(turn.turnIndex, timing, last?.id));
			if (last) {
				cards.set(last.id, { turn: timing });
				ctx.ui.refreshTranscript([last.id]);
			}
			activeTurn = undefined;
			toolStarts.clear();
		});
	};
}

export const createTurnTimestampsExtension = createExtension;
export default createExtension(loadTimingSettings);
