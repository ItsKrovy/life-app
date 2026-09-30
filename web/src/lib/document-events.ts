import { isPusherConfigured, triggerPusher } from "./pusher";

/** Invalidate cached documents without putting financial data on the channel. */
export async function publishDocumentChanged(pathname: string, operationId: string) {
  if (!isPusherConfigured()) return;
  try {
    await triggerPusher("spend", "document-changed", { pathname, operationId });
  } catch (error) {
    // The write already succeeded. Scheduled sync recovers missed events.
    console.error("Document change notification failed", error);
  }
}
