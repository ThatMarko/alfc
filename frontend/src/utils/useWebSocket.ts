import {
  createContext,
  use,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type {
  FanControlActivity,
  MessageToClient,
  MessageToServer,
  State,
} from "../../../common/types";

export type Command = Omit<MessageToServer, "requestId">;

export type BackendActions = {
  sendRequest: (message: Command, notify?: boolean) => Promise<MessageToClient>;
  reconnect: () => void;
};

export type BackendState = {
  // The last validated snapshot can remain visible during a disconnect.
  state: State | null;
  // True only after the current socket supplies its own validated snapshot.
  isConnected: boolean;
  connectionError: string | null;
};

export type BackendActivity = {
  activity: FanControlActivity | null;
  isActivityStale: boolean;
  activityStaleSeconds: number | null;
};

export const BackendActionsContext = createContext<BackendActions | null>(null);
export const BackendStateContext = createContext<BackendState | null>(null);
export const BackendActivityContext = createContext<BackendActivity | null>(
  null,
);

export function useBackendActions(): BackendActions {
  const actions = use(BackendActionsContext);
  if (!actions) throw new Error("The backend connection provider is missing.");
  return actions;
}

export function useBackendState(): BackendState {
  const backendState = use(BackendStateContext);
  if (!backendState)
    throw new Error("The backend connection provider is missing.");
  return backendState;
}

export function useBackendActivity(): BackendActivity {
  const backendActivity = use(BackendActivityContext);
  if (!backendActivity)
    throw new Error("The backend connection provider is missing.");
  return backendActivity;
}

function isDisabledElement(element: HTMLElement): boolean {
  return (
    (element instanceof HTMLButtonElement ||
      element instanceof HTMLInputElement ||
      element instanceof HTMLSelectElement ||
      element instanceof HTMLTextAreaElement ||
      element instanceof HTMLFieldSetElement) &&
    element.disabled
  );
}

// Track which control owned focus inside a container, then restore it after a
// connection or capability change re-enables the container. Deliberate focus
// or pointer activity elsewhere clears the remembered control. Command-pending
// recovery stays in useBackendCommand so overlapping requests keep ordering.
export function useFocusRestoreWhenEnabled<T extends HTMLElement>(
  enabled: boolean,
) {
  const containerRef = useRef<T>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (containerRef.current?.contains(target)) {
        lastFocusedRef.current = target;
      } else if (
        target !== document.body &&
        target !== document.documentElement
      ) {
        lastFocusedRef.current = null;
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !containerRef.current?.contains(target)) {
        lastFocusedRef.current = null;
      }
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const target = lastFocusedRef.current;
    lastFocusedRef.current = null;
    const container = containerRef.current;
    if (!container || !target || document.activeElement !== document.body) {
      return;
    }
    const byId = target.id !== "" ? document.getElementById(target.id) : null;
    const candidate =
      target.isConnected && container.contains(target)
        ? target
        : byId && container.contains(byId)
          ? byId
          : null;
    if (candidate && !isDisabledElement(candidate)) {
      candidate.focus({ preventScroll: true });
      return;
    }
    container
      .querySelector<HTMLElement>(
        "input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), a[href]",
      )
      ?.focus({ preventScroll: true });
  }, [enabled]);

  return containerRef;
}

export function useBackendCommand() {
  const { sendRequest } = useBackendActions();
  const [isPending, setIsPending] = useState(false);
  const pendingRef = useRef(false);
  const mountedRef = useRef(true);
  const commandFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (isPending) {
      const onFocus = () => {
        if (
          document.activeElement !== document.body &&
          document.activeElement !== commandFocusRef.current
        )
          commandFocusRef.current = null;
      };
      // Remember navigation even when a second form subsequently disables its
      // own focused control. An older completion must not reclaim that focus.
      document.addEventListener("focusin", onFocus);
      return () => document.removeEventListener("focusin", onFocus);
    }
    const target = commandFocusRef.current;
    commandFocusRef.current = null;
    // Disabling a pending control can move focus to the document body. Restore
    // it after the controls re-enable, while respecting deliberate navigation.
    if (target?.isConnected && document.activeElement === document.body) {
      if (isDisabledElement(target)) {
        const form = target.closest("form");
        const fallback =
          form?.querySelector<HTMLElement>(
            "input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)",
          ) ?? target.closest<HTMLElement>("form[tabindex]");
        fallback?.focus({ preventScroll: true });
      } else {
        target.focus({ preventScroll: true });
      }
    }
    return undefined;
  }, [isPending]);
  const runCommand = useCallback(
    async (message: Command, notify = true) => {
      if (pendingRef.current) return undefined;
      commandFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      pendingRef.current = true;
      setIsPending(true);
      try {
        return await sendRequest(message, notify);
      } catch {
        return undefined;
      } finally {
        // The provider displays the backend error once.
        pendingRef.current = false;
        if (mountedRef.current) setIsPending(false);
      }
    },
    [sendRequest],
  );
  return { isPending, runCommand };
}

// Resync only when this form's backend values change. Unrelated broadcasts
// must not erase edits to another field or fan table.
export function useBackendDraft<T>(backendValue: T) {
  const [draft, setDraft] = useState(() => backendValue);
  const serialized = JSON.stringify(backendValue);
  const [previous, setPrevious] = useState(serialized);
  // Adjust before commit when this field changes; an effect would first
  // commit an outdated draft and then render the whole form a second time.
  if (previous !== serialized) {
    setPrevious(serialized);
    setDraft(() => backendValue);
  }
  return [draft, setDraft] as const;
}
