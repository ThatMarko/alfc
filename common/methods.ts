import { mofGet } from "./mofGet";
import { mofSet } from "./mofSet";

const INPUT_TYPE_BYTES = { uint8: 1 } as const;
const OUTPUT_TYPE_BYTES = { uint8: 1, uint16: 2 } as const;

export type MethodArgumentType = "uint8" | "uint16";

export type MethodArgument = {
  description: string;
  name: string;
  type: MethodArgumentType;
};

export type WmiMethods = {
  [name: string]: {
    methodId: string;
    methodName: string;
    description: string;
    inArgs: MethodArgument[];
    outArgs: MethodArgument[];
    outputBytes: number;
  };
};

export function argumentMaximum(type: MethodArgumentType): number {
  return type === "uint16" ? 0xffff : 0xff;
}

function isInputType(type: string): type is keyof typeof INPUT_TYPE_BYTES {
  return Object.hasOwn(INPUT_TYPE_BYTES, type);
}

function isOutputType(type: string): type is keyof typeof OUTPUT_TYPE_BYTES {
  return Object.hasOwn(OUTPUT_TYPE_BYTES, type);
}

export function parseMof(mof: string): WmiMethods {
  const methods: WmiMethods = {};
  const methodIds = new Set<string>();
  for (const [index, rawMethod] of mof.split("\n").entries()) {
    const line = rawMethod.trim();
    if (line === "") continue;
    // parse metadata and raw args string
    const match = line.match(
      /.+?\((?<methodId>.+?)\).+?Description\("(?<description>.+?)"\)] void (?<methodName>.+?)\((?<args>.+?)\);/,
    );
    if (!match?.groups) {
      throw new TypeError(`Malformed MOF method line ${index + 1}: ${line}`);
    }
    const { methodId, description, methodName, args } = match.groups;
    if (!methodId || !description || !methodName || !args) {
      throw new TypeError(`Incomplete MOF method line ${index + 1}: ${line}`);
    }
    if (methodIds.has(methodId)) {
      throw new TypeError(`Duplicate MOF method ID ${methodId}`);
    }
    if (Object.hasOwn(methods, methodName)) {
      throw new TypeError(`Duplicate MOF method name ${methodName}`);
    }
    methodIds.add(methodId);

    const inArgs: MethodArgument[] = [];
    const outArgs: MethodArgument[] = [];
    const rawArgs = args.substring(1).split(", [");
    for (const rawArg of rawArgs) {
      const argsMatch = rawArg.match(
        /(?<kind>in|out), Description\("(?<description>.+?)"\)] (?<type>.+?) (?<name>.+?)$/,
      );
      if (!argsMatch?.groups) {
        throw new TypeError(
          `Malformed MOF argument for ${methodName}: ${rawArg}`,
        );
      }
      const { kind, description: argDesc, type, name } = argsMatch.groups;
      if (!kind || !argDesc || !type || !name) {
        throw new TypeError(
          `Incomplete MOF argument for ${methodName}: ${rawArg}`,
        );
      }
      if (kind === "in") {
        if (!isInputType(type)) {
          throw new TypeError(
            `Unsupported in argument type '${type}' for ${methodName}.${name}`,
          );
        }
        inArgs.push({ description: argDesc, type, name });
      } else {
        if (!isOutputType(type)) {
          throw new TypeError(
            `Unsupported out argument type '${type}' for ${methodName}.${name}`,
          );
        }
        outArgs.push({ description: argDesc, type, name });
      }
    }

    const outputBytes = outArgs.reduce(
      (count, argument) => count + OUTPUT_TYPE_BYTES[argument.type],
      0,
    );

    methods[methodName] = {
      methodId,
      methodName,
      description,
      inArgs,
      outArgs,
      outputBytes,
    };
  }

  const result: WmiMethods = {};
  for (const key of Object.keys(methods).sort()) {
    const method = methods[key];
    if (method) result[key] = method;
  }
  return result;
}

export const getMethods = parseMof(mofGet);
export const setMethods = parseMof(mofSet);

// Managed fan mode/speed is authoritative across the web UI and Plasma.
// Raw diagnostics must not bypass that controller.
export const managedFanMethods = new Set([
  "SetGPUFanDuty",
  "SetSuperQuiet",
  "SetDeepFan",
  "SetCurrentFanStep",
  "SetStepFanStatus",
  "SetFanIndexValue",
  "SetFixedFanStatus",
  "SetFixedFanSpeed",
  "SetFanAdjustStatus",
  "SetAutoFanStatus",
  "TurnOffFan",
  "SetFanSpeed",
]);
