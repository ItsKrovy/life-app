import { documentChannel, isPusherConfigured, triggerPusher } from "./pusher";

/** Invalidate cached documents without putting financial data on the channel. */
export async function publishDocumentChanged(pathname: string, operationId: string) {
  if (!isPusherConfigured()) return false;
  try {
    return await triggerPusher(documentChannel(), "document-changed", { pathname, operationId });
  } catch (error) {
    // The write already succeeded. Coordinator effects retain the retry job.
    console.error("Document change notification failed", error);
    return false;
  }
}
