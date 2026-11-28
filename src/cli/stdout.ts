export interface StdoutSink {
  write(chunk: Uint8Array): unknown;
  flush(): unknown;
  unref(): void;
}

export function stdoutWriter(
  signal: AbortSignal,
  sink: StdoutSink = Bun.stdout.writer(),
): (chunk: Uint8Array) => Promise<void> {
  const release = () => sink.unref();
  signal.addEventListener("abort", release, { once: true });
  if (signal.aborted) release();
  return async (chunk) => {
    sink.write(chunk);
    await sink.flush();
  };
}
