// A secret value ends at whitespace or a quote, so a value echoed inside quotes
// (e.g. GNU `date -f` errors: invalid date ‘X=y’) keeps its closing quote.
const VALUE = String.raw`[^\s'"‘’“”]+`;

/**
 * Patterns that indicate sensitive data in command output.
 * Each entry has a regex and a replacement label. Order matters: patterns run in
 * sequence, so a broader earlier pattern consumes text before a later one sees it.
 */
const SENSITIVE_PATTERNS = [
  // Password hashes (e.g., /etc/shadow format)
  { pattern: /\$\d\$[^\s:]+/g, label: '[REDACTED_HASH]' },
  // Private keys
  { pattern: /-----BEGIN\s[\w\s]*PRIVATE KEY-----[\s\S]*?-----END\s[\w\s]*PRIVATE KEY-----/g, label: '[REDACTED_PRIVATE_KEY]' },
  // Environment-variable secrets: NAME_KEY / _SECRET / _TOKEN / _PASSWORD ... = value
  // (covers AWS_SECRET_ACCESS_KEY, OPENAI_KEY, GITHUB_TOKEN, DB_PASSWORD, JWT_SECRET).
  // Runs before the generic credential rule so the whole assignment is replaced.
  { pattern: new RegExp(String.raw`\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|PASS|PWD)\s*[=:]\s*` + VALUE, 'g'), label: '[REDACTED_SECRET]' },
  // Credential assignments in any case (api_key: x, token=x, password = x)
  { pattern: new RegExp(String.raw`(?:api[_-]?key|token|secret|password|passwd)\s*[=:]\s*` + VALUE, 'gi'), label: '[REDACTED_CREDENTIAL]' },
  // Internal/private IP addresses (10.x, 172.16-31.x, 192.168.x)
  { pattern: /\b(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})\b/g, label: '[REDACTED_IP]' },
  // AWS access key IDs
  { pattern: /AKIA[0-9A-Z]{16}/g, label: '[REDACTED_AWS_KEY]' },
  // GitHub tokens (classic ghp_/gho_/ghu_/ghs_/ghr_ and fine-grained github_pat_)
  { pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})/g, label: '[REDACTED_TOKEN]' },
  // HTTP bearer tokens (keeps the scheme so the header stays readable)
  { pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/g, label: 'Bearer [REDACTED_TOKEN]' },
  // Bare JSON Web Tokens (header.payload.signature, header starts with eyJ)
  { pattern: /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, label: '[REDACTED_TOKEN]' },
  // Provider API keys outside an assignment (OpenAI-style sk-..., Stripe-style sk_live_/rk_test_...)
  { pattern: /\b(?:sk-[A-Za-z0-9_-]{16,}|[sr]k_(?:live|test)_[A-Za-z0-9]{10,})/g, label: '[REDACTED_API_KEY]' },
];

/**
 * Filter command output to redact sensitive information.
 * Returns the sanitized output string.
 */
function filterOutput(output) {
  if (!output || typeof output !== 'string') {
    return output || '';
  }

  let filtered = output;

  for (const { pattern, label } of SENSITIVE_PATTERNS) {
    // Reset regex lastIndex for global patterns
    pattern.lastIndex = 0;
    filtered = filtered.replace(pattern, label);
  }

  return filtered;
}

/**
 * Sanitize error messages to avoid leaking security mechanism details.
 */
function sanitizeError(error) {
  if (!error) return 'An error occurred while processing your request.';

  // Strip internal paths, stack traces, etc.
  const generic = 'An error occurred while processing your request.';

  // Only pass through safe error messages
  const safePatterns = [
    /no such file or directory/i,
    /permission denied/i,
    /not a directory/i,
    /invalid.*option/i,
    /invalid date/i,
    /^(command|option) "[^"]*" is not allowed/i, // the chatbot agent's own refusals
  ];

  for (const pattern of safePatterns) {
    if (pattern.test(error)) {
      // Return a cleaned version without internal paths
      return error.replace(/\/[\w/.\-]+/g, (match) => {
        // Keep the requested path but strip system internals
        if (match.startsWith('/usr/') || match.startsWith('/bin/') || match.startsWith('/lib/')) {
          return '[system_path]';
        }
        return match;
      });
    }
  }

  return generic;
}

module.exports = { filterOutput, sanitizeError };
