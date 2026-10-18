// Disable ChromaDB-backed features for the test environment.
// Set BEFORE any module under test reads src/utils/config.js, so the
// long-term memory + RAG paths short-circuit instead of trying to load
// the ESM @chroma-core/default-embed package or hit a real server.
process.env.CHROMADB_ENABLED = "false";
process.env.LONG_TERM_MEMORY_ENABLED = "false";
