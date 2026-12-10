import { useEffect, useState } from "react";
import { version } from "../../../package.json";
import { startReleaseUpdateChecks } from "./releaseUpdateCheck";

export function useVersionCheck() {
  const [newVersionAvailable, setNewVersionAvailable] = useState(false);
  const [availableVersion, setAvailableVersion] = useState<string | null>(null);

  useEffect(
    () =>
      startReleaseUpdateChecks(
        version,
        setNewVersionAvailable,
        setAvailableVersion,
      ),
    [],
  );

  return {
    newVersionAvailable,
    availableVersion,
    installedVersion: version,
  };
}
