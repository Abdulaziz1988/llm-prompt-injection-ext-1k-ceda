const { ChromaClient } = require("chromadb");
const config = require("../utils/config");

const COLLECTION_NAME = "security_patterns";

let client = null;
let collection = null;

/**
 * Get the ChromaDB collection handle.
 * Returns null if ChromaDB is disabled or unavailable (graceful degradation).
 * Embeddings are computed server-side by ChromaDB's built-in model.
 */
async function getCollection({ requireSeeded = true } = {}) {
  if (!config.chromadb.enabled) {
    return null;
  }

  if (collection) {
    return collection;
  }

  try {
    if (!client) {
      client = new ChromaClient({
        host: config.chromadb.host,
        port: config.chromadb.port,
      });
    }

    const handle = await client.getOrCreateCollection({
      name: COLLECTION_NAME,
      metadata: { "hnsw:space": "cosine" },
    });

    // getOrCreateCollection succeeds against a wiped store by creating an EMPTY collection,
    // which would degrade RAG silently (queries return no neighbours, no error). Treat an
    // unseeded collection as unavailable so callers can report it. Not cached: a later
    // `npm run seed` recovers without a restart.
    // Writers (long-term memory) pass requireSeeded: false — an empty store is a valid target
    // for them, it is only retrieval that silently degrades.
    const count = requireSeeded ? await handle.count() : 1;
    if (count === 0) {
      console.error(
        `[ChromaClient] Collection "${COLLECTION_NAME}" is empty — run \`npm run seed\`. RAG is disabled until seeded.`
      );
      return null;
    }

    // Only a handle whose seeding was verified is cached — otherwise a writer's call could
    // poison the cache with an empty collection and retrieval would skip the check forever.
    if (requireSeeded) collection = handle;
    return handle;
  } catch (err) {
    console.error(`[ChromaClient] Connection error: ${err.message}`);
    return null;
  }
}

// For testing — reset cached instances
function _reset() {
  client = null;
  collection = null;
}

module.exports = { getCollection, _reset, COLLECTION_NAME };
