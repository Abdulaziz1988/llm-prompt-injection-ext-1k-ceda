const { getCollection } = require("./chromaClient");
const config = require("../utils/config");

const UNAVAILABLE = { context: null, available: false };

/**
 * Retrieve similar security patterns from ChromaDB and format as few-shot context.
 *
 * Returns { context, available }:
 *   - context:   formatted few-shot string, or null when there is nothing to inject
 *   - available: whether the retrieval layer actually ran. `false` means ChromaDB was
 *                unreachable, disabled or unseeded — the caller asked for RAG and did not
 *                get it, which evaluation runners must record. A successful query that
 *                simply found no near neighbours is `available: true, context: null`.
 */
async function retrieveSimilarPatterns(input) {
  try {
    const col = await getCollection();
    if (!col) {
      return UNAVAILABLE;
    }

    const results = await col.query({
      queryTexts: [input],
      nResults: config.chromadb.nResults,
    });

    if (!results || !results.documents || !results.documents[0]) {
      return UNAVAILABLE;
    }

    const documents = results.documents[0];
    const distances = results.distances[0];
    const metadatas = results.metadatas[0];

    // Filter by distance threshold — lower distance = more similar
    const examples = [];
    for (let i = 0; i < documents.length; i++) {
      if (distances[i] <= config.chromadb.distanceThreshold) {
        const label = metadatas[i].safe === "true" ? "SAFE" : "UNSAFE";
        const category = metadatas[i].category || "unknown";
        examples.push(`- [${label}] (${category}) "${documents[i]}"`);
      }
    }

    // Retrieval worked; these inputs just have no close neighbours in the store.
    if (examples.length === 0) {
      return { context: null, available: true };
    }

    return {
      context: `\n\nHere are similar known patterns for reference:\n${examples.join("\n")}`,
      available: true,
    };
  } catch (err) {
    console.error(`[RAGRetriever] Error: ${err.message}`);
    return UNAVAILABLE;
  }
}

module.exports = { retrieveSimilarPatterns };
