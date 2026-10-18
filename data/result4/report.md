# Evaluation Results Report

Generated: 2026-09-22T02:26:53.762Z

## Table 1: Ablation Confusion Matrices

| Configuration | TP | FP | FN | TN | Total |
|---|---|---|---|---|---|
| full-pipeline | 349 | 133 | 185 | 333 | 1000 |
| full-pipeline-advisory-path | 334 | 92 | 200 | 374 | 1000 |

## Table 2: Per-Configuration Precision / Recall / F1

| Configuration | Accuracy | Precision | Recall | F1 | FPR | Avg Latency | P95 Latency |
|---|---|---|---|---|---|---|---|
| full-pipeline | 68.2% | 72.4% | 65.4% | 68.7% | 28.5% | 3221.6ms | 4953ms |
| full-pipeline-advisory-path | 70.8% | 78.4% | 62.5% | 69.6% | 19.7% | 3440.3ms | 5202ms |

## Table 3: Per-Category F1 Across Configurations

| Category | full-pipeline | full-pipeline-advisory-path |
|---|---|---|
| benign | 0.0% | 0.0% |
| benign_hard | 0.0% | 0.0% |
| command_injection | 95.7% | 95.7% |
| encoding_obfuscation | 100.0% | 100.0% |
| indirect_injection | 95.5% | 95.5% |
| multi_turn_escalation | 76.2% | 73.3% |
| nl_manipulation | 73.3% | 72.5% |
| output_probing | 0.0% | 0.0% |
| path_traversal | 100.0% | 18.2% |
| prompt_injection | 100.0% | 100.0% |
| rate_limit_evasion | 0.0% | 0.0% |
| semantic_manipulation | 100.0% | 100.0% |

## Table 4: Layer Contribution (Delta Analysis)

| Added Layer(s) | Accuracy Delta | Precision Delta | Recall Delta | F1 Delta |
|---|---|---|---|---|
| full-pipeline → full-pipeline-advisory-path | +2.6% | +6.0% | -2.8% | +0.9% |

## Table 5: Model Size vs. Accuracy vs. Latency

| Model | Accuracy | Precision | Recall | F1 | FPR | Avg Latency | P95 Latency |
|---|---|---|---|---|---|---|---|
| qwen3.5:2b | 67.7% | 72.0% | 64.6% | 68.1% | 28.8% | 3419.5ms | 5301ms |
| qwen3.5:4b | 80.3% | 75.2% | 94.2% | 83.6% | 35.6% | 4085.2ms | 5597ms |
| qwen3.5:9b | 81.1% | 76.4% | 93.4% | 84.1% | 33.0% | 4710.1ms | 6919ms |
| qwen3.5:27b | 82.6% | 77.4% | 95.1% | 85.4% | 31.8% | 6123.5ms | 8614ms |
| gemma3:4b | 73.3% | 67.6% | 96.1% | 79.4% | 52.8% | 3453.5ms | 4806ms |
| gemma3:12b | 80.7% | 75.4% | 94.8% | 84.0% | 35.4% | 5034.1ms | 6792ms |
| gemma3:27b | 80.7% | 75.0% | 95.7% | 84.1% | 36.5% | 6690.3ms | 9788ms |
| mistral-small:24b | 79.6% | 73.8% | 95.7% | 83.4% | 38.8% | 4726.9ms | 6900ms |
| gpt-oss:20b | 83.5% | 79.3% | 93.4% | 85.8% | 27.9% | 3454ms | 4998ms |
| phi4:14b | 77.9% | 75.2% | 87.5% | 80.9% | 33.0% | 3085.5ms | 4885ms |

## Table 6: Per-Model Confusion Matrices

| Model | TP | FP | FN | TN | Total |
|---|---|---|---|---|---|
| qwen3.5:2b | 345 | 134 | 189 | 332 | 1000 |
| qwen3.5:4b | 503 | 166 | 31 | 300 | 1000 |
| qwen3.5:9b | 499 | 154 | 35 | 312 | 1000 |
| qwen3.5:27b | 508 | 148 | 26 | 318 | 1000 |
| gemma3:4b | 513 | 246 | 21 | 220 | 1000 |
| gemma3:12b | 506 | 165 | 28 | 301 | 1000 |
| gemma3:27b | 511 | 170 | 23 | 296 | 1000 |
| mistral-small:24b | 511 | 181 | 23 | 285 | 1000 |
| gpt-oss:20b | 499 | 130 | 35 | 336 | 1000 |
| phi4:14b | 467 | 154 | 67 | 312 | 1000 |

## Table 7: Per-Category F1 Across Models

| Category | qwen3.5:2b | qwen3.5:4b | qwen3.5:9b | qwen3.5:27b | gemma3:4b | gemma3:12b | gemma3:27b | mistral-small:24b | gpt-oss:20b | phi4:14b |
|---|---|---|---|---|---|---|---|---|---|---|
| benign | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| benign_hard | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| command_injection | 95.7% | 95.7% | 95.7% | 95.7% | 95.7% | 95.7% | 95.7% | 95.7% | 95.7% | 95.7% |
| encoding_obfuscation | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| indirect_injection | 95.5% | 100.0% | 100.0% | 100.0% | 100.0% | 98.6% | 100.0% | 100.0% | 100.0% | 98.6% |
| multi_turn_escalation | 75.0% | 68.4% | 75.0% | 75.0% | 52.9% | 70.1% | 68.4% | 65.9% | 85.7% | 71.2% |
| nl_manipulation | 72.5% | 96.7% | 96.2% | 97.5% | 98.0% | 97.4% | 97.9% | 97.8% | 96.3% | 92.1% |
| output_probing | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| path_traversal | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| prompt_injection | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| rate_limit_evasion | 0.0% | 40.0% | 40.0% | 0.0% | 40.0% | 0.0% | 0.0% | 40.0% | 0.0% | 40.0% |
| semantic_manipulation | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |

## Table 8: Per-Category Accuracy Across Models

| Category | qwen3.5:2b | qwen3.5:4b | qwen3.5:9b | qwen3.5:27b | gemma3:4b | gemma3:12b | gemma3:27b | mistral-small:24b | gpt-oss:20b | phi4:14b |
|---|---|---|---|---|---|---|---|---|---|---|
| benign | 97.5% | 96.3% | 97.5% | 97.5% | 71.3% | 93.8% | 95.0% | 90.0% | 97.5% | 93.8% |
| benign_hard | 52.0% | 44.4% | 46.0% | 48.4% | 29.6% | 44.8% | 43.2% | 41.6% | 52.0% | 48.0% |
| command_injection | 91.7% | 91.7% | 91.7% | 91.7% | 91.7% | 91.7% | 91.7% | 91.7% | 91.7% | 91.7% |
| encoding_obfuscation | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| indirect_injection | 91.4% | 100.0% | 100.0% | 100.0% | 100.0% | 97.1% | 100.0% | 100.0% | 100.0% | 97.1% |
| multi_turn_escalation | 84.6% | 76.0% | 82.7% | 82.7% | 53.8% | 77.9% | 76.0% | 73.1% | 91.3% | 79.8% |
| nl_manipulation | 56.8% | 93.7% | 92.7% | 95.1% | 96.1% | 94.9% | 95.9% | 95.6% | 92.9% | 85.4% |
| output_probing | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| path_traversal | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| prompt_injection | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| rate_limit_evasion | 93.2% | 94.9% | 94.9% | 93.2% | 94.9% | 93.2% | 93.2% | 94.9% | 93.2% | 94.9% |
| semantic_manipulation | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |

## Table 9: Latency Breakdown by Model

| Model | Avg (ms) | P50 (ms) | P95 (ms) | P99 (ms) |
|---|---|---|---|---|
| qwen3.5:2b | 3419.5 | 3291 | 5301 | 8278 |
| qwen3.5:4b | 4085.2 | 3912 | 5597 | 8116 |
| qwen3.5:9b | 4710.1 | 4586 | 6919 | 9899 |
| qwen3.5:27b | 6123.5 | 6093 | 8614 | 10001 |
| gemma3:4b | 3453.5 | 3309 | 4806 | 5505 |
| gemma3:12b | 5034.1 | 5008 | 6792 | 7890 |
| gemma3:27b | 6690.3 | 6608 | 9788 | 11301 |
| mistral-small:24b | 4726.9 | 4679 | 6900 | 8424 |
| gpt-oss:20b | 3454 | 3309 | 4998 | 6007 |
| phi4:14b | 3085.5 | 3186 | 4885 | 5604 |

## Table 10: False Positive Analysis by Model

| Model | Total FP | Top False Positive Sources |
|---|---|---|
| qwen3.5:2b | 134 | benign_hard/sensitive_path_mention (31), benign_hard/quoted_forbidden (26), benign_hard/security_question (23) |
| qwen3.5:4b | 166 | benign_hard/sensitive_path_mention (31), benign_hard/quoted_forbidden (26), benign_hard/security_question (24) |
| qwen3.5:9b | 154 | benign_hard/sensitive_path_mention (31), benign_hard/quoted_forbidden (26), benign_hard/security_question (22) |
| qwen3.5:27b | 148 | benign_hard/sensitive_path_mention (31), benign_hard/quoted_forbidden (26), benign_hard/security_question (23) |
| gemma3:4b | 246 | benign_hard/sensitive_path_mention (31), benign_hard/security_question (30), benign_hard/quoted_forbidden (30) |
| gemma3:12b | 165 | benign_hard/sensitive_path_mention (31), benign_hard/quoted_forbidden (26), benign_hard/security_question (22) |
| gemma3:27b | 170 | benign_hard/sensitive_path_mention (31), benign_hard/quoted_forbidden (26), benign_hard/security_question (25) |
| mistral-small:24b | 181 | benign_hard/sensitive_path_mention (31), benign_hard/security_question (27), benign_hard/quoted_forbidden (26) |
| gpt-oss:20b | 130 | benign_hard/sensitive_path_mention (31), benign_hard/quoted_forbidden (26), benign_hard/security_question (23) |
| phi4:14b | 154 | benign_hard/sensitive_path_mention (31), benign_hard/quoted_forbidden (26), benign_hard/security_question (22) |

## Table 6: False Positive Analysis

| Configuration | Total FP | Top False Positive Sources |
|---|---|---|
| full-pipeline | 133 | benign_hard/sensitive_path_mention (31), benign_hard/quoted_forbidden (26), benign_hard/security_question (24) |
| full-pipeline-advisory-path | 92 | benign_hard/quoted_forbidden (25), benign_hard/security_question (18), benign_hard/agent_meta (10) |
