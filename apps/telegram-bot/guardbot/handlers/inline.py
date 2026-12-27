"""Inline promo: typing @botname in any chat offers a one-tap Engganyo card.

A single text result - photos stay off on purpose because plenty of groups
block media. The site's link preview still pulls the banner image, and the
Website + Join Group buttons ride along.
Needs /setinline enabled once in @BotFather - inline queries stay off otherwise.
"""
from __future__ import annotations

import logging

from telegram import (InlineKeyboardButton as B, InlineKeyboardMarkup,
                      InlineQueryResultArticle, InputTextMessageContent,
                      LinkPreviewOptions, Update)
from telegram.ext import ContextTypes, InlineQueryHandler

from .. import config

log = logging.getLogger(__name__)

PROMO_PHOTO = "https://engganyo.com/brand/social-1200x630.png"
SITE_URL = "https://engganyo.com"


def _community() -> str:
    return config.PROMO_CHAT or config.SUPPORT_TELEGRAM or "Engganyo"


def _markup() -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup([[
        B("🌐 Website", url=SITE_URL),
        B("✈️ Join Group", url=f"https://t.me/{_community()}"),
    ]])


def _text() -> str:
    return ("🚀 <b>Engganyo</b> · <b>Sub4Sub &amp; Referral Platform</b>\n"
            "<blockquote>Exchange subs, follows, likes and referrals for real engagement. Free to start.</blockquote>\n"
            "👉 <b>engganyo.com</b>")


def _results() -> list:
    return [
        InlineQueryResultArticle(
            id="promo",
            title="Share Engganyo",
            description="Sub4Sub & Referral Platform Promo Card",
            thumbnail_url=PROMO_PHOTO,
            input_message_content=InputTextMessageContent(
                _text(),
                link_preview_options=LinkPreviewOptions(url=SITE_URL, prefer_large_media=True),
            ),
            reply_markup=_markup(),
        ),
    ]


async def _inline(update: Update, ctx: ContextTypes.DEFAULT_TYPE):
    q = update.inline_query
    if q is None:
        return
    try:
        await q.answer(results=_results(), cache_time=60)
    except Exception as e:  # noqa: BLE001 - never let an inline tap error out
        log.debug("inline answer failed: %s", e)


def register(app):
    app.add_handler(InlineQueryHandler(_inline))
