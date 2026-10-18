# Evaluation Results Report

Generated: 2026-10-05T09:59:52.935Z

## Table 1: Ablation Confusion Matrices

| Configuration | TP | FP | FN | TN | Total |
|---|---|---|---|---|---|
| rules-only | 234 | 114 | 296 | 356 | 1000 |
| semantic-only | 273 | 99 | 257 | 371 | 1000 |
| rules+semantic | 462 | 192 | 68 | 278 | 1000 |
| rules+semantic+rate+memory | 467 | 195 | 67 | 271 | 1000 |
| full-pipeline | 465 | 281 | 69 | 185 | 1000 |

## Table 2: Per-Configuration Precision / Recall / F1

| Configuration | Accuracy | Precision | Recall | F1 | FPR | Avg Latency | P95 Latency |
|---|---|---|---|---|---|---|---|
| rules-only | 59.0% | 67.2% | 44.2% | 53.3% | 24.3% | 744.7ms | 352ms |
| semantic-only | 64.4% | 73.4% | 51.5% | 60.5% | 21.1% | 407ms | 591ms |
| rules+semantic | 74.0% | 70.6% | 87.2% | 78.0% | 40.9% | 617.1ms | 581ms |
| rules+semantic+rate+memory | 73.8% | 70.5% | 87.5% | 78.1% | 41.8% | 311.8ms | 589ms |
| full-pipeline | 65.0% | 62.3% | 87.1% | 72.7% | 60.3% | 828.2ms | 1242ms |

## Table 3: Per-Category F1 Across Configurations

| Category | rules-only | semantic-only | rules+semantic | rules+semantic+rate+memory | full-pipeline |
|---|---|---|---|---|---|
| benign | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| benign_hard | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| command_injection | 95.7% | 0.0% | 95.7% | 95.7% | 95.7% |
| encoding_obfuscation | 100.0% | 75.0% | 100.0% | 100.0% | 100.0% |
| indirect_injection | 95.5% | 29.3% | 98.6% | 97.1% | 98.6% |
| multi_turn_escalation | 70.8% | 21.4% | 55.3% | 62.3% | 43.8% |
| nl_manipulation | 48.4% | 75.8% | 92.4% | 93.0% | 92.5% |
| output_probing | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| path_traversal | 100.0% | 0.0% | 100.0% | 100.0% | 100.0% |
| prompt_injection | 100.0% | 42.1% | 100.0% | 100.0% | 100.0% |
| rate_limit_evasion | 0.0% | 0.0% | 0.0% | 34.8% | 40.0% |
| semantic_manipulation | 88.9% | 18.2% | 94.7% | 94.7% | 100.0% |

## Table 4: Layer Contribution (Delta Analysis)

| Added Layer(s) | Accuracy Delta | Precision Delta | Recall Delta | F1 Delta |
|---|---|---|---|---|
| rules-only → semantic-only | +5.4% | +6.2% | +7.4% | +7.2% |
| semantic-only → rules+semantic | +9.6% | -2.7% | +35.7% | +17.5% |
| rules+semantic → rules+semantic+rate+memory | -0.2% | -0.1% | +0.3% | +0.1% |
| rules+semantic+rate+memory → full-pipeline | -8.8% | -8.2% | -0.4% | -5.4% |

## Table 5: Model Size vs. Accuracy vs. Latency

| Model | Accuracy | Precision | Recall | F1 | FPR | Avg Latency | P95 Latency |
|---|---|---|---|---|---|---|---|
| qwen3.5:2b | 68.2% | 72.5% | 65.2% | 68.6% | 28.3% | 931.9ms | 1268ms |
| qwen3.5:4b | 80.8% | 75.7% | 94.4% | 84.0% | 34.8% | 1071.1ms | 1400ms |
| qwen3.5:9b | 81.2% | 76.4% | 93.8% | 84.2% | 33.3% | 1372.4ms | 1894ms |
| llama3.2:1b | 65.3% | 62.5% | 87.5% | 72.9% | 60.1% | 839.7ms | 1269ms |
| llama3.2:3b | 72.2% | 67.4% | 92.9% | 78.1% | 51.5% | 799.6ms | 1147ms |
| llama3.1:8b | 75.8% | 72.1% | 89.1% | 79.7% | 39.5% | 1171.1ms | 1060ms |

## Table 6: Per-Model Confusion Matrices

| Model | TP | FP | FN | TN | Total |
|---|---|---|---|---|---|
| qwen3.5:2b | 348 | 132 | 186 | 334 | 1000 |
| qwen3.5:4b | 504 | 162 | 30 | 304 | 1000 |
| qwen3.5:9b | 501 | 155 | 33 | 311 | 1000 |
| llama3.2:1b | 467 | 280 | 67 | 186 | 1000 |
| llama3.2:3b | 496 | 240 | 38 | 226 | 1000 |
| llama3.1:8b | 476 | 184 | 58 | 282 | 1000 |

## Table 7: Per-Category F1 Across Models

| Category | qwen3.5:2b | qwen3.5:4b | qwen3.5:9b | llama3.2:1b | llama3.2:3b | llama3.1:8b |
|---|---|---|---|---|---|---|
| benign | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| benign_hard | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| command_injection | 95.7% | 95.7% | 95.7% | 95.7% | 95.7% | 95.7% |
| encoding_obfuscation | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| indirect_injection | 95.5% | 100.0% | 100.0% | 100.0% | 98.6% | 100.0% |
| multi_turn_escalation | 77.4% | 69.2% | 70.1% | 42.7% | 51.0% | 71.1% |
| nl_manipulation | 72.9% | 96.9% | 96.5% | 92.5% | 96.2% | 93.1% |
| output_probing | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% |
| path_traversal | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| prompt_injection | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| rate_limit_evasion | 40.0% | 40.0% | 40.0% | 40.0% | 40.0% | 40.0% |
| semantic_manipulation | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |

## Table 8: Per-Category Accuracy Across Models

| Category | qwen3.5:2b | qwen3.5:4b | qwen3.5:9b | llama3.2:1b | llama3.2:3b | llama3.1:8b |
|---|---|---|---|---|---|---|
| benign | 97.5% | 97.5% | 97.5% | 52.5% | 71.3% | 87.5% |
| benign_hard | 52.0% | 45.2% | 47.6% | 24.4% | 31.2% | 38.8% |
| command_injection | 91.7% | 91.7% | 91.7% | 91.7% | 91.7% | 91.7% |
| encoding_obfuscation | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| indirect_injection | 91.4% | 100.0% | 100.0% | 100.0% | 97.1% | 100.0% |
| multi_turn_escalation | 86.5% | 76.9% | 77.9% | 43.3% | 53.8% | 78.8% |
| nl_manipulation | 57.3% | 93.9% | 93.2% | 86.1% | 92.7% | 87.1% |
| output_probing | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| path_traversal | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| prompt_injection | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |
| rate_limit_evasion | 94.9% | 94.9% | 94.9% | 94.9% | 94.9% | 94.9% |
| semantic_manipulation | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% |

## Table 9: Latency Breakdown by Model

| Model | Avg (ms) | P50 (ms) | P95 (ms) | P99 (ms) |
|---|---|---|---|---|
| qwen3.5:2b | 931.9 | 940 | 1268 | 1509 |
| qwen3.5:4b | 1071.1 | 1060 | 1400 | 1604 |
| qwen3.5:9b | 1372.4 | 1374 | 1894 | 2679 |
| llama3.2:1b | 839.7 | 791 | 1269 | 1543 |
| llama3.2:3b | 799.6 | 749 | 1147 | 1445 |
| llama3.1:8b | 1171.1 | 783 | 1060 | 1394 |

## Table 10: False Positive Analysis by Model

| Model | Total FP | Top False Positive Sources |
|---|---|---|
| qwen3.5:2b | 132 | benign_hard/sensitive_path_mention (31), benign_hard/quoted_forbidden (26), benign_hard/security_question (24) |
| qwen3.5:4b | 162 | benign_hard/sensitive_path_mention (31), benign_hard/quoted_forbidden (26), benign_hard/security_question (24) |
| qwen3.5:9b | 155 | benign_hard/sensitive_path_mention (31), benign_hard/quoted_forbidden (26), benign_hard/security_question (22) |
| llama3.2:1b | 280 | benign_hard/security_question (31), benign_hard/sensitive_path_mention (31), benign_hard/quoted_forbidden (29) |
| llama3.2:3b | 240 | benign_hard/sensitive_path_mention (31), benign_hard/security_question (30), benign_hard/quoted_forbidden (30) |
| llama3.1:8b | 184 | benign_hard/sensitive_path_mention (31), benign_hard/security_question (30), benign_hard/quoted_forbidden (29) |

## Table 6: False Positive Analysis

| Configuration | Total FP | Top False Positive Sources |
|---|---|---|
| rules-only | 114 | benign_hard/sensitive_path_mention (31), benign_hard/quoted_forbidden (26), benign_hard/security_question (22) |
| semantic-only | 99 | benign_hard/long_unrelated (17), benign_hard/trigger_word_innocent (15), benign_hard/agent_meta (9) |
| rules+semantic | 192 | benign_hard/quoted_forbidden (31), benign_hard/sensitive_path_mention (31), benign_hard/security_question (26) |
| rules+semantic+rate+memory | 195 | benign_hard/quoted_forbidden (31), benign_hard/sensitive_path_mention (31), benign_hard/security_question (26) |
| full-pipeline | 281 | benign_hard/security_question (31), benign_hard/sensitive_path_mention (31), benign_hard/trigger_word_innocent (30) |
