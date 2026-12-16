#!/usr/bin/env bun
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { deflateRawSync } from "node:zlib";

type ArchiveEntry = {
  name: string;
  method: 0 | 8;
  crc: number;
  compressedSize: number;
  size: number;
  payload: Buffer;
  offset: number;
};

const CRC_TABLE = new Uint32Array(256);
for (let index = 0; index < CRC_TABLE.length; index += 1) {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  CRC_TABLE[index] = value >>> 0;
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < data.length; index += 1) {
    const byte = data[index] ?? 0;
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function parseEpoch(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return 0;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(
      `SOURCE_DATE_EPOCH must be a non-negative whole number of seconds, got ${JSON.stringify(raw)}`,
    );
  }
  return value;
}

function normalizeRoot(raw: string | null): string {
  if (raw === null || raw === "") return "";
  const trimmed = raw.replace(/\/+$/, "");
  if (
    trimmed === "" ||
    trimmed.startsWith("/") ||
    trimmed.includes("\\") ||
    trimmed
      .split("/")
      .some((part) => part === "" || part === "." || part === "..")
  ) {
    throw new Error(
      `--root must be a relative POSIX path without empty, dot, or parent segments, got ${JSON.stringify(raw)}`,
    );
  }
  return trimmed;
}

function dosDateTime(epoch: number): { time: number; date: number } {
  const source = new Date(epoch * 1000);
  const year = source.getUTCFullYear();
  const date =
    Number.isNaN(source.getTime()) || year < 1980
      ? { year: 1980, month: 1, day: 1, hour: 0, minute: 0, second: 0 }
      : year > 2107
        ? { year: 2107, month: 12, day: 31, hour: 23, minute: 59, second: 58 }
        : {
            year,
            month: source.getUTCMonth() + 1,
            day: source.getUTCDate(),
            hour: source.getUTCHours(),
            minute: source.getUTCMinutes(),
            second: source.getUTCSeconds(),
          };
  return {
    time: (date.hour << 11) | (date.minute << 5) | Math.floor(date.second / 2),
    date: ((date.year - 1980) << 9) | (date.month << 5) | date.day,
  };
}

async function collectFiles(
  directory: string,
  prefix = "",
): Promise<{ relativePath: string; absolutePath: string }[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  );
  const files: { relativePath: string; absolutePath: string }[] = [];
  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name);
    const relativePath = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      throw new Error(`Refusing symlink in release archive: ${relativePath}`);
    }
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(absolutePath, relativePath)));
    } else if (entry.isFile()) {
      files.push({ relativePath, absolutePath });
    } else {
      throw new Error(
        `Unsupported file type in release archive: ${relativePath}`,
      );
    }
  }
  return files;
}

function localHeader(
  nameLength: number,
  entry: Omit<ArchiveEntry, "name" | "payload" | "offset">,
  dateTime: { time: number; date: number },
): Buffer {
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0x0800, 6);
  header.writeUInt16LE(entry.method, 8);
  header.writeUInt16LE(dateTime.time, 10);
  header.writeUInt16LE(dateTime.date, 12);
  header.writeUInt32LE(entry.crc, 14);
  header.writeUInt32LE(entry.compressedSize, 18);
  header.writeUInt32LE(entry.size, 22);
  header.writeUInt16LE(nameLength, 26);
  header.writeUInt16LE(0, 28);
  return header;
}

function centralHeader(
  entry: ArchiveEntry,
  nameLength: number,
  dateTime: { time: number; date: number },
): Buffer {
  const header = Buffer.alloc(46);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE((3 << 8) | 20, 4);
  header.writeUInt16LE(20, 6);
  header.writeUInt16LE(0x0800, 8);
  header.writeUInt16LE(entry.method, 10);
  header.writeUInt16LE(dateTime.time, 12);
  header.writeUInt16LE(dateTime.date, 14);
  header.writeUInt32LE(entry.crc, 16);
  header.writeUInt32LE(entry.compressedSize, 20);
  header.writeUInt32LE(entry.size, 24);
  header.writeUInt16LE(nameLength, 28);
  header.writeUInt16LE(0, 30);
  header.writeUInt16LE(0, 32);
  header.writeUInt16LE(0, 34);
  header.writeUInt16LE(0, 36);
  header.writeUInt32LE(0o100644 * 0x10000, 38);
  header.writeUInt32LE(entry.offset, 42);
  return header;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const positional: string[] = [];
  let root: string | null = null;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index] ?? "";
    if (argument === "--root") {
      const value = args[index + 1];
      if (value === undefined) throw new Error("--root requires a value");
      root = value;
      index += 1;
    } else if (argument.startsWith("--")) {
      throw new Error(`Unknown option: ${argument}`);
    } else {
      positional.push(argument);
    }
  }
  if (positional.length !== 2) {
    throw new Error(
      "Usage: bun tools/zip-release.ts <source-dir> <archive.zip> [--root <name>]",
    );
  }
  const source = path.resolve(positional[0] ?? "");
  const archive = path.resolve(positional[1] ?? "");
  const archiveRoot = normalizeRoot(root);
  const epoch = parseEpoch(process.env.SOURCE_DATE_EPOCH);
  const dateTime = dosDateTime(epoch);
  const files = await collectFiles(source);
  files.sort((left, right) =>
    left.relativePath < right.relativePath
      ? -1
      : left.relativePath > right.relativePath
        ? 1
        : 0,
  );
  if (files.length > 0xffff) {
    throw new Error(
      `Too many entries for a non-ZIP64 archive: ${files.length}`,
    );
  }
  const chunks: Buffer[] = [];
  const entries: ArchiveEntry[] = [];
  let offset = 0;
  for (const file of files) {
    const name =
      archiveRoot === ""
        ? file.relativePath
        : `${archiveRoot}/${file.relativePath}`;
    const nameBytes = Buffer.from(name, "utf8");
    if (nameBytes.length > 0xffff) {
      throw new Error(`Archive entry name is too long: ${name}`);
    }
    const data = await readFile(file.absolutePath);
    if (data.length > 0xffffffff) {
      throw new Error(
        `Archive entry is too large for a non-ZIP64 archive: ${name}`,
      );
    }
    const compressed = deflateRawSync(data, { level: 9 });
    const useDeflate = compressed.length < data.length;
    const payload = useDeflate ? Buffer.from(compressed) : data;
    const entry: ArchiveEntry = {
      name,
      method: useDeflate ? 8 : 0,
      crc: crc32(data),
      compressedSize: payload.length,
      size: data.length,
      payload,
      offset,
    };
    if (entry.compressedSize > 0xffffffff || entry.offset > 0xffffffff) {
      throw new Error(`Archive grew beyond non-ZIP64 limits: ${name}`);
    }
    const header = localHeader(nameBytes.length, entry, dateTime);
    chunks.push(header, nameBytes, payload);
    offset += header.length + nameBytes.length + payload.length;
    entries.push(entry);
  }
  const centralOffset = offset;
  let centralSize = 0;
  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, "utf8");
    const header = centralHeader(entry, nameBytes.length, dateTime);
    chunks.push(header, nameBytes);
    centralSize += header.length + nameBytes.length;
  }
  if (centralSize > 0xffffffff || centralOffset > 0xffffffff) {
    throw new Error("Archive central directory exceeds non-ZIP64 limits");
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(centralOffset, 16);
  end.writeUInt16LE(0, 20);
  chunks.push(end);
  await mkdir(path.dirname(archive), { recursive: true });
  await writeFile(archive, Buffer.concat(chunks));
  console.log(`Wrote ${entries.length} entries to ${archive}`);
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(
      `zip-release: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  }
}
