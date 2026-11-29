import { AppError } from "@/lib/domain/library";

export async function saveGuestFile(blob: Blob, name: string, format: "json" | "csv" | "zip") {
  if (navigator.userAgent.includes("BangumiJournalAndroid/")) {
    if (blob.size > 32 * 1024 * 1024) throw new AppError(413, "单个安卓导出文件上限为 32 MiB");
    // The Android shell handles this protocol only for the first-party guest settings page.
    const send = (action: string, value: string) => {
      if (window.prompt("journal-local-export:" + action, value) !== "ok")
        throw new AppError(503, "无法打开本地导出，请重试或更新安卓版");
    };
    send("begin", format + ":" + blob.size);
    try {
      const chunk = 24 * 1024;
      for (let offset = 0; offset < blob.size; offset += chunk) {
        const bytes = new Uint8Array(await blob.slice(offset, offset + chunk).arrayBuffer());
        send("append", btoa(String.fromCharCode(...bytes)));
      }
      send("save", "");
    } catch (error) {
      window.prompt("journal-local-export:cancel", "");
      throw error;
    }
    return;
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
