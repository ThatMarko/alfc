import { useState } from "react";
import { useVersionCheck } from "../utils/useVersionCheck";

export function UpdateNotification() {
  const { newVersionAvailable, availableVersion, installedVersion } =
    useVersionCheck();
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const versionKey = availableVersion ?? "";
  const dismissed =
    dismissedVersion !== null && dismissedVersion === versionKey;

  if (!newVersionAvailable || dismissed) return null;

  return (
    <aside className="update-banner" aria-label="Update available">
      <div className="update-banner-text">
        <strong>
          {availableVersion
            ? `ALFC ${availableVersion} is available`
            : "A new ALFC version is available"}
        </strong>
        <span>Installed: v{installedVersion}</span>
      </div>
      <div className="update-banner-actions">
        <a
          className="update-banner-link"
          href="https://github.com/ThatMarko/alfc/releases/latest"
          target="_blank"
          rel="noopener noreferrer"
        >
          View release
        </a>
        <button
          type="button"
          className="secondary-button"
          onClick={() => setDismissedVersion(versionKey)}
        >
          Dismiss
        </button>
      </div>
    </aside>
  );
}
