import { setMethods } from "../../../common/methods";
import { MessageToServerKind } from "../../../common/types";
import { Toggle } from "../components/Toggle";
import { ToggleState } from "../utils/enums";
import {
  useBackendCommand,
  useBackendState,
  useFocusRestoreWhenEnabled,
} from "../utils/useWebSocket";

export function Toggles() {
  const { isConnected, state } = useBackendState();
  const { isPending, runCommand } = useBackendCommand();
  const gpuBoostMethod = setMethods.SetAIBoostStatus;
  const sectionRef = useFocusRestoreWhenEnabled<HTMLElement>(
    isConnected && state?.isGpuBoostAvailable === true,
  );
  if (!state) return null;

  return (
    <section ref={sectionRef} className="panel" aria-label="GPU boost settings">
      {state.isGpuBoostAvailable !== true ? (
        <>
          <h2>GPU Boost</h2>
          <p className="capability-unavailable">
            A supported GPU boost control was not detected.
          </p>
        </>
      ) : (
        <>
          <div className="toggle-header">
            <h2>GPU Boost</h2>
            <Toggle
              label="GPU Boost"
              name="gpuBoost"
              describedBy="gpu-boost-status"
              disabled={!isConnected || isPending}
              value={state.gpuBoost ? ToggleState.On : ToggleState.Off}
              onChange={() => {
                if (!gpuBoostMethod) return;
                void runCommand({
                  kind: MessageToServerKind.Set,
                  methodId: gpuBoostMethod.methodId,
                  methodName: gpuBoostMethod.methodName,
                  data: { Data: state.gpuBoost ? 0 : 1 },
                });
              }}
            />
          </div>
          <p
            id="gpu-boost-status"
            className="section-description"
            role="status"
            aria-live="polite"
            style={{ marginTop: 8 }}
          >
            {isPending
              ? "Confirming change…"
              : state.gpuBoost
                ? "Enabled by the server."
                : "Disabled by the server."}
          </p>
        </>
      )}
    </section>
  );
}
