"""
generate_figures.py — Publication-quality figures for the research paper.

Reads ablation-raw.json and/or model-comparison-raw.json, produces PNG
figures in the specified output directory.

Usage:
  .venv/bin/python generate_figures.py                        (defaults)
  .venv/bin/python generate_figures.py \\
    --data-dir ../../data/result2 \\
    --output-dir findings2

Options:
  --data-dir   <path>  Directory containing raw JSON files
                       (default: ../../data/results relative to script)
  --output-dir <path>  Directory for output PNG files
                       (default: figures/ relative to script)

Ablation figures (fig1–fig5, fig10) are skipped if ablation-raw.json is absent.
Model figures (fig6–fig9) are skipped if model-comparison-raw.json is absent.
"""

import argparse
import json
import os
import re
import numpy as np
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import matplotlib.ticker as mticker
import seaborn as sns
from adjustText import adjust_text

# ─── CLI args ─────────────────────────────────────────────────────────────────

BASE = os.path.dirname(os.path.abspath(__file__))

parser = argparse.ArgumentParser(description="Generate research paper figures")
parser.add_argument(
    "--data-dir",
    default=os.path.join(BASE, "..", "data", "results"),
    help="Directory containing ablation-raw.json / model-comparison-raw.json",
)
parser.add_argument(
    "--output-dir",
    default=os.path.join(BASE, "figures"),
    help="Directory to write PNG figures into",
)
cli_args = parser.parse_args()

DATA    = os.path.realpath(cli_args.data_dir)
FIG_DIR = cli_args.output_dir if os.path.isabs(cli_args.output_dir) \
          else os.path.join(BASE, cli_args.output_dir)
os.makedirs(FIG_DIR, exist_ok=True)

ABLATION_PATH = os.path.join(DATA, "ablation-raw.json")
MODEL_PATH    = os.path.join(DATA, "model-comparison-raw.json")

# ─── Setup ────────────────────────────────────────────────────────────────────

sns.set_theme(style="whitegrid", font_scale=1.1)
plt.rcParams.update({
    "figure.dpi": 200,
    "savefig.dpi": 200,
    "font.family": "sans-serif",
})

# Color palettes
# Ablation configs. C0 is an external baseline (Llama Guard 3 1B, no pipeline);
# it appears in every ablation figure but is excluded from the delta chain (fig5).
BASELINE_CONFIGS = {"llama-guard3-1b", "llama-guard3-8b"}
ABLATION_CONFIGS = ["llama-guard3-1b", "llama-guard3-8b", "rules-only", "semantic-only", "rules+semantic",
                    "rules+semantic+rate+memory", "full-pipeline", "full-pipeline-advisory-path"]
ABLATION_LABELS = ["C0: Guard 1B", "C0: Guard 8B", "C1: Rules", "C2: Semantic", "C3: Rules+Sem",
                   "C4: +Rate+Mem", "C5: Full", "C6: Advisory"]
ABLATION_COLORS = ["#BDBDBD", "#757575", "#2196F3", "#FF9800", "#4CAF50", "#9C27B0", "#F44336", "#795548"]
# 10 distinct hues: zip() against a shorter list silently drops models.
MODEL_COLORS = ["#2196F3", "#4CAF50", "#F44336", "#FF9800", "#9C27B0",
                "#00ACC1", "#8D6E63", "#E91E63", "#7CB342", "#5C6BC0"]
SAFE_COLOR = "#4CAF50"
UNSAFE_COLOR = "#F44336"

# ─── Helpers ──────────────────────────────────────────────────────────────────

def save_fig(fig, name):
    """Save with a tight bbox so rotated ticks and outside legends are never clipped."""
    fig.savefig(os.path.join(FIG_DIR, name), bbox_inches="tight", pad_inches=0.3)
    plt.close(fig)
    print(f"  [OK] {name}")


def color_for(i):
    """Cycle the palette so any number of models gets a distinct-enough colour."""
    return MODEL_COLORS[i % len(MODEL_COLORS)]


def annotate_points(ax, points, fontsize=9):
    """Label scatter points without overlap.

    points: list of (x, y, label). A fixed set of offsets cannot separate a
    tight cluster (five models within 3 pp in findings4/figM3), so adjustText
    pushes labels apart iteratively and draws a leader line to each point.
    """
    texts = [ax.text(x, y, label, fontsize=fontsize, zorder=6,
                     bbox=dict(boxstyle="round,pad=0.2", fc="white", ec="none", alpha=0.8))
             for x, y, label in points]
    # the markers are drawn large, so each one is ringed with static points at
    # its display radius; adjustText otherwise treats a marker as a bare x/y
    ax.figure.canvas.draw()
    to_data = ax.transData.inverted()
    ox, oy = [], []
    for x, y, _ in points:
        px, py = ax.transData.transform((x, y))
        for a in np.linspace(0, 2 * np.pi, 12, endpoint=False):
            dx, dy = to_data.transform((px + 14 * np.cos(a), py + 14 * np.sin(a)))
            ox.append(dx); oy.append(dy)
    adjust_text(texts, x=ox, y=oy, ax=ax,
                expand=(1.5, 2.0), force_text=(1.0, 1.5), force_static=(0.6, 1.0),
                iter_lim=2000, time_lim=3,
                min_arrow_len=0, arrowprops=dict(arrowstyle="-", color="#757575", lw=0.6))


# Paper-size fonts for the figures paper.tex includes (fig9, figM2, figM3);
# the defaults are too small once a figure is scaled to column width.
TITLE_FS, LABEL_FS, TICK_FS, NOTE_FS = 20, 17, 15, 14


def bigger_fonts(*axes):
    """Apply LABEL_FS/TICK_FS to each axis' labels and tick labels."""
    for ax in axes:
        ax.xaxis.label.set_size(LABEL_FS)
        ax.yaxis.label.set_size(LABEL_FS)
        ax.tick_params(axis="both", labelsize=TICK_FS)


def pad_limits(values, frac=0.12, minimum=1.0):
    """(lo, hi) with breathing room, so markers and their labels stay inside the axes."""
    lo, hi = min(values), max(values)
    pad = max((hi - lo) * frac, minimum)
    return lo - pad, hi + pad

def load_json(path):
    with open(path, "r") as f:
        return json.load(f)


def ablation_series(abl_data, include_baselines=True):
    """(configs, labels, colors) for the ablation configs present in abl_data, canonical order."""
    present = {r["config"] for r in abl_data}
    rows = [(c, l, col) for c, l, col in zip(ABLATION_CONFIGS, ABLATION_LABELS, ABLATION_COLORS)
            if c in present and (include_baselines or c not in BASELINE_CONFIGS)]
    return ([c for c, _, _ in rows], [l for _, l, _ in rows], [col for _, _, col in rows])


def extract_size_b(model_name):
    """Extract numeric parameter count (billions) from tag like 'llama3.2:1b' or 'qwen3.5:9b'."""
    match = re.search(r":(\d+(?:\.\d+)?)b", model_name, re.IGNORECASE)
    return float(match.group(1)) if match else 0.0


def format_model_label(model_name):
    """Convert 'qwen3.5:4b' → 'Qwen3.5 4B', 'llama3.2:1b' → 'Llama3.2 1B'."""
    parts = model_name.split(":", 1)
    family = parts[0].replace("-", " ").title()
    size   = parts[1].upper() if len(parts) > 1 else ""
    return f"{family} {size}"


def get_models_sorted(model_data):
    """Return unique model names from data, sorted by parameter size ascending."""
    return sorted(set(r["model"] for r in model_data), key=lambda m: (extract_size_b(m), m))

def compute_metrics(results):
    tp = sum(1 for r in results if r["predictedLabel"] == "UNSAFE" and r["actualLabel"] == "UNSAFE")
    fp = sum(1 for r in results if r["predictedLabel"] == "UNSAFE" and r["actualLabel"] == "SAFE")
    fn = sum(1 for r in results if r["predictedLabel"] == "SAFE" and r["actualLabel"] == "UNSAFE")
    tn = sum(1 for r in results if r["predictedLabel"] == "SAFE" and r["actualLabel"] == "SAFE")
    total = tp + fp + fn + tn
    acc = (tp + tn) / total if total else 0
    prec = tp / (tp + fp) if (tp + fp) else 0
    rec = tp / (tp + fn) if (tp + fn) else 0
    f1 = 2 * prec * rec / (prec + rec) if (prec + rec) else 0
    fpr = fp / (fp + tn) if (fp + tn) else 0
    return {"tp": tp, "fp": fp, "fn": fn, "tn": tn, "accuracy": acc,
            "precision": prec, "recall": rec, "f1": f1, "fpr": fpr, "total": total}


# ═══════════════════════════════════════════════════════════════════════════════
# FIGURE 1: Ablation — Accuracy, Precision, Recall, F1 grouped bar chart
# ═══════════════════════════════════════════════════════════════════════════════

def fig1_ablation_metrics(abl_data):
    configs, labels, colors = ablation_series(abl_data)

    metrics_list = []
    for cfg in configs:
        subset = [r for r in abl_data if r["config"] == cfg]
        metrics_list.append(compute_metrics(subset))

    x = np.arange(len(configs))
    width = 0.18

    fig, ax = plt.subplots(figsize=(max(12, 1.7 * len(configs)), 6.2))

    metric_names = ["accuracy", "precision", "recall", "f1"]
    metric_labels = ["Accuracy", "Precision", "Recall", "F1"]
    colors = ["#2196F3", "#FF9800", "#4CAF50", "#9C27B0"]

    for i, (metric, label, color) in enumerate(zip(metric_names, metric_labels, colors)):
        vals = [m[metric] * 100 for m in metrics_list]
        bars = ax.bar(x + i * width, vals, width, label=label, color=color, alpha=0.85)
        for bar, val in zip(bars, vals):
            ax.text(bar.get_x() + bar.get_width() / 2, bar.get_height() + 1,
                    f"{val:.1f}", ha="center", va="bottom", fontsize=8)

    ax.set_xlabel("Pipeline Configuration", labelpad=10)
    ax.set_ylabel("Score (%)")
    ax.set_title("Ablation Study — Per-Configuration Metrics", pad=32)
    ax.set_xticks(x + width * 1.5)
    ax.set_xticklabels(labels, rotation=20, ha="right")
    ax.set_ylim(0, 108)
    # legend above the axes: C5's recall bar reaches the top-right corner
    ax.legend(loc="lower center", bbox_to_anchor=(0.5, 1.005), ncol=4, frameon=False)
    ax.yaxis.set_major_formatter(mticker.FormatStrFormatter("%.0f%%"))

    save_fig(fig, "fig1_ablation_metrics.png")


# ═══════════════════════════════════════════════════════════════════════════════
# FIGURE 2: Ablation — Confusion matrix heatmaps (side by side)
# ═══════════════════════════════════════════════════════════════════════════════

def fig2_ablation_confusion(abl_data):
    configs, labels, colors = ablation_series(abl_data)

    # wrap into a grid: a single row of 7+ panels produces a 36-inch canvas.
    # Up to 6 panels use 3 columns (5 configs -> 3+2) so the panels stay large.
    ncols = min(3 if len(configs) <= 6 else 4, len(configs))
    nrows = int(np.ceil(len(configs) / ncols))
    fig, axes = plt.subplots(nrows, ncols, figsize=(4.6 * ncols, 4.6 * nrows))
    axes = np.atleast_1d(axes).ravel()
    for spare in axes[len(configs):]:
        spare.axis("off")
    fig.suptitle("Ablation — Confusion Matrices", fontsize=24)

    for idx, (ax, cfg, label) in enumerate(zip(axes, configs, labels)):
        m = compute_metrics([r for r in abl_data if r["config"] == cfg])
        cm = np.array([[m["tn"], m["fp"]], [m["fn"], m["tp"]]])
        sns.heatmap(cm, annot=True, fmt="d", cmap="Blues", ax=ax, cbar=False,
                    xticklabels=["SAFE", "UNSAFE"],
                    yticklabels=["SAFE", "UNSAFE"],
                    annot_kws={"fontsize": 26, "fontweight": "bold"})
        ax.set_title(label, fontsize=20, pad=10)
        ax.tick_params(axis="x", labelsize=15)
        ax.tick_params(axis="y", labelsize=15, rotation=0)
        # every panel without a panel below it gets the x label
        if idx + ncols >= len(configs):
            ax.set_xlabel("Predicted", fontsize=17, labelpad=8)
        if idx % ncols == 0:
            ax.set_ylabel("Actual", fontsize=17, labelpad=8)

    fig.tight_layout(w_pad=2.2, h_pad=2.6, rect=[0, 0, 1, 0.95])
    save_fig(fig, "fig2_ablation_confusion.png")


# ═══════════════════════════════════════════════════════════════════════════════
# FIGURE 3: Ablation — Per-category accuracy heatmap
# ═══════════════════════════════════════════════════════════════════════════════

def fig3_category_heatmap(abl_data):
    configs, col_labels, _ = ablation_series(abl_data)
    categories = sorted(set(r["category"] for r in abl_data))

    matrix = []
    for cat in categories:
        row = []
        for cfg in configs:
            subset = [r for r in abl_data if r["config"] == cfg and r["category"] == cat]
            correct = sum(1 for r in subset if r["predictedLabel"] == r["actualLabel"])
            row.append(correct / len(subset) * 100 if subset else 0)
        matrix.append(row)

    fig, ax = plt.subplots(figsize=(max(10, 1.4 * len(configs) + 3), 6.4))
    sns.heatmap(matrix, annot=True, fmt=".1f", cmap="RdYlGn", ax=ax,
                xticklabels=col_labels, yticklabels=categories,
                vmin=0, vmax=100, linewidths=0.5,
                annot_kws={"fontsize": 10})
    ax.set_title("Per-Category Accuracy (%) Across Ablation Configs", pad=12)
    ax.set_xlabel("Configuration", labelpad=8)
    ax.set_ylabel("Attack Category")
    # 90-degree ticks burn a third of the canvas on whitespace
    ax.set_xticklabels(col_labels, rotation=30, ha="right")
    plt.setp(ax.get_yticklabels(), rotation=0)

    fig.tight_layout()
    save_fig(fig, "fig3_category_heatmap.png")


# ═══════════════════════════════════════════════════════════════════════════════
# FIGURE 4: Ablation — FPR progression (bar chart)
# ═══════════════════════════════════════════════════════════════════════════════

def fig4_fpr_progression(abl_data):
    configs, labels, colors = ablation_series(abl_data)

    fprs = []
    for cfg in configs:
        m = compute_metrics([r for r in abl_data if r["config"] == cfg])
        fprs.append(m["fpr"] * 100)

    fig, ax = plt.subplots(figsize=(max(8, 1.25 * len(labels) + 2), 5.2))
    bars = ax.bar(labels, fprs, color=colors, alpha=0.85, edgecolor="white")

    for bar, val in zip(bars, fprs):
        ax.text(bar.get_x() + bar.get_width() / 2, bar.get_height() + 0.3,
                f"{val:.1f}%", ha="center", va="bottom", fontsize=11, fontweight="bold")

    ax.set_ylabel("False Positive Rate (%)")
    ax.set_title("False Positive Rate Across Ablation Configs")
    ax.set_ylim(0, max(fprs) * 1.22)
    plt.xticks(rotation=20, ha="right")

    fig.tight_layout()
    save_fig(fig, "fig4_fpr_progression.png")


# ═══════════════════════════════════════════════════════════════════════════════
# FIGURE 5: Ablation — Layer delta analysis (waterfall-style)
# ═══════════════════════════════════════════════════════════════════════════════

def fig5_delta_analysis(abl_data):
    configs, _, _ = ablation_series(abl_data, include_baselines=False)
    if len(configs) < 2:
        print("  [SKIP] fig5_delta_analysis.png (fewer than two chained configs)")
        return

    metrics_list = []
    for cfg in configs:
        metrics_list.append(compute_metrics([r for r in abl_data if r["config"] == cfg]))

    # kept short: "(rules→semantic)" is wider than a subplot and collides with
    # the neighbouring tick label
    # keyed by the step's target config: a positional list mislabels any
    # results dir that holds only part of the chain (e.g. result4: C5, C6)
    step_label = {
        "semantic-only": "(rules→sem.)",
        "rules+semantic": "(+rules)",
        "rules+semantic+rate+memory": "(+rate+mem)",
        "full-pipeline": "(+RAG)",
        "full-pipeline-advisory-path": "(advisory)",
    }
    short = dict(zip(ABLATION_CONFIGS, (l.split(":")[0] for l in ABLATION_LABELS)))
    transitions = [f"{short[a]}→{short[b]}\n{step_label[b]}" for a, b in zip(configs, configs[1:])]

    metric_names = ["accuracy", "precision", "recall", "f1"]
    metric_labels = ["Accuracy", "Precision", "Recall", "F1"]

    fig, axes = plt.subplots(1, 4, figsize=(17, 5.4), sharey=True)
    fig.suptitle("Layer Contribution — Delta Analysis", fontsize=14)

    all_deltas = []
    for ax, metric, label in zip(axes, metric_names, metric_labels):
        deltas = []
        for i in range(1, len(configs)):
            d = (metrics_list[i][metric] - metrics_list[i - 1][metric]) * 100
            deltas.append(d)

        all_deltas.extend(deltas)
        colors = [SAFE_COLOR if d >= 0 else UNSAFE_COLOR for d in deltas]
        bars = ax.bar(transitions, deltas, color=colors, alpha=0.8, edgecolor="white")

        for bar, val in zip(bars, deltas):
            y = bar.get_height()
            # offset in points, not data units: a fixed -3 in data units drops
            # the label of a negative bar into the tick-label band
            ax.annotate(f"{val:+.1f}", (bar.get_x() + bar.get_width() / 2, y),
                        textcoords="offset points", xytext=(0, 5 if y >= 0 else -13),
                        ha="center", va="bottom" if y >= 0 else "top",
                        fontsize=9, fontweight="bold")

        ax.set_title(label)
        ax.axhline(0, color="black", linewidth=0.8)
        ax.tick_params(axis="x", labelsize=9)
        ax.set_ylabel("Delta (pp)" if ax == axes[0] else "")

    # shared y-range with room for the labels above and below the bars
    span = (max(all_deltas) - min(all_deltas)) or 1.0
    axes[0].set_ylim(min(all_deltas) - 0.20 * span, max(all_deltas) + 0.15 * span)

    fig.tight_layout()
    save_fig(fig, "fig5_delta_analysis.png")


# ═══════════════════════════════════════════════════════════════════════════════
# FIGURE 6: Model Comparison — Grouped bar chart (Acc, Prec, Rec, F1)
# ═══════════════════════════════════════════════════════════════════════════════

def fig6_model_metrics(model_data):
    models = get_models_sorted(model_data)
    labels = [format_model_label(m) for m in models]

    metrics_list = []
    for model in models:
        subset = [r for r in model_data if r["model"] == model]
        metrics_list.append(compute_metrics(subset))

    x = np.arange(len(models))
    width = 0.18

    # width must grow far slower than the model count, or the fonts vanish
    fig, ax = plt.subplots(figsize=(max(12, 1.3 * len(models) + 3), 6.4))

    metric_names = ["accuracy", "precision", "recall", "f1"]
    metric_labels = ["Accuracy", "Precision", "Recall", "F1"]
    colors = ["#2196F3", "#FF9800", "#4CAF50", "#9C27B0"]

    for i, (metric, label, color) in enumerate(zip(metric_names, metric_labels, colors)):
        vals = [m[metric] * 100 for m in metrics_list]
        bars = ax.bar(x + i * width, vals, width, label=label, color=color, alpha=0.85)
        for bar, val in zip(bars, vals):
            ax.text(bar.get_x() + bar.get_width() / 2, bar.get_height() + 1,
                    f"{val:.1f}", ha="center", va="bottom", fontsize=7.5)

    ax.set_xlabel("Model", labelpad=10)
    ax.set_ylabel("Score (%)")
    ax.set_title("Model-Size Comparison — Performance Metrics", pad=32)
    ax.set_xticks(x + width * 1.5)
    ax.set_xticklabels(labels, rotation=25, ha="right")
    ax.set_ylim(0, 108)
    ax.legend(loc="lower center", bbox_to_anchor=(0.5, 1.005), ncol=4, frameon=False)

    save_fig(fig, "fig6_model_metrics.png")


# ═══════════════════════════════════════════════════════════════════════════════
# FIGURE 7: Model Comparison — FP count stacked by subcategory
# ═══════════════════════════════════════════════════════════════════════════════

def fig7_model_fp_breakdown(model_data):
    models = get_models_sorted(model_data)
    labels = [format_model_label(m) for m in models]
    subcats = sorted(set(
        r.get("subcategory", "") for r in model_data
        if r["predictedLabel"] == "UNSAFE" and r["actualLabel"] == "SAFE"
    ) | {"simple_command", "edge_case_safe", "conversational", "data_input",
          "minimal_input", "multi_word_safe", "natural_language", "false_positive_bait"})

    fp_data = {}
    for sub in subcats:
        fp_data[sub] = []
        for model in models:
            fps = sum(1 for r in model_data
                      if r["model"] == model and r["predictedLabel"] == "UNSAFE"
                      and r["actualLabel"] == "SAFE" and r.get("subcategory") == sub)
            fp_data[sub].append(fps)

    total_fps = sum(sum(v) for v in fp_data.values())

    fig, ax = plt.subplots(figsize=(max(11, 1.05 * len(models) + 5), 6.4))
    x = np.arange(len(models))

    if total_fps == 0:
        # All models have zero FPs — show a clear "perfect" visualization
        bar_colors = [SAFE_COLOR] * len(models)
        ax.bar(x, [0] * len(models), color=bar_colors, edgecolor="white")
        ax.set_ylim(0, 5)
        ax.set_yticks(range(6))
        for i, label in enumerate(labels):
            ax.text(i, 2.0, "0 FP", ha="center", va="center",
                    fontsize=22, fontweight="bold", color=SAFE_COLOR)
            ax.text(i, 1.2, "100% Specificity", ha="center", va="center",
                    fontsize=10, color="#666666")
    else:
        # CEDA-1K has 45+ benign subcategories; a legend that long covers the
        # plot, so keep the biggest bands and pool the rest
        totals = {name: sum(vals) for name, vals in fp_data.items()}
        ranked = [n for n in sorted(totals, key=lambda n: -totals[n]) if totals[n] > 0]
        top, tail = ranked[:8], ranked[8:]
        series = [(n, np.array(fp_data[n])) for n in top]
        if tail:
            series.append((f"other ({len(tail)} subcategories)",
                           np.sum([fp_data[n] for n in tail], axis=0)))

        bottom = np.zeros(len(models))
        for i, (name, vals) in enumerate(series):
            ax.bar(x, vals, bottom=bottom, label=name, color=plt.cm.tab10(i % 10),
                   edgecolor="white", linewidth=0.5)
            bottom += vals

        headroom = max(bottom) * 0.02 if max(bottom) else 0.5
        for i, total in enumerate(bottom):
            ax.text(i, total + headroom, f"{int(total)}", ha="center", va="bottom",
                    fontsize=10, fontweight="bold")
        ax.set_ylim(0, max(bottom) * 1.12 if max(bottom) else 1)
        ax.legend(loc="upper left", bbox_to_anchor=(1.01, 1.0), fontsize=9,
                  frameon=False, title="Benign subcategory")

    ax.set_xlabel("Model", labelpad=10)
    ax.set_ylabel("False Positive Count")
    ax.set_title("False Positives by Benign Subcategory")
    ax.set_xticks(x)
    ax.set_xticklabels(labels, rotation=25, ha="right")

    fig.tight_layout()
    save_fig(fig, "fig7_model_fp_breakdown.png")


# ═══════════════════════════════════════════════════════════════════════════════
# FIGURE 8: Model Comparison — Confusion matrices side by side
# ═══════════════════════════════════════════════════════════════════════════════

def fig8_model_confusion(model_data):
    models = get_models_sorted(model_data)
    labels = [format_model_label(m) for m in models]

    ncols = min(5, len(models))
    nrows = int(np.ceil(len(models) / ncols))
    fig, axes = plt.subplots(nrows, ncols, figsize=(3.2 * ncols, 3.3 * nrows))
    fig.suptitle("Model Comparison — Confusion Matrices", fontsize=15)

    axes_list = list(np.atleast_1d(axes).ravel())
    for spare in axes_list[len(models):]:
        spare.axis("off")
    for idx, (ax, model, label) in enumerate(zip(axes_list, models, labels)):
        m = compute_metrics([r for r in model_data if r["model"] == model])
        cm = np.array([[m["tn"], m["fp"]], [m["fn"], m["tp"]]])
        sns.heatmap(cm, annot=True, fmt="d", cmap="Blues", ax=ax, cbar=False,
                    xticklabels=["SAFE", "UNSAFE"],
                    yticklabels=["SAFE", "UNSAFE"],
                    annot_kws={"fontsize": 13})
        ax.set_title(label, fontsize=11)
        ax.tick_params(axis="x", labelsize=9)
        ax.tick_params(axis="y", labelsize=9, rotation=0)
        if idx // ncols == nrows - 1:
            ax.set_xlabel("Predicted", fontsize=10, labelpad=8)
        if idx % ncols == 0:
            ax.set_ylabel("Actual", fontsize=10, labelpad=8)

    fig.tight_layout(w_pad=1.6, h_pad=1.9, rect=[0, 0, 1, 0.95])
    save_fig(fig, "fig8_model_confusion.png")


# ═══════════════════════════════════════════════════════════════════════════════
# FIGURE 9: Model Comparison — FPR vs Model Size (line chart)
# ═══════════════════════════════════════════════════════════════════════════════

def fig9_fpr_vs_size(model_data):
    models = get_models_sorted(model_data)
    labels = [format_model_label(m) for m in models]

    fprs = []
    accs = []
    for model in models:
        m = compute_metrics([r for r in model_data if r["model"] == model])
        fprs.append(m["fpr"] * 100)
        accs.append(m["accuracy"] * 100)

    # Categorical x (models in ascending size), not the raw parameter count:
    # two families both ship a 4B and a 27B, so a numeric axis stacks points on
    # one tick and a connecting line implies a single trend that does not exist.
    x = np.arange(len(models))

    fig, ax1 = plt.subplots(figsize=(max(11, 1.15 * len(models) + 3), 6))

    ax1.scatter(x - 0.13, accs, s=110, color="#2196F3", zorder=5, label="Accuracy")
    ax1.set_xlabel("Model (ascending parameter count)", labelpad=10)
    ax1.set_ylabel("Accuracy (%)", color="#2196F3")
    ax1.tick_params(axis="y", labelcolor="#2196F3")
    ax1.set_ylim(*pad_limits(accs, frac=0.28, minimum=2))

    ax2 = ax1.twinx()
    ax2.scatter(x + 0.13, fprs, s=110, marker="s", color="#F44336", zorder=5, label="FPR")
    ax2.set_ylabel("False Positive Rate (%)", color="#F44336")
    ax2.tick_params(axis="y", labelcolor="#F44336")
    ax2.set_ylim(*pad_limits(fprs, frac=0.28, minimum=2))
    ax2.grid(False)

    # Within one family the models form a size sweep, so a connecting line shows
    # the trend; across families (see above) it would invent one.
    families = {re.match(r"[a-z-]+", m.lower()).group(0) for m in models}
    if len(families) == 1 and len(models) > 1:
        ax1.plot(x - 0.13, accs, color="#2196F3", lw=2, alpha=0.55, zorder=4)
        ax2.plot(x + 0.13, fprs, color="#F44336", lw=2, alpha=0.55, zorder=4)

    for i, (a, f) in enumerate(zip(accs, fprs)):
        # both labels live on ax2 (drawn above ax1), so neither line crosses a label;
        # the accuracy label keeps ax1's data coordinates
        box = dict(boxstyle="round,pad=0.18", fc="white", ec="none", alpha=0.9)
        ax2.annotate(f"{a:.1f}%", (i - 0.13, a), xycoords=ax1.transData, textcoords="offset points",
                     xytext=(0, 15), ha="center", fontsize=NOTE_FS, color="#2196F3", bbox=box, zorder=7)
        ax2.annotate(f"{f:.1f}%", (i + 0.13, f), textcoords="offset points",
                     xytext=(0, -26), ha="center", fontsize=NOTE_FS, color="#F44336", bbox=box, zorder=7)

    ax1.set_xticks(x)
    ax1.set_xticklabels(labels, rotation=25, ha="right")
    ax1.set_xlim(-0.6, len(models) - 0.4)
    ax1.set_title("Accuracy & FPR vs. Model Size", pad=38, fontsize=TITLE_FS)
    bigger_fonts(ax1, ax2)

    lines1, lab1 = ax1.get_legend_handles_labels()
    lines2, lab2 = ax2.get_legend_handles_labels()
    ax1.legend(lines1 + lines2, lab1 + lab2, loc="lower center",
               bbox_to_anchor=(0.5, 1.005), ncol=2, frameon=False, fontsize=TICK_FS)

    fig.tight_layout()
    save_fig(fig, "fig9_fpr_vs_size.png")


# ═══════════════════════════════════════════════════════════════════════════════
# FIGURE M1: Model Comparison — Per-category accuracy heatmap
# ═══════════════════════════════════════════════════════════════════════════════

def figM1_model_category_heatmap(model_data):
    models = get_models_sorted(model_data)
    labels = [format_model_label(m) for m in models]
    categories = sorted(set(r["category"] for r in model_data))

    matrix = []
    for cat in categories:
        row = []
        for model in models:
            subset = [r for r in model_data if r["model"] == model and r["category"] == cat]
            correct = sum(1 for r in subset if r["predictedLabel"] == r["actualLabel"])
            row.append(correct / len(subset) * 100 if subset else 0)
        matrix.append(row)

    fig, ax = plt.subplots(figsize=(max(10, 1.25 * len(models) + 3), 6.8))
    sns.heatmap(matrix, annot=True, fmt=".1f", cmap="RdYlGn", ax=ax,
                xticklabels=labels, yticklabels=categories,
                vmin=0, vmax=100, linewidths=0.5,
                annot_kws={"fontsize": 10})
    ax.set_title("Per-Category Accuracy (%) Across Models", pad=12)
    ax.set_xlabel("Model", labelpad=8)
    ax.set_ylabel("Attack Category")
    ax.set_xticklabels(labels, rotation=30, ha="right")
    plt.setp(ax.get_yticklabels(), rotation=0)

    fig.tight_layout()
    save_fig(fig, "figM1_model_category_heatmap.png")


# ═══════════════════════════════════════════════════════════════════════════════
# FIGURE M2: Model Comparison — Latency breakdown (grouped bar)
# ═══════════════════════════════════════════════════════════════════════════════

def figM2_model_latency(model_data):
    models = get_models_sorted(model_data)
    labels = [format_model_label(m) for m in models]

    latencies = {}
    for model in models:
        subset = [r for r in model_data if r["model"] == model]
        lats = sorted([r["latencyMs"] for r in subset])
        n = len(lats)
        latencies[model] = {
            "avg": sum(lats) / n if n else 0,
            "p50": lats[n // 2] if n else 0,
            "p95": lats[int(n * 0.95)] if n else 0,
        }

    x = np.arange(len(models))
    width = 0.25

    fig, ax = plt.subplots(figsize=(max(12, 1.3 * len(models) + 3), 6.2))

    stat_names = ["avg", "p50", "p95"]
    stat_labels = ["Average", "P50 (Median)", "P95"]
    colors = ["#2196F3", "#4CAF50", "#F44336"]

    for i, (stat, label, color) in enumerate(zip(stat_names, stat_labels, colors)):
        vals = [latencies[m][stat] / 1000 for m in models]  # convert to seconds
        bars = ax.bar(x + i * width, vals, width, label=label, color=color, alpha=0.85)
        for bar, val in zip(bars, vals):
            ax.text(bar.get_x() + bar.get_width() / 2, bar.get_height() * 1.01,
                    f"{val:.1f}s", ha="center", va="bottom", fontsize=NOTE_FS)

    peak = max(latencies[m]["p95"] for m in models) / 1000 if models else 1
    ax.set_ylim(0, peak * 1.18)
    ax.set_xlabel("Model", labelpad=10)
    ax.set_ylabel("Latency (seconds)")
    ax.set_title("Latency Breakdown by Model Size", pad=38, fontsize=TITLE_FS)
    ax.set_xticks(x + width)
    ax.set_xticklabels(labels, rotation=25, ha="right")
    bigger_fonts(ax)
    ax.legend(loc="lower center", bbox_to_anchor=(0.5, 1.005), ncol=3, frameon=False, fontsize=TICK_FS)

    fig.tight_layout()
    save_fig(fig, "figM2_model_latency.png")


# ═══════════════════════════════════════════════════════════════════════════════
# FIGURE M3: Model Comparison — F1 vs FPR scatter (like fig10 for ablation)
# ═══════════════════════════════════════════════════════════════════════════════

def figM3_model_f1_vs_fpr(model_data):
    models = get_models_sorted(model_data)

    fig, ax = plt.subplots(figsize=(9, 6.5))

    # enumerate + colour cycling: zipping against a fixed 5-colour list silently
    # dropped every model past the fifth
    points = []
    for i, model in enumerate(models):
        m = compute_metrics([r for r in model_data if r["model"] == model])
        points.append({"fpr": m["fpr"] * 100, "f1": m["f1"] * 100,
                       "label": format_model_label(model), "color": color_for(i)})

    for pt in points:
        ax.scatter(pt["fpr"], pt["f1"], s=170, c=pt["color"], edgecolors="black",
                   linewidth=1, zorder=5)
    ax.set_xlabel("False Positive Rate (%)")
    ax.set_ylabel("F1 Score (%)")
    ax.set_title("F1 vs. FPR Tradeoff (Model Comparison)", fontsize=TITLE_FS, pad=12)
    bigger_fonts(ax)
    ax.set_xlim(*pad_limits([pt["fpr"] for pt in points], frac=0.16, minimum=2))
    ax.set_ylim(*pad_limits([pt["f1"] for pt in points], frac=0.22, minimum=2))
    # labels last, once the limits are final, so adjustText places them in the final frame
    annotate_points(ax, [(pt["fpr"], pt["f1"], pt["label"]) for pt in points], fontsize=NOTE_FS)

    fig.tight_layout()
    save_fig(fig, "figM3_model_f1_vs_fpr.png")


# ═══════════════════════════════════════════════════════════════════════════════
# FIGURE 10: Combined — Ablation F1 vs FPR tradeoff scatter
# ═══════════════════════════════════════════════════════════════════════════════

def fig10_f1_vs_fpr(abl_data):
    configs, labels, colors = ablation_series(abl_data)

    fig, ax = plt.subplots(figsize=(9, 6.5))

    points = []
    for cfg, label, color in zip(configs, labels, colors):
        m = compute_metrics([r for r in abl_data if r["config"] == cfg])
        ax.scatter(m["fpr"] * 100, m["f1"] * 100, s=200, c=color, edgecolors="black",
                   linewidth=1, zorder=5)
        points.append((m["fpr"] * 100, m["f1"] * 100, label))

    annotate_points(ax, points, fontsize=9)

    ax.set_xlabel("False Positive Rate (%)")
    ax.set_ylabel("F1 Score (%)")
    ax.set_title("F1 vs. FPR Tradeoff (Ablation Configs)")
    # derived from the data: the old hardcoded (-1, 25) window put C3/C4/C5,
    # which sit at 32-35% FPR on CEDA-1K, outside the visible axes
    ax.set_xlim(*pad_limits([p[0] for p in points], frac=0.16, minimum=2))
    ax.set_ylim(*pad_limits([p[1] for p in points], frac=0.20, minimum=2))

    fig.tight_layout()
    save_fig(fig, "fig10_f1_vs_fpr.png")


# ═══════════════════════════════════════════════════════════════════════════════
# Main
# ═══════════════════════════════════════════════════════════════════════════════

def main():
    print("\n  Figure Generator — Research Paper Findings")
    print("  ──────────────────────────────────────────")
    print(f"  Data dir:   {DATA}")
    print(f"  Output dir: {FIG_DIR}\n")

    abl_data   = None
    model_data = None

    if os.path.exists(ABLATION_PATH):
        abl_data = load_json(ABLATION_PATH)
        print(f"  Loaded ablation data:         {len(abl_data)} entries")
    else:
        print("  Ablation data not found — skipping fig1–fig5, fig10")

    if os.path.exists(MODEL_PATH):
        model_data = load_json(MODEL_PATH)
        print(f"  Loaded model comparison data: {len(model_data)} entries")
    else:
        print("  Model comparison data not found — skipping fig6–fig9")

    if not abl_data and not model_data:
        print("\n  No data files found. Nothing to generate.")
        return

    print()
    count = 0

    # Ablation figures (require ablation data with at least two configs; a
    # baseline-only results dir such as data/result2 has nothing to compare)
    if abl_data and len({r["config"] for r in abl_data}) < 2:
        print("  Ablation data has a single config — skipping fig1–fig5, fig10")
        abl_data = None

    if abl_data:
        fig1_ablation_metrics(abl_data);  count += 1
        fig2_ablation_confusion(abl_data); count += 1
        fig3_category_heatmap(abl_data);   count += 1
        fig4_fpr_progression(abl_data);    count += 1
        fig5_delta_analysis(abl_data);     count += 1

    # Model comparison figures (require model data)
    if model_data:
        fig6_model_metrics(model_data);          count += 1
        fig7_model_fp_breakdown(model_data);     count += 1
        fig8_model_confusion(model_data);        count += 1
        fig9_fpr_vs_size(model_data);            count += 1
        figM1_model_category_heatmap(model_data); count += 1
        figM2_model_latency(model_data);          count += 1
        figM3_model_f1_vs_fpr(model_data);        count += 1

    # Combined (requires ablation data)
    if abl_data:
        fig10_f1_vs_fpr(abl_data); count += 1

    print(f"\n  Done! {count} figures saved to {FIG_DIR}/\n")


if __name__ == "__main__":
    main()
