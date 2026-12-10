import { link, lstat, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join, parse, resolve } from "node:path";
import { formatTranscriptText } from "@videoanalyze/domain";
import { mergeChunkTranscripts } from "../analysis/transcript-merge.js";
import { buildChunkManifest } from "../media/chunk-manifest.js";
import { createMediaProcessor } from "../media/media-processor.js";
import { createConfiguredAsrProvider } from "../providers/asr-provider.js";
import { QWEN_ASR_CHUNK_SECONDS } from "../providers/qwen-omni-asr.js";

async function main() {
  const [source, destination, ...extra] = process.argv.slice(2);
  if (!source || extra.length) throw new Error("用法：pnpm transcribe <音视频文件> [输出.txt]");
  const input = resolve(source);
  const output = resolve(destination ?? join(dirname(input), parse(input).name + ".逐字稿.txt"));
  if (await lstat(output).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  })) throw new Error(`输出文件已存在，请指定新的文件名：${output}`);

  const media = createMediaProcessor({});
  const provider = createConfiguredAsrProvider();
  const directory = await mkdtemp(join(dirname(output), ".transcribe-"));
  try {
    const audio = join(directory, "source.flac");
    await media.extractAudio(input, audio);
    const { duration } = await media.probeAudio(audio);
    const { maxUploadBytes } = await provider.capabilities();
    const { chunks } = buildChunkManifest({
      duration, targetSeconds: QWEN_ASR_CHUNK_SECONDS, overlapSeconds: 8,
      maxBytes: maxUploadBytes, estimateBytes: ({ start, end }) => Math.ceil((end - start) * 32000) + 128
    });
    const transcripts = [];
    const wav = join(directory, "chunk.wav");
    for (const chunk of chunks) {
      await media.renderChunk(audio, wav, chunk.start, chunk.duration);
      const { segments } = await provider.transcribeChunk({ audioFile: wav, durationSeconds: chunk.duration, language: null, timestampLevel: "segment" });
      transcripts.push({ ...chunk, segments });
    }
    const { segments, mergeWarnings } = mergeChunkTranscripts({ videoDuration: duration, chunks: transcripts });
    if (!segments.length) throw new Error("未识别到语音。");
    const staged = join(directory, "transcript.txt");
    await writeFile(staged, formatTranscriptText(segments), { mode: 0o600 });
    await link(staged, output);
    console.log(`已保存 ${segments.length} 段逐字稿：${output}`);
    for (const warning of mergeWarnings) console.warn(warning);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "生成逐字稿失败");
  process.exitCode = 1;
});
