import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type AnalysisRun } from "../api/client";
import { ResultActions } from "./ResultActions";

const run: AnalysisRun = { id: "r1", videoId: "v1", fileName: "demo.mp4", duration: 120, status: "completed", stage: "completed", retentionMode: "standard", resultAvailability: "available", transcript: { mergeWarnings: [], segments: [] } };

describe("result actions", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("reattaches a matching local video without uploading or charging", async () => {
    const attach = vi.fn();
    vi.spyOn(api, "createUploadSession");
    vi.stubGlobal("URL", { ...URL, createObjectURL: vi.fn().mockReturnValue("blob:local"), revokeObjectURL: vi.fn() });
    render(<ResultActions run={run} onAttach={attach} inspectLocalFile={vi.fn().mockResolvedValue(121)} />);

    await userEvent.upload(screen.getByLabelText("重新选择本地原视频"), new File(["x"], "demo.mp4", { type: "video/mp4" }));

    expect(attach).toHaveBeenCalledWith("blob:local", "demo.mp4");
    expect(api.createUploadSession).not.toHaveBeenCalled();
  });

  it("downloads a timestamped TXT from the saved transcript", async () => {
    const createObjectURL = vi.fn().mockReturnValue("blob:transcript");
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    let fileName = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      fileName = this.download;
    });
    const segments = [{ id: "s1", runId: run.id, start: 3601, end: 3605, text: "欢迎回来。" }];
    render(<ResultActions run={{ ...run, transcript: { segments, mergeWarnings: [] } }} onAttach={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "下载逐字稿 TXT" }));
    expect(fileName).toBe("demo.逐字稿.txt");
    const reader = new FileReader();
    const loaded = new Promise((resolve) => { reader.onload = () => resolve(reader.result); });
    reader.readAsText(createObjectURL.mock.calls[0][0]);
    expect(await loaded).toBe("[01:00:01] 欢迎回来。\n");
  });

  it("confirms and permanently deletes result content", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(api, "deleteAnalysisResults").mockResolvedValue(undefined);
    const deleted = vi.fn();
    render(<ResultActions run={run} onAttach={vi.fn()} onDeleted={deleted} />);

    await userEvent.click(screen.getByRole("button", { name: "永久删除结果" }));

    expect(api.deleteAnalysisResults).toHaveBeenCalledWith("r1");
    expect(deleted).toHaveBeenCalled();
  });
});
