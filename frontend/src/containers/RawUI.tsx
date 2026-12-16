import React, { useMemo, useRef, useState } from "react";
import { MessageToServerKind } from "../../../common/types";
import {
  argumentMaximum,
  getMethods,
  managedFanMethods,
  setMethods,
  type MethodArgumentType,
} from "../../../common/methods";
import { parseIntegerInRange, validationToast } from "../utils/misc";
import {
  useBackendCommand,
  useBackendState,
  useFocusRestoreWhenEnabled,
} from "../utils/useWebSocket";

const Kind = {
  Get: MessageToServerKind.Get,
  Set: MessageToServerKind.Set,
} as const;
type Kind = (typeof Kind)[keyof typeof Kind];

function matchesMethodQuery(
  name: string,
  description: string,
  query: string,
): boolean {
  const normalized = query.trim().toLowerCase();
  return (
    normalized === "" ||
    name.toLowerCase().includes(normalized) ||
    description.toLowerCase().includes(normalized)
  );
}

export function RawUI() {
  const runRef = useRef<HTMLButtonElement>(null);
  const argRef = useRef<Record<string, HTMLInputElement | null>>({});

  const [kind, setKind] = useState<Kind>(Kind.Get);
  const [methodName, setMethodName] = useState("");
  const [methodFilter, setMethodFilter] = useState("");
  const [args, setArgs] = useState<{ [key: string]: string }>({});
  const [isVisible, setIsVisible] = useState(false);
  const [result, setResult] = useState("");
  const [copied, setCopied] = useState(false);
  const [statusAnnouncement, setStatusAnnouncement] = useState("");

  const { isConnected, state } = useBackendState();
  const { isPending: isRunning, runCommand } = useBackendCommand();
  const formRef = useFocusRestoreWhenEnabled<HTMLFormElement>(isConnected);

  const methods = kind === Kind.Get ? getMethods : setMethods;

  const methodNameOptions = useMemo(() => {
    return Object.entries(methods)
      .filter(([name, method]) =>
        matchesMethodQuery(name, method.description, methodFilter),
      )
      .map(([name]) => {
        const label =
          kind === Kind.Set && managedFanMethods.has(name)
            ? `${name} (managed by ALFC)`
            : name;
        return (
          <option key={name} value={name}>
            {label}
          </option>
        );
      });
  }, [kind, methodFilter, methods]);

  const selectedMethod = methodName !== "" ? methods[methodName] : undefined;
  const argErrors = useMemo(() => {
    const errors: Record<string, string> = {};
    if (!selectedMethod) return errors;
    for (const arg of selectedMethod.inArgs) {
      const max =
        kind === Kind.Set && methodName === "SetAIBoostStatus"
          ? 1
          : argumentMaximum(arg.type);
      if (parseIntegerInRange(args[arg.name] ?? "", 0, max) === null) {
        errors[arg.name] = `Must be a whole number from 0 to ${max}.`;
      }
    }
    return errors;
  }, [args, kind, methodName, selectedMethod]);

  if (!state) {
    return null;
  }

  const isBusy = !isConnected || isRunning;
  const maximumForArgument = (type: MethodArgumentType) =>
    kind === Kind.Set && methodName === "SetAIBoostStatus"
      ? 1
      : argumentMaximum(type);

  const onKindChange: React.ChangeEventHandler<HTMLInputElement> = (event) => {
    setKind(event.target.value as Kind);
    setMethodName("");
    setArgs({});
  };

  const isManaged = kind === Kind.Set && managedFanMethods.has(methodName);
  const isUnavailableBoost =
    kind === Kind.Set &&
    methodName === "SetAIBoostStatus" &&
    state.isGpuBoostAvailable !== true;

  const onSubmit: React.FormEventHandler = (event) => {
    event.preventDefault();
    if (
      !isConnected ||
      !selectedMethod ||
      isRunning ||
      isManaged ||
      isUnavailableBoost
    )
      return;
    const parsedArgs: { [key: string]: number } = {};
    for (const arg of selectedMethod.inArgs) {
      const parsed = parseIntegerInRange(
        args[arg.name] ?? "",
        0,
        maximumForArgument(arg.type),
      );
      if (parsed === null) {
        argRef.current[arg.name]?.focus();
        validationToast(
          `Argument ${arg.name} must be a whole number from 0 to ${maximumForArgument(arg.type)}.`,
          `validation:raw-arg:${arg.name}`,
        );
        return;
      }
      parsedArgs[arg.name] = parsed;
    }
    runRef.current?.focus();
    const targetMethod = methodName;
    void runCommand(
      {
        kind,
        methodId: selectedMethod.methodId,
        methodName: targetMethod,
        data: parsedArgs,
      },
      false,
    ).then((response) => {
      const data = response?.data;
      const display = !response
        ? "Request failed; see the error notification."
        : data === undefined
          ? "OK"
          : typeof data === "number"
            ? `${data} (0x${data.toString(16)})`
            : typeof data === "string" && /^\d+$/.test(data)
              ? `${data} (0x${BigInt(data).toString(16)})`
              : typeof data === "string"
                ? data
                : JSON.stringify(data);
      setResult(`${new Date().toLocaleTimeString()}: ${display}`);
      setCopied(false);
      setStatusAnnouncement(
        response
          ? `${targetMethod} finished: ${display}`
          : `${targetMethod} failed.`,
      );
    });
  };

  const onCopyOutput = async () => {
    if (!result) return;
    if (!navigator.clipboard?.writeText) {
      validationToast(
        "Clipboard access is unavailable. Select the output and copy it manually.",
        "raw-copy-unavailable",
      );
      return;
    }
    try {
      await navigator.clipboard.writeText(result);
      setCopied(true);
      setStatusAnnouncement("Command output copied to clipboard.");
    } catch {
      setCopied(false);
      validationToast(
        "Copy failed. Select the output and copy it manually.",
        "raw-copy-failed",
      );
    }
  };

  const argumentsComponent =
    !selectedMethod || selectedMethod.inArgs.length === 0 ? null : (
      <div className="raw-args">
        <span className="raw-args-heading">Arguments</span>
        {selectedMethod.inArgs.map((arg) => {
          const max = maximumForArgument(arg.type);
          const inputId = `raw-arg-${arg.name}`;
          const descId = `raw-arg-${arg.name}-desc`;
          const errorId = `raw-arg-${arg.name}-error`;
          const error = argErrors[arg.name];
          return (
            <div key={arg.name} className="field raw-arg-field">
              <label htmlFor={inputId}>
                {arg.name} <em>({arg.type})</em>
              </label>
              <input
                id={inputId}
                type="number"
                min={0}
                max={max}
                required
                step={1}
                disabled={isBusy}
                aria-describedby={error ? `${descId} ${errorId}` : descId}
                aria-invalid={error !== undefined || undefined}
                ref={(element) => {
                  argRef.current[arg.name] = element;
                }}
                onChange={(event) => {
                  setArgs((prev) => ({
                    ...prev,
                    [arg.name]: event.target.value,
                  }));
                }}
                value={args[arg.name] ?? ""}
              />
              <small id={descId}>
                {arg.description} (0–{max})
              </small>
              {error && (
                <span id={errorId} className="field-error" role="alert">
                  {error}
                </span>
              )}
            </div>
          );
        })}
      </div>
    );

  const isRunnable =
    isConnected &&
    !isManaged &&
    !isUnavailableBoost &&
    selectedMethod !== undefined &&
    Object.keys(argErrors).length === 0;

  return (
    <section className="panel" aria-label="Advanced diagnostics">
      <h2 className="raw-disclosure-heading">
        <button
          type="button"
          className="raw-disclosure-button"
          onClick={() => setIsVisible((open) => !open)}
          aria-expanded={isVisible}
          aria-controls={isVisible ? "raw-ui-content" : undefined}
        >
          <span aria-hidden="true">{isVisible ? "▾" : "▸"}</span> Advanced
          diagnostics
        </button>
      </h2>
      {isVisible && (
        <div id="raw-ui-content" className="raw-content">
          <p className="section-description">
            Advanced hardware commands. Availability depends on the laptop and
            operating system. Use the fan controls above for managed fan
            settings.
          </p>
          {kind === Kind.Set && (
            <p className="raw-caution" role="note">
              Caution: Set commands write directly to laptop firmware. Verify
              the method and argument values before running.
            </p>
          )}
          {isManaged && (
            <p role="status" className="section-description">
              This fan setting is managed by the backend. Use automatic mode,
              fixed speed, or the fan curve editor above.
            </p>
          )}
          {isUnavailableBoost && (
            <p role="status" className="section-description">
              GPU boost is not available on this system.
            </p>
          )}
          <div className="raw-controls">
            <form
              ref={formRef}
              noValidate
              className="raw-form"
              onSubmit={onSubmit}
            >
              <fieldset className="raw-kind-group" disabled={isBusy}>
                <legend>Command type</legend>
                <label>
                  <input
                    type="radio"
                    name="kind"
                    value={Kind.Get}
                    checked={kind === Kind.Get}
                    onChange={onKindChange}
                  />
                  Get
                </label>
                <label>
                  <input
                    type="radio"
                    name="kind"
                    value={Kind.Set}
                    checked={kind === Kind.Set}
                    onChange={onKindChange}
                  />
                  Set
                </label>
              </fieldset>
              <div className="raw-method-picker">
                <div className="field raw-filter-field">
                  <label htmlFor="raw-method-filter">Filter methods</label>
                  <input
                    id="raw-method-filter"
                    type="search"
                    placeholder="Filter by name or description…"
                    disabled={isBusy}
                    value={methodFilter}
                    onChange={(event) => {
                      const nextFilter = event.target.value;
                      setMethodFilter(nextFilter);
                      const selected =
                        methodName !== "" ? methods[methodName] : undefined;
                      if (
                        selected &&
                        !matchesMethodQuery(
                          methodName,
                          selected.description,
                          nextFilter,
                        )
                      ) {
                        setMethodName("");
                        setArgs({});
                      }
                    }}
                  />
                </div>
                <select
                  id="raw-method-name"
                  name="methodName"
                  aria-label="WMI method name"
                  size={10}
                  disabled={isBusy}
                  value={methodName}
                  onChange={(event) => {
                    setArgs({});
                    setMethodName(event.target.value);
                  }}
                >
                  <option value="" disabled>
                    Select a method
                  </option>
                  {methodNameOptions}
                </select>
              </div>
              {selectedMethod && (
                <div className="raw-method-meta">
                  <p>
                    <strong>{selectedMethod.methodName}</strong>{" "}
                    <code>ID {selectedMethod.methodId}</code>
                  </p>
                  <p className="section-description">
                    {selectedMethod.description}
                  </p>
                  {selectedMethod.outArgs.length > 0 && (
                    <p className="raw-out-args">
                      Returns:{" "}
                      {selectedMethod.outArgs
                        .map((arg) => `${arg.name} (${arg.type})`)
                        .join(", ")}
                    </p>
                  )}
                </div>
              )}
              {argumentsComponent}
              <div>
                <button
                  disabled={!isRunnable || isRunning}
                  type="submit"
                  ref={runRef}
                >
                  {isRunning ? "Running…" : "Run"}
                </button>
              </div>
            </form>
            <div className="raw-output-panel">
              <div className="raw-output-header">
                <label htmlFor="raw-command-output">Output</label>
                <button
                  type="button"
                  className="secondary-button raw-copy-button"
                  disabled={!result}
                  onClick={() => void onCopyOutput()}
                >
                  {copied ? "Copied" : "Copy output"}
                </button>
              </div>
              <textarea
                id="raw-command-output"
                readOnly
                aria-label="WMI command output"
                rows={4}
                cols={40}
                value={result}
              />
            </div>
          </div>
          <p className="sr-only" role="status" aria-live="polite">
            {statusAnnouncement}
          </p>
        </div>
      )}
    </section>
  );
}
