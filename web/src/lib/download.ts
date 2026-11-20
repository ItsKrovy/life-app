export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
  } finally {
    // Give the browser time to start reading the download.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
