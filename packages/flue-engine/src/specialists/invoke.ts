import type { FlueHarness } from "@flue/runtime";

import { getAppConfig } from "../config.js";
import {
  getMigrationSkillCatalog,
  type MigrationSkillMeta,
} from "../skills/catalog.js";

export type SpecialistInvokeInput = {
  skillName: string;
  userPayload: string;
  expectJson?: boolean;
};

export type SpecialistInvokeResult = {
  ok: boolean;
  text: string;
  json?: unknown;
  error?: string;
  skillName: string;
  usedModel?: string;
};

export type SpecialistInvoker = (
  input: SpecialistInvokeInput,
) => Promise<SpecialistInvokeResult>;

function parseJsonLoose(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1));
    }
    throw new Error("No JSON object found in specialist response.");
  }
}

function resolveModel(skill: MigrationSkillMeta): string {
  const cfg = getAppConfig();
  if (skill.modelHint === "code") return cfg.models.code;
  if (skill.modelHint === "orchestrator") return cfg.models.orchestrator;
  return cfg.models.general;
}

/**
 * Build a tool-less nested specialist invoker using FLUE `harness.prompt`.
 * Mirrors OC `invokeSkillChat`: skills have no tools; JSON get one repair retry.
 */
export function createHarnessSpecialistInvoker(harness: FlueHarness): SpecialistInvoker {
  const catalog = getMigrationSkillCatalog();

  return async (input) => {
    const skill = catalog.get(input.skillName);
    if (!skill) {
      return {
        ok: false,
        text: "",
        skillName: input.skillName,
        error: `Unknown skill "${input.skillName}".`,
      };
    }

    const model = resolveModel(skill);
    const jsonHint = input.expectJson
      ? "\n\nReply with a single JSON object only. No markdown fences."
      : "";
    const promptText = `${skill.body}\n\n---\nUSER INPUT:\n${input.userPayload}${jsonHint}`;

    try {
      const first = await harness.prompt(promptText, { model, tools: [] });
      let text = first.text ?? "";
      if (input.expectJson) {
        try {
          return {
            ok: true,
            text,
            json: parseJsonLoose(text),
            skillName: input.skillName,
            usedModel: model,
          };
        } catch {
          const retry = await harness.prompt(
            `${promptText}\n\nYour previous reply was not valid JSON. Return corrected JSON only.\n\nPrevious reply:\n${text}`,
            { model, tools: [] },
          );
          text = retry.text ?? "";
          return {
            ok: true,
            text,
            json: parseJsonLoose(text),
            skillName: input.skillName,
            usedModel: model,
          };
        }
      }
      return { ok: true, text, skillName: input.skillName, usedModel: model };
    } catch (err) {
      return {
        ok: false,
        text: "",
        skillName: input.skillName,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  };
}

/** Test/helpers: always fail closed so deterministic heuristics run. */
export function createNoopSpecialistInvoker(): SpecialistInvoker {
  return async (input) => ({
    ok: false,
    text: "",
    skillName: input.skillName,
    error: "specialist_disabled",
  });
}
