"""Run with: python3 tests/test_manager.py"""

from __future__ import annotations

import asyncio
import datetime
import importlib.util
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).parent))
import ha_stubs  # noqa: E402

ha_stubs.install()

ROOT = Path(__file__).parent.parent / "custom_components" / "habit_tracker"


def load(name: str):
    full = f"habit_tracker.{name}"
    spec = importlib.util.spec_from_file_location(full, ROOT / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[full] = mod
    spec.loader.exec_module(mod)
    return mod


import types  # noqa: E402

pkg = types.ModuleType("habit_tracker")
pkg.__path__ = [str(ROOT)]
sys.modules["habit_tracker"] = pkg
load("const")
manager_mod = load("manager")
HabitManager = manager_mod.HabitManager
HabitError = manager_mod.HabitError


def raises(func) -> bool:
    try:
        func()
    except HabitError:
        return True
    return False


async def main() -> None:
    m = HabitManager(None)
    await m.async_load()
    events = []
    remove = m.async_add_listener(lambda: events.append(1))

    hid = m.ensure("  Piano   practice ")
    assert hid == "piano_practice", hid
    assert m.ensure("piano PRACTICE") == hid, "same name must reuse the habit"
    assert m.ensure("Piano-practice") == "piano_practice_2", "different name, same slug"
    assert raises(lambda: m.ensure("   "))
    assert raises(lambda: m.ensure("x" * 61))

    assert m.resolve("Piano Practice") == hid
    assert m.resolve(hid) == hid
    assert raises(lambda: m.resolve("nope"))

    assert m.done(hid) == 1
    assert m.done(hid) == 2
    assert m.done(hid, limit=2) == 2, "limit holds"
    assert m.done(hid, limit=1) == 2, "limit never lowers an existing count"
    assert m.done(hid, count=5, limit=4) == 4
    assert m.snapshot()["today"] == "2026-11-29"
    assert m.snapshot()["habits"][0]["days"] == {"2026-11-29": 4}

    assert m.undo(hid) == 3
    assert m.undo(hid, count=10) == 0
    assert m.snapshot()["habits"][0]["days"] == {}, "zero days are not stored"
    assert m.undo(hid) == 0, "undo stops at zero"

    assert m.set_count(hid, "2026-11-20", 3) == 3
    assert m.set_count(hid, datetime.date(2026, 11, 21), 1) == 1
    assert m.done(hid, "2026-11-20") == 4
    assert m.set_count(hid, "2026-11-21", 0) == 0
    assert m.set_count(hid, "2026-11-22", 5000) == 999, "count is capped"
    assert raises(lambda: m.set_count(hid, "20 Nov", 1))
    assert raises(lambda: m.done("missing"))

    before = len(events)
    m.set_count(hid, "2026-11-20", 4)
    assert len(events) == before, "no change, no notification"

    m.rename(hid, "Piano")
    assert m.resolve("piano") == hid
    assert raises(lambda: m.rename(hid, "Piano-practice"))

    # A new day starts from zero and keeps earlier days.
    ha_stubs.sys.modules["homeassistant.util.dt"].FIXED_NOW = datetime.datetime(2026, 11, 30, 0, 5)
    assert m.done(hid) == 1
    days = m.snapshot()["habits"][0]["days"]
    assert days["2026-11-30"] == 1 and days["2026-11-20"] == 4

    # Persisted and reloaded.
    m2 = HabitManager(None)
    await m2.async_load()
    assert m2.snapshot()["habits"] == m.snapshot()["habits"]

    m.delete("piano_practice_2")
    assert raises(lambda: m.delete("piano_practice_2"))
    assert [h["id"] for h in m.snapshot()["habits"]] == [hid]

    remove()
    count = len(events)
    m.done(hid)
    assert len(events) == count, "removed listener is not called"
    print("manager OK")


asyncio.run(main())
