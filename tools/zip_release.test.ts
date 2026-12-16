import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { inflateRawSync } from "node:zlib";

const execute = promisify(execFile);
const script = path.resolve(import.meta.dirname, "zip-release.ts");

function readZipEntries(buffer: Buffer): {
  name: string;
  method: number;
  time: number;
  date: number;
  data: Buffer;
}[] {
  const entries: {
    name: string;
    method: number;
    time: number;
    date: number;
    data: Buffer;
  }[] = [];
  let offset = 0;
  while (
    offset + 30 <= buffer.length &&
    buffer.readUInt32LE(offset) === 0x04034b50
  ) {
    const method = buffer.readUInt16LE(offset + 8);
    const time = buffer.readUInt16LE(offset + 10);
    const date = buffer.readUInt16LE(offset + 12);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const size = buffer.readUInt32LE(offset + 22);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer
      .subarray(offset + 30, offset + 30 + nameLength)
      .toString("utf8");
    const dataStart = offset + 30 + nameLength + extraLength;
    const payload = buffer.subarray(dataStart, dataStart + compressedSize);
    const data =
      method === 8
        ? Buffer.from(inflateRawSync(payload))
        : Buffer.from(payload);
    expect(data.length).toBe(size);
    entries.push({ name, method, time, date, data });
    offset = dataStart + compressedSize;
  }
  expect(buffer.readUInt32LE(offset)).toBe(0x02014b50);
  const eocdOffset = buffer.length - 22;
  expect(buffer.readUInt32LE(eocdOffset)).toBe(0x06054b50);
  expect(buffer.readUInt16LE(eocdOffset + 10)).toBe(entries.length);
  return entries;
}

describe("zip-release archive writer", () => {
  it("writes deterministic rooted archives independent of file mtimes", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "alfc-zip-test-"));
    const source = path.join(directory, "source");
    const archive = path.join(directory, "nested", "release.zip");
    await mkdir(path.join(source, "nested"), { recursive: true });
    await writeFile(path.join(source, "b.txt"), "beta\n");
    await writeFile(path.join(source, "a.txt"), "alpha\n");
    await writeFile(path.join(source, "empty.bin"), Buffer.alloc(0));
    await writeFile(
      path.join(source, "nested", "repeat.bin"),
      Buffer.from("repeat".repeat(1000)),
    );
    const args = [script, source, archive, "--root", "alfc-v1.0"];
    const env = { ...process.env, SOURCE_DATE_EPOCH: "1700000000" };
    await execute("bun", args, { env });
    const first = await readFile(archive);
    const entries = readZipEntries(first);
    expect(entries.map((entry) => entry.name)).toEqual([
      "alfc-v1.0/a.txt",
      "alfc-v1.0/b.txt",
      "alfc-v1.0/empty.bin",
      "alfc-v1.0/nested/repeat.bin",
    ]);
    expect(entries[0]?.data.toString()).toBe("alpha\n");
    expect(entries[1]?.data.toString()).toBe("beta\n");
    expect(entries[2]?.data.length).toBe(0);
    expect(entries[3]?.data.toString()).toBe("repeat".repeat(1000));
    expect(entries.some((entry) => entry.method === 8)).toBe(true);
    expect(entries.some((entry) => entry.method === 0)).toBe(true);
    const expectedTime = (22 << 11) | (13 << 5) | (20 >> 1);
    const expectedDate = ((2023 - 1980) << 9) | (11 << 5) | 14;
    for (const entry of entries) {
      expect(entry.time).toBe(expectedTime);
      expect(entry.date).toBe(expectedDate);
    }
    await utimes(path.join(source, "a.txt"), new Date(1000), new Date(2000));
    await execute("bun", args, { env });
    expect(await readFile(archive)).toEqual(first);
    await execute("bun", args, {
      env: { ...process.env, SOURCE_DATE_EPOCH: "1700000002" },
    });
    expect(await readFile(archive)).not.toEqual(first);
  });

  it("writes flat archives and rejects invalid roots or epochs", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "alfc-zip-test-"));
    const source = path.join(directory, "source");
    const archive = path.join(directory, "flat.zip");
    await mkdir(path.join(source, "contents", "ui"), { recursive: true });
    await writeFile(path.join(source, "metadata.json"), '{"KPlugin":{}}\n');
    await writeFile(
      path.join(source, "contents", "ui", "Protocol.js"),
      "export {};\n",
    );
    const env = { ...process.env, SOURCE_DATE_EPOCH: "1700000000" };
    await execute("bun", [script, source, archive], { env });
    const entries = readZipEntries(await readFile(archive));
    expect(entries.map((entry) => entry.name)).toEqual([
      "contents/ui/Protocol.js",
      "metadata.json",
    ]);
    await expect(
      execute("bun", [script, source, archive, "--root", "../escape"], { env }),
    ).rejects.toThrow(/relative POSIX path/);
    await expect(
      execute("bun", [script, source, archive], {
        env: { ...process.env, SOURCE_DATE_EPOCH: "not-a-number" },
      }),
    ).rejects.toThrow(/SOURCE_DATE_EPOCH/);
  });
});
