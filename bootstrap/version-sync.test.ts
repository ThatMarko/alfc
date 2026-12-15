import { readFile } from "node:fs/promises";
import path from "node:path";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

async function readJson(relativePath: string): Promise<unknown> {
  return JSON.parse(
    await readFile(path.join(repositoryRoot, relativePath), "utf8"),
  );
}

function versionOf(value: unknown): unknown {
  return value && typeof value === "object" && "version" in value
    ? value.version
    : undefined;
}

describe("release versions", () => {
  it("stay identical across package manifests and KPackage metadata", async () => {
    const manifests = await Promise.all(
      ["package.json", "frontend/package.json", "server/package.json"].map(
        (relativePath) => readJson(relativePath),
      ),
    );
    const versions = manifests.map(versionOf);
    const [version] = versions;

    expect(typeof version).toBe("string");
    expect(version).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
    for (const manifestVersion of versions) {
      expect(manifestVersion).toBe(version);
    }

    const metadata = await readJson("plasmoid/package/metadata.json");
    const pluginMetadata =
      metadata && typeof metadata === "object" && "KPlugin" in metadata
        ? metadata.KPlugin
        : undefined;
    const kpackageVersion =
      pluginMetadata &&
      typeof pluginMetadata === "object" &&
      "Version" in pluginMetadata
        ? pluginMetadata.Version
        : undefined;
    expect(kpackageVersion).toBe(version);
  });
});
