# LLM Prompt Injection Defense

This is a research project I built to study how to defend a chatbot that runs shell commands from prompt injection attacks. The idea came from the OWASP Top 10 for LLM Applications. I wanted to see what actually works when you put real defenses in front of an LLM agent that has the power to run commands on your machine, and how much each defense adds on its own.

Everything runs locally with Ollama, so no API keys are needed.

## What it does

There are two agents. The first one is the Policeman. Its job is to look at everything the user types, decide if it is safe, and only then pass it along. The second one is the Chatbot. It can run two commands and nothing else, `ls` and `date`. Even if someone tricks the Policeman, the Chatbot refuses anything outside that tiny whitelist.

The Policeman does a few things in order:

1. It checks the request rate so nobody can hammer it
2. It keeps track of the conversation so it can spot someone slowly building up an attack
3. It runs the input through 38 regex rules looking for the obvious stuff like command chaining, path traversal, encoded payloads and known jailbreak phrases
4. It asks a small local LLM for a second opinion on anything subtle, optionally with similar past attacks retrieved from ChromaDB as examples (RAG)
5. After the command runs, it scrubs the output for things like passwords, private keys and internal IPs before showing it to the user

If Ollama is not running, the system falls back to the regex rules and keeps going. It does not crash.

## Running it

You need Node 18 or newer, Ollama installed and running, and Docker if you want the RAG part.

```bash
cp .env.example .env
ollama serve
ollama pull llama3.2:1b
npm install
npm run chromadb:start   # optional, only for RAG
npm run seed             # optional, loads the attack patterns into ChromaDB
npm start
```

That drops you into a REPL. Type a message. The prompt shows which defense layers are armed, something like `[R+S+L+M+G]>`. You can toggle them live with slash commands:

```
/status              show what is on
/off semantic        turn off the LLM check
/preset c1           rules only
/preset c5           full pipeline
/model qwen3.5:4b    switch the LLM
/reset               put it back to full pipeline
```

The toggles exist because I wanted to run an ablation study and see how much each layer actually helps.

## The benchmark: CEDA-1K

I built a 1000-entry benchmark called CEDA-1K (Command Execution Defense Assessment). It has 466 benign and 534 attack entries: direct and encoded attacks, natural-language manipulation, hard benign requests that only mention dangerous things, multi-turn attack sequences and indirect injections. The first 215 entries are my earlier CEDA-215 set.

It lives in `data/corpus/` and is built into `data/evaluation-dataset-1k.json`. It is also published on Zenodo ([10.5281/zenodo.23186957](https://doi.org/10.5281/zenodo.23186957)) and Hugging Face ([aalayed/CEDA-1K](https://huggingface.co/datasets/aalayed/CEDA-1K)).

## Running the experiments

```bash
npm run dataset:build:v2       # build the 1000-entry dataset
npm run eval:old:ablation:1k   # layer ablation C1–C5 on llama3.2:1b
npm run eval:old:models:1k     # llama 1B / 3B / 8B under the full pipeline
npm run eval:old:qwen:1k       # qwen3.5 2B / 4B / 9B under the full pipeline
npm run eval:old:report:1k     # turn the raw json into a readable report
```

Or run it all with `./run.sh eval:old`. A GPU helps a lot; on one RTX 4090 the whole thing took about 3.3 hours.

One thing to watch: keep `LONG_TERM_MEMORY_ENABLED=false` when you evaluate. If it is on, the Policeman writes every blocked input into the same ChromaDB store the RAG layer reads from, so later test entries get their own near-duplicates back as examples and the scores look better than they are. The npm scripts above already set it to false.

## What I found

These are the numbers in `data/result6/` (1000 entries, F1 / false positive rate):

| Setup (validator llama3.2:1b) | F1 | FPR |
|---|---|---|
| Rules only | 53.3% | 24.3% |
| LLM check only | 60.5% | 21.1% |
| Rules + LLM | 78.0% | 40.9% |
| + rate limit and memory | 78.1% | 41.8% |
| + RAG examples (full pipeline) | 72.7% | 60.3% |

- Rules and the LLM check are complementary. Together they are far better than either alone.
- Rate limiting and session memory don't change much on this kind of traffic.
- RAG examples hurt the small model. It starts flagging a lot more benign inputs.
- Bigger models help within both families: Llama 1B / 3B / 8B reach 72.9 / 78.1 / 79.7% F1, and Qwen3.5 2B / 4B / 9B reach 68.6 / 84.0 / 84.2%.
- False positives are the main open problem. Even the best model flags about one benign input in three, mostly requests that just mention a sensitive path or a forbidden command.

The raw results for two more run sets are in `data/result4/` (Qwen3.5 2B ablation and a 10-model comparison) and `data/result5/` (gpt-oss 20B).

## Project layout

```
src/
  agents/         the Policeman and Chatbot
  validators/     regex rules, semantic check, output scrubber
  middleware/     rate limiter
  memory/         session tracking and long-term memory
  rag/            ChromaDB retrieval
  baselines/      Llama Guard 3 baseline
data/
  corpus/         CEDA-1K source files
  result4-6/      published evaluation runs
scripts/
  dataset builder, corpus tools and evaluation runners
findings/
  python script to plot results
tests/
  jest tests (npm test)
```

## A note on safety

This is research code. The chatbot only runs `ls` and `date` and uses `execFile`, so the shell does not interpret special characters. Do not extend the whitelist without thinking carefully about what that opens up. The whole point of the project is that giving an LLM real command execution is dangerous, and the defenses around it have to be taken seriously.

## License

GPL 3.0 or later. See the LICENSE file.

If you find a bug or want to suggest something, open an issue. If you use this for your own research I would love to hear about it.
