interface Buffer extends Uint8Array {
  toString(encoding?: string, start?: number, end?: number): string;
  readUInt32LE(offset?: number): number;
  writeUInt32LE(value: number, offset?: number): number;
  write(str: string, offset?: number, encoding?: string): number;
  subarray(begin?: number, end?: number): Buffer;
}

interface BufferConstructor {
  new (size: number): Buffer;
  from(value: string, encoding?: string): Buffer;
  from(value: Uint8Array | readonly number[]): Buffer;
  alloc(size: number): Buffer;
  concat(list: readonly Uint8Array[], totalLength?: number): Buffer;
  compare(buf1: Uint8Array, buf2: Uint8Array): number;
  isBuffer(obj: unknown): obj is Buffer;
}

declare var Buffer: BufferConstructor;

declare module 'node:fs' {
  export function existsSync(path: string): boolean;
  export function readFileSync(path: string): Buffer;
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function statSync(path: string): { size: number; isFile(): boolean };
}

declare module 'node:path' {
  export function dirname(p: string): string;
  export function resolve(...paths: string[]): string;
  export function join(...paths: string[]): string;
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
}

declare module 'node:vm' {
  export interface Context extends Record<string, unknown> {}
  export function createContext(contextObject?: Record<string, unknown>): Context;
  export function runInContext(
    code: string,
    contextifiedObject: Context,
    options?: { filename?: string }
  ): unknown;
}

declare module '*scripts/amxdBuilder.mjs' {
  export interface MaxBoxAttributes {
    id: string;
    maxclass: string;
    text?: string;
    numinlets: number;
    numoutlets: number;
    patching_rect: number[];
    presentation?: number;
    presentation_rect?: number[];
    filename?: string;
    mode?: number;
    ignoreclick?: number;
    parameter_enable?: number;
    saved_attribute_attributes?: {
      valueof?: Record<string, unknown>;
    };
    patcher?: MaxPatcherBody;
    [key: string]: unknown;
  }

  export interface MaxBoxEntry {
    box: MaxBoxAttributes;
  }

  export interface MaxPatchlineEntry {
    patchline: {
      source: [string, number];
      destination: [string, number];
      order?: number;
      [key: string]: unknown;
    };
  }

  export interface MaxPatcherBody {
    fileversion?: number;
    classnamespace?: string;
    rect?: number[];
    openinpresentation?: number;
    devicewidth?: number;
    boxes: MaxBoxEntry[];
    lines: MaxPatchlineEntry[];
    [key: string]: unknown;
  }

  export interface MaxPatcherRoot {
    patcher: MaxPatcherBody;
  }

  export interface ParsedAmxd {
    deviceType: string;
    metaVersion: number;
    ptchLength: number;
    patcherJson: MaxPatcherRoot;
  }

  export interface PatcherValidationResult {
    ok: boolean;
    errors: string[];
  }

  export function buildTonnetzPatcherJson(): MaxPatcherRoot;
  export function buildAmxdBuffer(patcherJson: MaxPatcherRoot): Buffer;
  export function parseAmxdBuffer(buffer: Buffer | Uint8Array): ParsedAmxd;
  export function validatePatcherIntegrity(patcherJson: MaxPatcherRoot): PatcherValidationResult;
}

declare module '*scripts/build-m4l.mjs' {
  import type { MaxPatcherRoot } from '*scripts/amxdBuilder.mjs';

  export interface BuildM4lArtifactsOptions {
    outDir?: string;
    write?: boolean;
  }

  export interface BuildM4lArtifactsResult {
    outDir: string;
    amxdBuffer: Buffer;
    uiCode: string;
    lomCode: string;
    readme: string;
    patcherJson: MaxPatcherRoot;
  }

  export function buildM4lArtifacts(
    options?: BuildM4lArtifactsOptions
  ): Promise<BuildM4lArtifactsResult>;
}
