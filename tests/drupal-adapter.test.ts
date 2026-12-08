import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { CanonicalDocument } from "@cms-migrator/core-ir";
import {
  DrupalTargetAdapter,
  loadDrupalSdcRegistry,
} from "@cms-migrator/target-drupal";

describe("Drupal 10/11 Target Adapter (SDC + Paragraphs + Taxonomy + OAuth2 + Draft-only)", () => {
  let server: Server;
  let baseUrl = "";
  const createdParagraphs: Array<Record<string, unknown>> = [];
  const createdNodes: Array<Record<string, unknown>> = [];
  const createdRedirects: Array<Record<string, unknown>> = [];
  let mediaUploadCount = 0;

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      const rawBody = Buffer.concat(chunks).toString("utf8");

      if (url.pathname === "/oauth/token" && req.method === "POST") {
        expect(rawBody).toContain("grant_type=client_credentials");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ access_token: "drupal-tok-123456", expires_in: 3600 }));
        return;
      }

      if (req.headers.authorization !== "Bearer drupal-tok-123456") {
        res.writeHead(401);
        res.end("unauthorized");
        return;
      }

      if (url.pathname === "/jsonapi/taxonomy_term/topic" && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/vnd.api+json" });
        res.end(
          JSON.stringify({
            data: [{ id: "uuid-term-parks", type: "taxonomy_term--topic", attributes: { name: "Parks & Recreation" } }],
          }),
        );
        return;
      }

      if (url.pathname === "/jsonapi/media/image/field_media_image" && req.method === "POST") {
        mediaUploadCount += 1;
        res.writeHead(201, { "content-type": "application/vnd.api+json" });
        res.end(
          JSON.stringify({
            data: { id: "uuid-file-1", type: "file--file", attributes: { uri: { url: "/sites/default/files/park.png" } } },
          }),
        );
        return;
      }

      if (url.pathname === "/jsonapi/media/image" && req.method === "POST") {
        res.writeHead(201, { "content-type": "application/vnd.api+json" });
        res.end(JSON.stringify({ data: { id: "uuid-media-1", type: "media--image" } }));
        return;
      }

      if (url.pathname.startsWith("/jsonapi/paragraph/") && req.method === "POST") {
        const body = JSON.parse(rawBody) as { data: { type: string; attributes: Record<string, unknown> } };
        const id = `uuid-para-${createdParagraphs.length + 1}`;
        createdParagraphs.push({ id, ...body.data });
        res.writeHead(201, { "content-type": "application/vnd.api+json" });
        res.end(
          JSON.stringify({
            data: { id, type: body.data.type, attributes: { drupal_internal__revision_id: createdParagraphs.length } },
          }),
        );
        return;
      }

      if (url.pathname === "/jsonapi/node/page" && req.method === "POST") {
        const body = JSON.parse(rawBody) as { data: Record<string, unknown> };
        createdNodes.push(body.data);
        res.writeHead(201, { "content-type": "application/vnd.api+json" });
        res.end(JSON.stringify({ data: { id: "uuid-node-99", type: "node--page" } }));
        return;
      }

      if (url.pathname === "/jsonapi/redirect/redirect" && req.method === "POST") {
        const body = JSON.parse(rawBody) as { data: Record<string, unknown> };
        createdRedirects.push(body.data);
        res.writeHead(201, { "content-type": "application/vnd.api+json" });
        res.end(JSON.stringify({ data: { id: "uuid-redir-1", type: "redirect--redirect" } }));
        return;
      }

      res.writeHead(404);
      res.end("not found");
    });

    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("loads reusable Drupal SDC *.component.yml files, syncs taxonomy, deduplicates media, and writes draft-only Paragraphs + Node", async () => {
    const sdcRegistry = await loadDrupalSdcRegistry(
      resolve(process.cwd(), "examples/drupal-sdc/components"),
      "drupal_sdc",
    );
    expect(sdcRegistry.components.map((c) => c.irBlockType).sort()).toEqual([
      "accordion_group",
      "card_grid",
      "hero",
      "rich_text",
    ]);

    const adapter = await new DrupalTargetAdapter({
      client: {
        baseUrl,
        auth: {
          mode: "oauth2_client_credentials",
          clientId: "migrator-client",
          clientSecret: "super-secret-oauth-client-key",
        },
      },
      componentRegistry: sdcRegistry,
      // Optional file is the controlled base; live Drupal sync fills externalId.
      taxonomyFilePath: resolve(process.cwd(), "examples/drupal-sdc/taxonomy.yaml"),
    }).ready();

    const schema = await adapter.discoverSchema();
    const topic = schema.taxonomyRegistry.vocabularies.find((v) => v.id === "topic");
    expect(topic?.terms.find((t) => t.id === "parks-recreation")?.externalId).toBe(
      "uuid-term-parks",
    );

    // SHA-256 media deduplication
    const imgBytes = new Uint8Array([1, 2, 3, 4, 5]);
    const m1 = await adapter.uploadMedia(
      { assetId: "a1", sourceUrl: "https://legacy.example/p.png", filename: "park.png", mimeType: "image/png", alt: "Park" },
      imgBytes,
    );
    const m2 = await adapter.uploadMedia(
      { assetId: "a2", sourceUrl: "https://legacy.example/p-copy.png", filename: "park.png", mimeType: "image/png" },
      imgBytes,
    );
    expect(m1.deduplicated).toBe(false);
    expect(m2.deduplicated).toBe(true);
    expect(mediaUploadCount).toBe(1);

    const doc: CanonicalDocument = {
      schemaVersion: "1.0",
      documentId: "doc-parks",
      meta: {
        title: "City Parks",
        slug: "/parks",
        contentType: "page",
        locale: "en",
        canonicalSourceUrl: "https://legacy.example/parks",
        legacySourceType: "heroku_postgres",
      },
      taxonomy: [
        { vocabularyId: "topic", termIds: ["parks-recreation"], confidence: 0.95 },
        { vocabularyId: "audience", termIds: ["residents"], confidence: 0.95 },
      ],
      blocks: [
        { id: "b1", type: "hero", props: { heading: "City Parks", imageAssetId: "a1" } },
        {
          id: "b2",
          type: "accordion_group",
          props: { heading: "FAQs", items: [{ title: "Hours?", bodyHtml: "<p>6am-10pm</p>" }] },
        },
      ],
      media: [
        {
          assetId: "a1",
          sourceUrl: "https://legacy.example/p.png",
          filename: "park.png",
          mimeType: "image/png",
          targetMediaId: m1.targetMediaId,
          targetUrl: m1.targetUrl,
        },
      ],
      redirects: [{ fromPath: "/legacy/parks", toPath: "/parks", statusCode: 301 }],
    };

    const draft = await adapter.upsertDraft(doc);
    expect(draft.status).toBe("draft");
    expect(draft.targetId).toBe("uuid-node-99");
    expect(draft.createdParagraphIds).toEqual(["uuid-para-1", "uuid-para-2"]);

    // Verify Node is strictly unpublished draft and linked to Taxonomy + Paragraphs.
    const nodeData = createdNodes[0] as {
      attributes: Record<string, unknown>;
      relationships: Record<string, { data: unknown }>;
    };
    expect(nodeData.attributes.status).toBe(false);
    expect(nodeData.attributes.moderation_state).toBe("draft");
    expect(nodeData.relationships.field_topic?.data).toEqual([
      { type: "taxonomy_term--topic", id: "uuid-term-parks" },
    ]);

    const redir = await adapter.createRedirect({ fromPath: "/legacy/parks", toPath: "/parks", statusCode: 301 });
    expect(redir.targetRedirectId).toBe("uuid-redir-1");
    expect(createdRedirects).toHaveLength(1);
  });
});
