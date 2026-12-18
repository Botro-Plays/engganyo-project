"""Engganyo-themed matplotlib charts: navy/gold like the image cards in cards.py,
adaptive sizing so the picture stays readable with few or many entries."""
from __future__ import annotations

import io

# the same palette as cards.py so charts look like our banners
NAVY = "#1f3260"
NAVY_DARK = "#0e1834"
GOLD = "#e8a800"
WHITE = "#fff9ec"
SOFT = "#becdeb"
GREEN = "#4ade80"
RED = "#f87171"


def _fig(ax_h: float, w: float = 8.2):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(figsize=(w, ax_h))
    fig.patch.set_facecolor(NAVY_DARK)
    ax.set_facecolor(NAVY)
    for spine in ax.spines.values():
        spine.set_color(SOFT)
        spine.set_alpha(0.25)
    ax.tick_params(colors=SOFT, labelsize=9)
    ax.xaxis.label.set_color(SOFT)
    ax.yaxis.label.set_color(SOFT)
    return fig, ax


def _save(fig, buf: io.BytesIO):
    import matplotlib.pyplot as plt
    fig.tight_layout()
    fig.savefig(buf, format="png", dpi=120, facecolor=fig.get_facecolor())
    plt.close(fig)
    buf.seek(0)
    return buf


def barh(names: list[str], vals: list[int], title: str, max_rows: int = 15):
    """Horizontal bar chart, top `max_rows` entries. Height grows with the
    entry count so labels never squeeze; values sit at the bar ends."""
    if not vals:
        return None
    try:
        names, vals = names[:max_rows], vals[:max_rows]
        fig, ax = _fig(max(2.2, 0.42 * len(vals) + 1.2))
        top = max(vals) or 1
        colors = [GOLD if v == top else "#3f5aa8" for v in vals]
        ax.barh(names[::-1], vals[::-1], color=colors[::-1], height=0.62)
        for i, v in enumerate(vals[::-1]):
            ax.text(v + top * 0.01, i, f" {v:,}", va="center", color=WHITE, fontsize=9, fontweight="bold")
        ax.set_xlim(0, top * 1.12)
        ax.set_title(title, color=WHITE, fontsize=13, fontweight="bold", pad=12)
        ax.set_xticks([])
        buf = io.BytesIO()
        return _save(fig, buf)
    except Exception:
        return None


def trend(days: list[str], joins: list[int], leaves: list[int], messages: list[int]):
    """Join/leave lines over a message bar backdrop, navy theme."""
    if not days:
        return None
    try:
        fig, ax = _fig(4.4)
        ax.plot(days, joins, label="joins", marker="o", color=GREEN, linewidth=2)
        ax.plot(days, leaves, label="leaves", marker="o", color=RED, linewidth=2)
        ax2 = ax.twinx()
        ax2.bar(days, messages, alpha=0.18, color=SOFT, label="messages")
        ax2.tick_params(colors=SOFT, labelsize=8)
        leg = ax.legend(loc="upper left", facecolor=NAVY, edgecolor=SOFT)
        for t in leg.get_texts():
            t.set_color(WHITE)
        import matplotlib.pyplot as plt
        plt.setp(ax.get_xticklabels(), rotation=45)
        buf = io.BytesIO()
        return _save(fig, buf)
    except Exception:
        return None
