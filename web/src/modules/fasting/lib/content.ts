import catalog from "../../../../../shared/fasting/catalog.json";
export { catalog };
export const catalogVersion = catalog.version;
export const timeline = catalog.timelineIds.map((id) =>
  catalog.cards.find((c) => c.id === id)!,
);
export const autophagyGuide = catalog.cards.find((c) => c.id === "duration")!;
export function currentGuide(elapsedSeconds: number) {
  return (
    timeline
      .filter((c) => c.deliveryCheckpointMinutes * 60 <= elapsedSeconds)
      .at(-1) ?? timeline[0]
  );
}
export function endingGuide(durationSeconds: number) {
  return catalog.cards.find(
    (c) =>
      c.id ===
      (durationSeconds > 5 * 86400
        ? "long-ending"
        : durationSeconds >= 86400
          ? "extended-ending"
          : "meal"),
  )!;
}
export type GuideCard = (typeof catalog.cards)[number];
