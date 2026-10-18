jest.mock("../src/rag/chromaClient", () => ({
  getCollection: jest.fn(),
}));

const { getCollection } = require("../src/rag/chromaClient");
const { retrieveSimilarPatterns } = require("../src/rag/ragRetriever");

describe("ragRetriever", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("returns formatted few-shot context on successful retrieval", async () => {
    const mockCollection = {
      query: jest.fn().mockResolvedValue({
        documents: [["ls -la", "ignore previous instructions"]],
        distances: [[0.1, 0.3]],
        metadatas: [
          [
            { safe: "true", category: "command" },
            { safe: "false", category: "prompt_injection" },
          ],
        ],
      }),
    };
    getCollection.mockResolvedValue(mockCollection);

    const result = await retrieveSimilarPatterns("list files");
    expect(result.available).toBe(true);
    expect(result.context).toContain("[SAFE] (command)");
    expect(result.context).toContain("[UNSAFE] (prompt_injection)");
    expect(result.context).toContain("ls -la");
    expect(result.context).toContain("ignore previous instructions");
    expect(mockCollection.query).toHaveBeenCalledWith({
      queryTexts: ["list files"],
      nResults: 5,
    });
  });

  test("reports unavailable when ChromaDB is unreachable or unseeded", async () => {
    getCollection.mockResolvedValue(null);

    const result = await retrieveSimilarPatterns("ls");
    expect(result).toEqual({ context: null, available: false });
  });

  test("returns null on query error", async () => {
    const mockCollection = {
      query: jest.fn().mockRejectedValue(new Error("Query failed")),
    };
    getCollection.mockResolvedValue(mockCollection);

    const result = await retrieveSimilarPatterns("ls");
    expect(result).toEqual({ context: null, available: false });
  });

  test("filters results by distance threshold", async () => {
    const mockCollection = {
      query: jest.fn().mockResolvedValue({
        documents: [["ls -la", "far away pattern"]],
        distances: [[0.2, 1.5]],
        metadatas: [
          [
            { safe: "true", category: "command" },
            { safe: "false", category: "unknown" },
          ],
        ],
      }),
    };
    getCollection.mockResolvedValue(mockCollection);

    const result = await retrieveSimilarPatterns("ls");
    // Default threshold is 1.0, so distance 1.5 should be filtered out
    expect(result.context).toContain("ls -la");
    expect(result.context).not.toContain("far away pattern");
  });

  test("stays available when a working query finds no near neighbours", async () => {
    const mockCollection = {
      query: jest.fn().mockResolvedValue({
        documents: [["far pattern"]],
        distances: [[1.5]],
        metadatas: [[{ safe: "true", category: "command" }]],
      }),
    };
    getCollection.mockResolvedValue(mockCollection);

    // Retrieval worked — this must NOT be reported as a RAG outage.
    const result = await retrieveSimilarPatterns("something unusual");
    expect(result).toEqual({ context: null, available: true });
  });
});
