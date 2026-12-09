import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { formatToolCardSegments, type ToolCardTimings } from "./format";

/** Timings belong to one extension binding and its selected session branch. */
export class TimingCards {
	readonly byId = new Map<string, ToolCardTimings>();

	set(id: string, patch: ToolCardTimings): void {
		this.byId.set(id, { ...this.byId.get(id), ...patch });
	}

	readonly present: Parameters<ExtensionAPI["registerTranscriptPresenter"]>[0] = block => {
		if (block.type !== "toolCall") return;
		const timing = this.byId.get(block.id);
		if (timing) return { compact: { rows: formatToolCardSegments(timing) } };
	};
}
