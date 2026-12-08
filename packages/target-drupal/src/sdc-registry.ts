import { readdir, readFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { parse as parseYaml } from "yaml";

import type {
  ComponentBlockType,
  ComponentDefinition,
  ComponentRegistry,
} from "@cms-migrator/core-ir";

/**
 * Loads Drupal 10/11 Single Directory Component (`*.component.yml`) manifests
 * into a `ComponentRegistry`.
 *
 * Keeps the migration agent bound to standard, reusable Drupal SDC + Paragraph
 * components (no Sigma or proprietary layout blobs).
 */

type SdcYaml = {
  name?: string;
  description?: string;
  props?: {
    required?: string[];
    properties?: Record<string, unknown>;
  };
  "x-migrator"?: {
    irBlockType?: ComponentBlockType;
    cmsBundle?: string;
    headlessReady?: boolean;
  };
};

const KNOWN_IR_TYPES = new Set<ComponentBlockType>([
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
]);

function inferIrBlockType(machineName: string): ComponentBlockType | null {
  const normalized = machineName.replace(/-/g, "_").toLowerCase() as ComponentBlockType;
  return KNOWN_IR_TYPES.has(normalized) ? normalized : null;
}

export function parseSdcComponentYaml(
  yamlText: string,
  namespace: string,
  machineName: string,
): ComponentDefinition | null {
  const parsed = parseYaml(yamlText) as SdcYaml | null;
  if (!parsed || typeof parsed !== "object") return null;

  const irBlockType = parsed["x-migrator"]?.irBlockType ?? inferIrBlockType(machineName);
  if (!irBlockType || !KNOWN_IR_TYPES.has(irBlockType)) return null;

  const requiredProps = Array.isArray(parsed.props?.required)
    ? parsed.props.required.map(String)
    : [];
  const allPropNames = Object.keys(parsed.props?.properties ?? {});
  const requiredSet = new Set(requiredProps);
  const optionalProps = allPropNames.filter((k) => !requiredSet.has(k));

  return {
    irBlockType,
    componentId: `${namespace}:${machineName}`,
    name: parsed.name?.trim() || machineName,
    description: parsed.description?.trim(),
    cmsBundle: parsed["x-migrator"]?.cmsBundle ?? irBlockType,
    requiredProps,
    optionalProps,
    headlessReady: parsed["x-migrator"]?.headlessReady ?? true,
  };
}

async function collectComponentYamlFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await collectComponentYamlFiles(full)));
    } else if (entry.isFile() && entry.name.endsWith(".component.yml")) {
      found.push(full);
    }
  }
  return found;
}

export async function loadDrupalSdcRegistry(
  componentsDir: string,
  designSystemNamespace = "drupal_sdc",
): Promise<ComponentRegistry> {
  const files = await collectComponentYamlFiles(componentsDir);
  const components: ComponentDefinition[] = [];
  for (const file of files.sort()) {
    const text = await readFile(file, "utf8");
    const machineName = basename(file, ".component.yml") || basename(dirname(file));
    const def = parseSdcComponentYaml(text, designSystemNamespace, machineName);
    if (def) components.push(def);
  }
  return {
    version: 1,
    designSystem: designSystemNamespace,
    components,
  };
}

/** Built-in default Drupal Paragraphs + SDC registry when no filesystem dir is mounted. */
export function createDefaultDrupalComponentRegistry(): ComponentRegistry {
  return {
    version: 1,
    designSystem: "drupal_sdc_paragraphs",
    components: [
      {
        irBlockType: "hero",
        componentId: "drupal_sdc:hero",
        name: "Hero Banner",
        cmsBundle: "hero",
        requiredProps: ["heading"],
        optionalProps: ["subheading", "imageAssetId", "imageAlt", "cta"],
        headlessReady: true,
      },
      {
        irBlockType: "rich_text",
        componentId: "drupal_sdc:rich_text",
        name: "Rich Text",
        cmsBundle: "rich_text",
        requiredProps: ["html"],
        optionalProps: ["markdown"],
        headlessReady: true,
      },
      {
        irBlockType: "accordion_group",
        componentId: "drupal_sdc:accordion_group",
        name: "Accordion Group",
        cmsBundle: "accordion_group",
        requiredProps: ["items"],
        optionalProps: ["heading"],
        headlessReady: true,
      },
      {
        irBlockType: "data_table",
        componentId: "drupal_sdc:data_table",
        name: "Data Table",
        cmsBundle: "data_table",
        requiredProps: ["headers", "rows"],
        optionalProps: ["caption"],
        headlessReady: true,
      },
      {
        irBlockType: "callout",
        componentId: "drupal_sdc:callout",
        name: "Callout",
        cmsBundle: "callout",
        requiredProps: ["tone", "bodyHtml"],
        optionalProps: ["title", "action"],
        headlessReady: true,
      },
      {
        irBlockType: "card_grid",
        componentId: "drupal_sdc:card_grid",
        name: "Card Grid",
        cmsBundle: "card_grid",
        requiredProps: ["cards"],
        optionalProps: ["heading", "columns"],
        headlessReady: true,
      },
      {
        irBlockType: "media_embed",
        componentId: "drupal_sdc:media_embed",
        name: "Media Embed",
        cmsBundle: "media_embed",
        requiredProps: ["kind"],
        optionalProps: ["assetId", "externalUrl", "title", "alt", "caption", "viewMode"],
        headlessReady: true,
      },
      {
        irBlockType: "views_embed",
        componentId: "drupal_sdc:views_embed",
        name: "Views Embed",
        cmsBundle: "views_embed",
        requiredProps: ["viewId", "displayId"],
        optionalProps: ["title", "arguments", "fallbackHtml"],
        headlessReady: true,
      },
      {
        irBlockType: "document_list",
        componentId: "drupal_sdc:document_list",
        name: "Document List",
        cmsBundle: "document_list",
        requiredProps: ["items"],
        optionalProps: ["heading"],
        headlessReady: true,
      },
      {
        irBlockType: "cta_banner",
        componentId: "drupal_sdc:cta_banner",
        name: "CTA Banner",
        cmsBundle: "cta_banner",
        requiredProps: ["heading", "primaryAction"],
        optionalProps: ["body", "secondaryAction"],
        headlessReady: true,
      },
    ],
  };
}
