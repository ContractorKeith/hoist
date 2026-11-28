export class DockerError extends Error {
  constructor(
    readonly method: string,
    readonly path: string,
    readonly status: number,
    body: string,
  ) {
    super(`Docker ${method} ${path}: ${status} ${body}`);
    this.name = "DockerError";
  }
}

export type Labels = Record<string, string>;
export type LogStream = ReadableStream<Uint8Array>;

export interface BuildImage {
  contextDir: string;
  tag: string;
  labels: Labels;
}

export interface ContainerSpec {
  image: string;
  labels: Labels;
  port: number;
  publishPort: number | "";
  config?: Record<string, string>;
  volume?: { name: string; path: string };
}

export interface Container {
  volumes?: string[];
  id: string;
  image: string;
  labels: Labels;
}

export interface Volume {
  name: string;
  labels: Labels;
}
export interface ImageTags {
  id: string;
  tags: string[];
}
export interface DockerClient {
  listVolumes(labels?: string[]): Promise<Volume[]>;
  createVolume(name: string, labels: Labels): Promise<void>;
  removeVolume(name: string): Promise<void>;
  ping(signal?: AbortSignal): Promise<void>;
  imagePorts(image: string): Promise<number[]>;
  inspectContainer(
    id: string,
    appPort?: number,
  ): Promise<{
    running: boolean;
    port: number;
    appPort: number;
    labels: Labels;
  } | null>;
  buildImage(input: BuildImage, signal: AbortSignal): Promise<LogStream>;
  createContainer(input: ContainerSpec): Promise<string>;
  startContainer(id: string): Promise<void>;
  stopContainer(id: string): Promise<void>;
  removeContainer(id: string): Promise<void>;
  containerLogs(
    id: string,
    follow?: boolean,
    signal?: AbortSignal,
    tail?: number,
  ): Promise<LogStream>;
  listContainers(labels: Labels, signal?: AbortSignal): Promise<Container[]>;
  listImages(labels: Labels, signal?: AbortSignal): Promise<string[]>;
  listImageTags(
    filter: { label?: string; reference?: string },
    signal?: AbortSignal,
  ): Promise<ImageTags[]>;
  removeImage(image: string): Promise<void>;
}

export type CaddyConfig = Record<string, unknown>;

export class CaddyUnreachableError extends Error {
  constructor(base: string, options?: ErrorOptions) {
    super(
      `Caddy admin API not reachable at ${base}; is \`hoist serve\` running?`,
      options,
    );
    this.name = "CaddyUnreachableError";
  }
}

export interface CaddyAdmin {
  loadConfig(config: CaddyConfig): Promise<void>;
  upsertRoute(host: string, upstream: string): Promise<void>;
  removeRoute(host: string): Promise<void>;
}

export interface AppLocks {
  withLock<T>(
    app: string,
    action: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T>;
  isLocked(app: string): boolean;
}
