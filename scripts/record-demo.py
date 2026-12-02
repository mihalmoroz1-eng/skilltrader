#!/usr/bin/env python3
"""Record the real SkillTrader offline DEMO UI with reproducible browser actions."""

from __future__ import annotations

import argparse
import asyncio
import re
import tempfile
from pathlib import Path

from playwright.async_api import async_playwright


VIEWPORT = {"width": 1600, "height": 900}
VIDEO_SIZE = {"width": 1600, "height": 900}


async def set_chapter(page, title: str, detail: str, seconds: float = 2.5) -> None:
    await page.evaluate(
        """({title, detail}) => {
          const heading = document.querySelector("#st-demo-video-title");
          const copy = document.querySelector("#st-demo-video-copy");
          if (heading) heading.textContent = title;
          if (copy) copy.textContent = detail;
        }""",
        {"title": title, "detail": detail},
    )
    await page.wait_for_timeout(int(seconds * 1000))


async def show_section(page, selector: str, title: str, detail: str, seconds: float = 3.0) -> bool:
    section = page.locator(selector).first
    if await section.count() == 0:
        return False
    await section.scroll_into_view_if_needed(timeout=10_000)
    await set_chapter(page, title, detail, seconds)
    return True


async def add_video_overlay(page) -> None:
    await page.evaluate(
        """() => {
          const style = document.createElement("style");
          style.textContent = [
            "#st-demo-video-top { position:fixed; z-index:2147483000; top:18px; left:22px; padding:9px 14px; border:1px solid rgba(165,242,76,.34); border-radius:9px; background:rgba(5,12,18,.82); color:#e9f4ee; font:700 12px/1.2 Inter,system-ui,sans-serif; letter-spacing:.12em; pointer-events:none; backdrop-filter:blur(8px); }",
            "#st-demo-video-status { position:fixed; z-index:2147483000; top:18px; right:22px; padding:9px 13px; border:1px solid rgba(255,190,99,.35); border-radius:9px; background:rgba(5,12,18,.82); color:#ffcf8d; font:700 11px/1.2 Inter,system-ui,sans-serif; letter-spacing:.08em; pointer-events:none; }",
            "#st-demo-video-lower { position:fixed; z-index:2147483000; left:22px; right:22px; bottom:18px; padding:13px 18px; border:1px solid rgba(130,180,190,.22); border-radius:12px; background:rgba(5,12,18,.88); color:#e9f4ee; pointer-events:none; backdrop-filter:blur(10px); box-shadow:0 10px 35px rgba(0,0,0,.22); }",
            "#st-demo-video-title { font:700 17px/1.25 Inter,system-ui,sans-serif; margin:0 0 4px; }",
            "#st-demo-video-copy { color:#a9bdc1; font:500 12px/1.35 Inter,system-ui,sans-serif; margin:0; }"
          ].join("\\n");
          document.head.appendChild(style);
          const top = document.createElement("div");
          top.id = "st-demo-video-top";
          top.textContent = "SKILLTRADER  /  PRODUCT WALKTHROUGH";
          document.body.appendChild(top);
          const status = document.createElement("div");
          status.id = "st-demo-video-status";
          status.textContent = "OFFLINE DEMO  ·  SYNTHETIC DATA  ·  LIVE OFF";
          document.body.appendChild(status);
          const lower = document.createElement("div");
          lower.id = "st-demo-video-lower";
          lower.innerHTML = '<p id="st-demo-video-title">SkillTrader — рабочий интерфейс</p><p id="st-demo-video-copy">Интерактивная демонстрация автономного режима</p>';
          document.body.appendChild(lower);
        }"""
    )


async def record(url: str, output: Path) -> None:
    output.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="skilltrader-video-") as temp_dir:
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(headless=True)
            context = await browser.new_context(
                viewport=VIEWPORT,
                device_scale_factor=1,
                reduced_motion="no-preference",
                record_video_dir=temp_dir,
                record_video_size=VIDEO_SIZE,
            )
            page = await context.new_page()
            response = await page.goto(url, wait_until="networkidle", timeout=60_000)
            if response is None or not response.ok:
                raise RuntimeError(f"Application did not load successfully: HTTP {response.status if response else 'no response'}")

            await page.get_by_role("heading", name=re.compile("Панель.*трейдера", re.I)).wait_for(timeout=20_000)
            await add_video_overlay(page)
            await page.locator("#top").scroll_into_view_if_needed()
            await set_chapter(page, "SkillTrader — рабочий стол", "Реальный интерфейс приложения в автономном DEMO-режиме", 3.5)

            selector = page.get_by_role("button", name="Выбрать инструмент")
            await selector.click()
            await page.get_by_role("button", name=re.compile("BTCUSD")).last.click()
            await set_chapter(page, "Выбор инструмента", "Переключаем демонстрационный рынок на BTCUSD", 2.0)

            await page.get_by_role("button", name="Продажа").click()
            await page.get_by_role("button", name="Пересчитать").click()
            await set_chapter(page, "Сценарный анализ", "Изменяем направление и пересчитываем 10 000 учебных испытаний", 3.0)
            await page.get_by_role("button", name="Сохранить демо-запись").click()
            await set_chapter(page, "Локальный журнал", "Сохраняем сценарий в журнал этого браузера", 2.5)

            await show_section(page, "#price-chart", "График и таймфреймы", "Свечи OHLC, уровни входа, стопа и цели — синтетический набор", 2.5)
            for timeframe in ("15м", "1ч", "4ч"):
                await page.locator(".timeframe-group").get_by_role("button", name=timeframe).click()
                await page.wait_for_timeout(900)

            await show_section(page, "#market-3d-scene", "Объёмный обзор рынка", "Интерактивная 3D-визуализация демонстрационных свечей", 4.0)
            await show_section(page, "#agent-network", "Сеть AI-ролей", "Глобус показывает роли и схему связей; реальные миссии в offline DEMO не запускаются", 4.5)
            await show_section(page, "#live-market-title", "Биржевые котировки", "Публичный live-поток не подключён в автономной DEMO-сборке", 2.5)
            await show_section(page, "section.market-intelligence-panel", "AI Market Intelligence", "Серверный анализ и вызовы Ollama отключены в автономной DEMO-сборке", 2.5)
            await show_section(page, "#paper-execution", "PAPER Execution", "Серверный PAPER-контур здесь отключён; реальные ордера всегда выключены", 2.5)
            await show_section(page, "#demo-journal", "Журнал сценариев", "Проверяем сохранённую запись и локальную историю", 3.0)

            await page.locator("footer.page-footer").scroll_into_view_if_needed()
            await set_chapter(page, "SkillTrader", "DEMO only · синтетические данные · без биржевых ордеров · LIVE OFF", 4.0)

            video = page.video
            if video is None:
                raise RuntimeError("Playwright did not create a video recording.")

            # Close the page to finalize the recording, but keep its context alive
            # until save_as has copied the finalized video out of the temp directory.
            await page.close()
            await video.save_as(output)
            await context.close()
            await browser.close()

    if not output.exists() or output.stat().st_size < 100_000:
        raise RuntimeError("The recording is missing or unexpectedly small.")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Record the SkillTrader offline DEMO interface.")
    parser.add_argument("--url", default="http://127.0.0.1:4173", help="Running local preview URL.")
    parser.add_argument("--output", type=Path, default=Path("docs/demo/skilltrader-offline-demo.webm"))
    return parser.parse_args()


if __name__ == "__main__":
    args = parse_args()
    asyncio.run(record(args.url, args.output.resolve()))
