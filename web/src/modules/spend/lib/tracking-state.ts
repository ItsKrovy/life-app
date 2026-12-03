type TrackingState = { operationId: string; effectiveAt: string };

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function trackingEnabled(payload: unknown): boolean {
  const envelope = record(payload);
  const data = record(envelope?.data) ?? envelope;
  // Matches the default in isTrackingEnabled without importing the browser module.
  return record(data?.settings)?.trackingEnabled !== false;
}

export function trackingStateFromPayload(payload: unknown): TrackingState | null {
  const state = record(record(payload)?.lifeTrackingState);
  return state && typeof state.operationId === "string" &&
    /^[a-zA-Z0-9_-]{16,100}$/.test(state.operationId) &&
    typeof state.effectiveAt === "string" && Number.isFinite(Date.parse(state.effectiveAt))
    ? { operationId: state.operationId, effectiveAt: state.effectiveAt }
    : null;
}

/** Stamp the authoritative transition identity under the same Spend CAS as the settings change. */
export function stampTrackingState(payload: unknown, previous: unknown, transition: TrackingState): unknown {
  const next = record(payload);
  if (!next) return payload;
  const state = trackingEnabled(payload) !== trackingEnabled(previous)
    ? transition
    : trackingStateFromPayload(previous);
  const { lifeTrackingState: _incomingState, ...data } = next;
  return state ? { ...data, lifeTrackingState: state } : data;
}
