import * as v from "valibot";

import type { ComponentBlock, ComponentBlockType } from "./blocks.js";

/**
 * Shared Component Registry describing reusable UI components (for example,
 * Drupal Single Directory Components + Paragraph bundles).
 *
 * The migration agent validates every mapped IR block against this registry
 * so the LLM can only emit approved, reusable components.
 */

export const ComponentDefinitionSchema = v.object({
  /** Canonical IR block type this component renders. */
  irBlockType: v.picklist([
    "hero",
    "rich_text",
    "accordion_group",
    "data_table",
    "callout",
    "card_grid",
    "media_embed",
    "views_embed",
    "document_list",
    "cta_banner",
  ]),
  /** Reusable component machine id (e.g. "design_system:accordion_group"). */
  componentId: v.pipe(v.string(), v.minLength(1)),
  name: v.pipe(v.string(), v.minLength(1)),
  description: v.optional(v.string()),
  /** Target CMS storage bundle (e.g. Drupal Paragraph bundle "accordion_group"). */
  cmsBundle: v.optional(v.string()),
  /** Required prop names from the SDC / component schema. */
  requiredProps: v.array(v.string()),
  /** Optional prop names from the SDC / component schema. */
  optionalProps: v.optional(v.array(v.string())),
  /** Whether this component is ready for headless JSON serialization. */
  headlessReady: v.optional(v.boolean()),
});

export const ComponentRegistrySchema = v.object({
  version: v.literal(1),
  designSystem: v.pipe(v.string(), v.minLength(1)),
  components: v.array(ComponentDefinitionSchema),
});

export type ComponentDefinition = v.InferOutput<typeof ComponentDefinitionSchema>;
export type ComponentRegistry = v.InferOutput<typeof ComponentRegistrySchema>;

export function validateBlocksAgainstRegistry(
  blocks: readonly ComponentBlock[],
  registry: ComponentRegistry,
): { ok: boolean; errors: string[] } {
  const errors: string[] = [];
  const byType = new Map<ComponentBlockType, ComponentDefinition>(
    registry.components.map((c) => [c.irBlockType, c]),
  );
  const seenIds = new Set<string>();

  for (const block of blocks) {
    if (seenIds.has(block.id)) {
      errors.push(`Duplicate block id "${block.id}".`);
    }
    seenIds.add(block.id);

    const def = byType.get(block.type);
    if (!def) {
      errors.push(
        `Block "${block.id}" uses type "${block.type}", which is not registered in component registry "${registry.designSystem}".`,
      );
      continue;
    }

    const props = block.props as Record<string, unknown>;
    for (const reqProp of def.requiredProps) {
      const value = props[reqProp];
      if (value === undefined || value === null || value === "") {
        errors.push(
          `Block "${block.id}" (${def.componentId}) is missing required prop "${reqProp}".`,
        );
      }
    }
  }

  return { ok: errors.length === 0, errors };
}
