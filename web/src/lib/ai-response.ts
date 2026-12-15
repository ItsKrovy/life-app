export const APP_AI_SETTINGS = {
  model: "gpt-6.3-astra",
  reasoning: { effort: "max" },
  service_tier: "default",
  max_output_tokens: 32_000,
  store: false,
} as const;

/** Shared Responses transport for finance reports, savings plans and loan advice. */
export async function generateJsonResponse(
  request: { model: string; [key: string]: unknown },
  fetcher = fetch,
  onUsage?: (usage: Record<string, number>) => void,
): Promise<{ value: unknown; usage: Record<string, number> }> {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (!key || !request.model) throw new Error("ai_not_configured");
  const response = await fetcher("https://api.openai.com/v1/responses", {
    method: "POST",
    signal: AbortSignal.timeout(120_000),
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ...request, store: false }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const code = error?.error?.code;
    throw new Error(
      `ai_http_${response.status}${typeof code === "string" && /^[a-z_]{1,60}$/.test(code) ? `_${code}` : ""}`,
    );
  }
  const body = await response.json();
  const usage = Object.fromEntries(
    Object.entries(body.usage ?? {}).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === "number" && Number.isFinite(entry[1]),
    ),
  );
  if (body.usage) onUsage?.(usage);
  if (body.status !== "completed" || !Array.isArray(body.output))
    throw new Error("ai_incomplete_response");
  const content = body.output.flatMap(
    (item: { content?: { type: string; text?: string }[] }) =>
      item.content ?? [],
  );
  if (content.some((part: { type: string }) => part.type === "refusal"))
    throw new Error("ai_refused");
  const text = content
    .filter((part: { type: string }) => part.type === "output_text")
    .map((part: { text?: string }) => part.text ?? "")
    .join("");
  if (text.length > 20_000) throw new Error("ai_output_too_long");
  return { value: JSON.parse(text), usage };
}
