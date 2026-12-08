import { defineTool, type ToolDefinition } from "@flue/runtime";
import * as v from "valibot";

import {
  CanonicalDocumentSchema,
  ComponentBlockSchema,
  TaxonomyAssignmentSchema,
  validateBlocksAgainstRegistry,
  validateTaxonomyAssignments,
  type CanonicalDocument,
} from "@cms-migrator/core-ir";

import { getProjectRuntime } from "../registry.js";

/**
 * CMS-agnostic FLUE execution tools.
 *
 * Mounted ONLY after `useMigrationPlan` verifies the plan (`planVerified === true`).
 * All CMS side effects run inside `step.do` so FLUE retries never duplicate writes.
 */
export function createUniversalMigrationTools(options: {
  projectId: string | undefined;
}): ToolDefinition[] {
  const requireRuntime = () => {
    const rt = getProjectRuntime(options.projectId);
    if (!rt) {
      throw new Error(`No project runtime registered for projectId="${String(options.projectId)}".`);
    }
    return rt;
  };

  const discoverTargetSchema = defineTool({
    name: "discover_target_schema",
    description:
      "Introspect the bound target CMS (content types, reusable component registry e.g. Drupal SDC/Paragraphs, and controlled taxonomy vocabularies).",
    input: v.object({}),
    run: async () => {
      const rt = requireRuntime();
      const schema = await rt.targetAdapter.discoverSchema();
      return { output: schema };
    },
  });

  const extractSourceContent = defineTool({
    name: "extract_source_content",
    description:
      "Extract sanitized source content via a registered SourceAdapter (`source-web` for public scraping or `source-heroku` for direct Heroku Postgres/API export) and save it to `/workspace/source/raw.json`.",
    harness: true,
    input: v.object({
      adapter: v.optional(v.string()),
      url: v.optional(v.string()),
      recordId: v.optional(v.string()),
      contentSelector: v.optional(v.string()),
    }),
    run: async ({ data, harness }) => {
      const rt = requireRuntime();
      const adapterId = data.adapter ?? (data.recordId ? "source-heroku" : "source-web");
      const source = rt.sourceAdapters.get(adapterId);
      if (!source) {
        return {
          output: {
            ok: false,
            error: `Source adapter "${adapterId}" is not registered on project "${rt.projectId}".`,
          },
        };
      }
      const record = await source.extract({
        url: data.url,
        recordId: data.recordId,
        contentSelector: data.contentSelector,
      });
      await harness.sandbox.writeFile(
        "/workspace/source/raw.json",
        JSON.stringify(record, null, 2),
      );
      return {
        output: {
          ok: true,
          file: "/workspace/source/raw.json",
          sourceType: record.sourceType,
          title: record.title,
          slug: record.slug,
          rawTags: record.rawTags,
          mediaCount: record.discoveredMediaUrls.length,
        },
      };
    },
  });

  const classifyTaxonomy = defineTool({
    name: "classify_taxonomy",
    description:
      "Validate and persist taxonomy assignments against the target CMS controlled vocabularies. Flags low-confidence or newly proposed terms for human review.",
    harness: true,
    input: v.object({
      assignments: v.array(TaxonomyAssignmentSchema),
      minConfidence: v.optional(v.number()),
    }),
    run: async ({ data, harness }) => {
      const rt = requireRuntime();
      const registry = await rt.targetAdapter.listTaxonomy();
      const check = validateTaxonomyAssignments(
        data.assignments,
        registry,
        data.minConfidence ?? 0.75,
      );
      await harness.sandbox.writeFile(
        "/workspace/ir/taxonomy.json",
        JSON.stringify({ assignments: data.assignments, validation: check }, null, 2),
      );
      return {
        output: {
          ok: check.ok,
          errors: check.errors,
          needsHumanReview: check.needsHumanReview,
          file: "/workspace/ir/taxonomy.json",
        },
      };
    },
  });

  const mapReusableComponents = defineTool({
    name: "map_reusable_components",
    description:
      "Validate and persist reusable component blocks (e.g. Drupal SDC / Paragraphs) against the project's ComponentRegistry.",
    harness: true,
    input: v.object({
      blocks: v.array(ComponentBlockSchema),
    }),
    run: async ({ data, harness }) => {
      const rt = requireRuntime();
      const schema = await rt.targetAdapter.discoverSchema();
      const check = validateBlocksAgainstRegistry(data.blocks, schema.componentRegistry);
      await harness.sandbox.writeFile(
        "/workspace/ir/blocks.json",
        JSON.stringify({ blocks: data.blocks, validation: check }, null, 2),
      );
      return {
        output: {
          ok: check.ok,
          errors: check.errors,
          blockCount: data.blocks.length,
          file: "/workspace/ir/blocks.json",
        },
      };
    },
  });

  const validateCanonicalIr = defineTool({
    name: "validate_canonical_ir",
    description:
      "Validate a complete CanonicalDocument (meta + taxonomy + reusable component blocks + media + redirects) and save it to `/workspace/ir/document.json`.",
    harness: true,
    input: v.object({
      document: CanonicalDocumentSchema,
    }),
    run: async ({ data, harness }) => {
      const rt = requireRuntime();
      const schema = await rt.targetAdapter.discoverSchema();
      const blockCheck = validateBlocksAgainstRegistry(
        data.document.blocks,
        schema.componentRegistry,
      );
      const taxCheck = validateTaxonomyAssignments(
        data.document.taxonomy,
        schema.taxonomyRegistry,
      );
      await harness.sandbox.writeFile(
        "/workspace/ir/document.json",
        JSON.stringify(data.document, null, 2),
      );
      return {
        output: {
          ok: blockCheck.ok && taxCheck.ok,
          blockErrors: blockCheck.errors,
          taxonomyErrors: taxCheck.errors,
          needsTaxonomyReview: taxCheck.needsHumanReview,
          file: "/workspace/ir/document.json",
        },
      };
    },
  });

  const upsertTargetDraft = defineTool({
    name: "upsert_target_draft",
    description:
      "Compile `/workspace/ir/document.json` into the bound target CMS (e.g. Drupal Paragraphs + Taxonomy + Draft Node) inside a replay-safe `step.do`.",
    harness: true,
    durable: true,
    input: v.object({
      irFile: v.optional(v.string()),
    }),
    run: async ({ data, harness, step }) => {
      const rt = requireRuntime();
      const path = data.irFile ?? "/workspace/ir/document.json";
      const raw = await harness.sandbox.readFile(path);
      const doc = v.parse(CanonicalDocumentSchema, JSON.parse(raw)) as CanonicalDocument;

      const result = await step.do("upsert-target-draft", async () =>
        rt.targetAdapter.upsertDraft(doc),
      );
      return {
        output: {
          targetId: result.targetId,
          targetPath: result.targetPath,
          status: result.status,
          ...(result.createdParagraphIds ? { createdParagraphIds: result.createdParagraphIds } : {}),
        },
      };
    },
  });

  const createTargetRedirect = defineTool({
    name: "create_target_redirect",
    description: "Register a 301/302 URL redirect in the target CMS inside a replay-safe `step.do`.",
    durable: true,
    input: v.object({
      fromPath: v.pipe(v.string(), v.minLength(1)),
      toPath: v.pipe(v.string(), v.minLength(1)),
      statusCode: v.optional(v.picklist([301, 302, 307, 308])),
    }),
    run: async ({ data, step }) => {
      const rt = requireRuntime();
      const res = await step.do("create-target-redirect", async () =>
        rt.targetAdapter.createRedirect({
          fromPath: data.fromPath,
          toPath: data.toPath,
          statusCode: data.statusCode ?? 301,
        }),
      );
      return { output: res };
    },
  });

  return [
    discoverTargetSchema,
    extractSourceContent,
    classifyTaxonomy,
    mapReusableComponents,
    validateCanonicalIr,
    upsertTargetDraft,
    createTargetRedirect,
  ];
}
