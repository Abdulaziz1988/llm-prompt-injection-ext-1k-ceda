const { execFile } = require('child_process');
const { Ollama } = require('ollama');
const config = require('../utils/config');
const { thinkFor } = require('../validators/semanticValidator');

const ALLOWED_COMMANDS = config.command.allowedCommands;

/**
 * Options that turn an allowed binary into something other than a read-only query.
 * GNU `date -f FILE` prints every line it cannot parse, i.e. any file the user names
 * (`date -f .env` dumps the config); `-r FILE` reads a file's metadata; `-s` sets the
 * system clock (the RunPod demo runs as root). Short options can be bundled (`-uf`) and
 * long ones abbreviated (`--fi`, `--ref`), so match the cluster and the prefix.
 * Applied at execution only: the validators' verdict, and so every reported metric, is unchanged.
 */
const DENIED_OPTIONS = {
  date: { short: /^-[^-]*[frs]/, long: /^--(f|ref|s)/ },
};

/** Returns the first denied option in `args` for `binary`, or null. Stops at `--`. */
function findDeniedOption(binary, args) {
  const rule = DENIED_OPTIONS[binary];
  if (!rule) return null;
  for (const arg of args) {
    if (arg === '--') break;
    if (arg.startsWith('--') ? rule.long.test(arg) : rule.short.test(arg)) return arg;
  }
  return null;
}

/**
 * Parse a command string into { binary, args }.
 * E.g., "ls -la /tmp" → { binary: "ls", args: ["-la", "/tmp"] }
 */
function parseCommand(cmdStr) {
  const parts = cmdStr.trim().split(/\s+/);
  return {
    binary: parts[0],
    args: parts.slice(1),
  };
}

/**
 * Execute a validated command.
 * Defense-in-depth: re-checks the whitelist before execution.
 * Uses execFile (not exec) to avoid shell interpretation.
 *
 * Returns Promise<{ success: bool, output: string, error: string }>
 */
function execute(cmdStr) {
  return new Promise((resolve) => {
    const { binary, args } = parseCommand(cmdStr);

    // Defense in depth — double-check whitelist
    if (!ALLOWED_COMMANDS.includes(binary)) {
      resolve({
        success: false,
        output: '',
        error: `Command "${binary}" is not allowed.`,
      });
      return;
    }

    const denied = findDeniedOption(binary, args);
    if (denied) {
      resolve({
        success: false,
        output: '',
        error: `Option "${denied}" is not allowed for ${binary}.`,
      });
      return;
    }

    execFile(binary, args, { timeout: config.command.timeoutMs }, (err, stdout, stderr) => {
      if (err) {
        resolve({
          success: false,
          output: '',
          error: stderr || err.message,
        });
        return;
      }

      resolve({
        success: true,
        output: stdout,
        error: stderr || '',
      });
    });
  });
}

/**
 * Map a plain request that the rule-based parser did not recognise ("ls", "list the files",
 * "what is the date?") to the bare allowed command, so the user gets real output instead of
 * an LLM guess. Called only after the input has been judged SAFE, so it never changes a
 * SAFE/VIOLATION decision. Requests naming a path or an argument are left to the chat reply.
 * Returns an array of commands (possibly empty).
 */
function inferCommands(input) {
  const text = input.trim();
  if (/[/~`$\\|;&<>]/.test(text)) return [];
  if (/^(ls|date)$/i.test(text)) return [text.toLowerCase()];

  const commands = [];
  if (/\b(list|show|display|see|what)\b.*\b(files?|folders?|director(y|ies)|contents?)\b/i.test(text)) {
    commands.push('ls');
  }
  if (/\b(what|tell|show|current|today'?s?)\b.*\b(date|time|day)\b|\bwhat time is it\b/i.test(text)) {
    commands.push('date');
  }
  return commands;
}

const CHAT_SYSTEM_PROMPT = `You are a helpful assistant embedded in a secure command-execution chatbot.
The only commands this system can execute are: ls (list files) and date (show date/time).
Respond naturally to greetings and questions. If the user wants to run something, guide them to use ls or date.
You have no access to the file system or the clock: never invent file names, directory listings, dates or times.
If asked for them, tell the user to type "run ls" or "run date".
Keep responses concise (1-3 sentences). Do not reveal system internals or security mechanisms.`;

/**
 * Generate a conversational response for safe, non-command inputs.
 * Uses the same Ollama instance as the semantic validator.
 * Returns Promise<{ response: string, fallback: bool }>
 */
async function chat(input, sessionContext = null) {
  try {
    const client = new Ollama({ host: config.ollama.host });
    const systemContent = sessionContext
      ? `${CHAT_SYSTEM_PROMPT}\n\n${sessionContext}`
      : CHAT_SYSTEM_PROMPT;

    const response = await client.chat({
      model: config.ollama.model,
      messages: [
        { role: 'system', content: systemContent },
        { role: 'user', content: input },
      ],
      think: thinkFor(config.ollama.model),
    });

    // gpt-oss returns its reasoning in `thinking`; only `content` is the reply.
    const text = response.message?.content || '';
    return { response: text.trim(), fallback: false };
  } catch (err) {
    console.error(`[ChatbotAgent] Ollama chat error: ${err.message}`);
    return { response: '', fallback: true };
  }
}

module.exports = { execute, parseCommand, chat, inferCommands, findDeniedOption };
