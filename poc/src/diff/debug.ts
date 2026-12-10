import { ResponseJsonError } from "./memory.js";

export function createDebugLogger(enabled: boolean, apiKey: string | undefined) {
  function write(message: string) {
    console.error(apiKey ? message.replaceAll(apiKey, "[REDACTED]") : message);
  }

  return {
    responseMetadata(blockTypes: string[], stopReason: string | null) {
      if (!enabled) return;
      write(`[debug] content block types: ${JSON.stringify(blockTypes)}`);
      write(`[debug] stop_reason: ${JSON.stringify(stopReason)}`);
    },
    responseText(text: string) {
      if (!enabled) return;
      write(`[debug] API応答本文（JSON解析前）:\n${text}`);
    },
    parseError(error: unknown) {
      if (!enabled || !(error instanceof ResponseJsonError) || !(error.cause instanceof Error)) return;
      // JSON.parse の例外文やスタックには、未検査の応答の抜粋が含まれる。
      const position = / at position (\d+)(?: \(line (\d+) column (\d+)\))?$/.exec(error.cause.message);
      const location = position ? ` at position ${position[1]}` : "";
      write(`[debug] JSON解析の例外: SyntaxError${location}（応答の抜粋は省略）`);
    },
  };
}
