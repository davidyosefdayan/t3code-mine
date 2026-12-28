// Personal build: an agent's `send_to_user` call, which the chat shows as a message
// from the agent instead of a tool row.
import type { WorkLogPresentationEntry } from "@t3tools/client-runtime/work-log/presentation";
import { t3ToolResultIndicatesFailure } from "@t3tools/client-runtime/t3ToolSummary";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * The text of an agent's `send_to_user` call, the agent
 * speaking to the user mid-turn; null for every other tool or an empty
 * message. Accepts a V2 `dynamic_tool` item (`{toolName, input}`) and
 * Codex's raw `{server, tool, arguments}`, optionally under `item`.
 */
export function messageToUserText(toolData: unknown): string | null {
  const data = asRecord(toolData);
  const item = asRecord(data?.item) ?? data;
  const name =
    typeof item?.server === "string" && typeof item.tool === "string"
      ? `${item.server}.${item.tool}`
      : typeof data?.toolName === "string"
        ? data.toolName
        : null;
  // Older chats hold calls to the fork's earlier message_user tool.
  const legacy = name !== null && /t3-code(__|\.)message_user$/.test(name);
  if (resolveT3McpToolId(name) !== "send_to_user" && !legacy) return null;
  const input =
    asRecord(item?.arguments) ??
    asRecord(data?.arguments) ??
    asRecord(data?.input) ??
    asRecord(data?.rawInput);
  const message = input?.message;
  return typeof message === "string" && message.trim().length > 0 ? message : null;
}

/**
 * A work entry's `send_to_user` text, or null when the entry
 * is another tool or the call failed, was declined, or was stopped. V2 entries
 * carry the call as their `dynamic_tool` structured payload; older entries
 * only as tool data.
 */
export function workEntryMessageToUserText(
  entry: Pick<WorkLogPresentationEntry, "structuredPayload" | "toolData" | "toolLifecycleStatus">,
): string | null {
  const status = entry.toolLifecycleStatus;
  if (status === "failed" || status === "declined" || status === "stopped") return null;
  const item = entry.structuredPayload;
  if (item?.type === "dynamic_tool") {
    return t3ToolResultIndicatesFailure(item.output) ? null : messageToUserText(item);
  }
  return messageToUserText(entry.toolData);
}
