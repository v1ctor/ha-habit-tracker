"""Storage and business logic for habits.

Data model (one JSON file in .storage):

    {"habits": {"<id>": {"name": "Reading", "days": {"2026-11-29": 2}}}}

Days with a count of zero are not stored.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import date
import logging
from typing import Any

from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util, slugify

from .const import MAX_COUNT, MAX_NAME_LENGTH, SAVE_DELAY, STORAGE_KEY, STORAGE_VERSION

_LOGGER = logging.getLogger(__name__)


class HabitError(HomeAssistantError):
    """A habit request that cannot be carried out."""


def _clean_name(name: str) -> str:
    cleaned = " ".join(str(name).split())
    if not cleaned:
        raise HabitError("Habit name cannot be empty")
    if len(cleaned) > MAX_NAME_LENGTH:
        raise HabitError(f"Habit name is longer than {MAX_NAME_LENGTH} characters")
    return cleaned


def _clean_day(day: str | date | None, default: str) -> str:
    if day is None:
        return default
    if isinstance(day, date):
        return day.isoformat()
    try:
        return date.fromisoformat(str(day)).isoformat()
    except ValueError as err:
        raise HabitError(f"Invalid date: {day}") from err


class HabitManager:
    """Owns the habits and persists them."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self._store: Store[dict[str, Any]] = Store(hass, STORAGE_VERSION, STORAGE_KEY)
        self._habits: dict[str, dict[str, Any]] = {}
        self._listeners: list[Callable[[], None]] = []

    async def async_load(self) -> None:
        """Load habits from disk."""
        data = await self._store.async_load()
        habits = (data or {}).get("habits")
        self._habits = habits if isinstance(habits, dict) else {}
        for habit in self._habits.values():
            if not isinstance(habit.get("days"), dict):
                habit["days"] = {}

    async def async_flush(self) -> None:
        """Write pending changes now."""
        await self._store.async_save(self._data())

    def _data(self) -> dict[str, Any]:
        return {"habits": self._habits}

    @callback
    def async_add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        """Call listener after every change. Returns a function that removes it."""
        self._listeners.append(listener)

        @callback
        def remove() -> None:
            if listener in self._listeners:
                self._listeners.remove(listener)

        return remove

    @callback
    def _changed(self) -> None:
        self._store.async_delay_save(self._data, SAVE_DELAY)
        for listener in list(self._listeners):
            try:
                listener()
            except Exception:  # noqa: BLE001 - one bad listener must not block the rest
                _LOGGER.exception("Habit Tracker listener failed")

    def today(self) -> str:
        """Today's date in Home Assistant's time zone."""
        return dt_util.now().date().isoformat()

    def snapshot(self) -> dict[str, Any]:
        """Everything a card needs, as plain JSON."""
        return {
            "today": self.today(),
            "habits": [
                {"id": habit_id, "name": habit["name"], "days": dict(habit["days"])}
                for habit_id, habit in self._habits.items()
            ],
        }

    def resolve(self, ref: str) -> str:
        """Turn an id or a name into a habit id."""
        ref = str(ref).strip()
        if ref in self._habits:
            return ref
        wanted = " ".join(ref.split()).casefold()
        for habit_id, habit in self._habits.items():
            if habit["name"].casefold() == wanted:
                return habit_id
        raise HabitError(f"Unknown habit: {ref}")

    def _get(self, habit_id: str) -> dict[str, Any]:
        habit = self._habits.get(habit_id)
        if habit is None:
            raise HabitError(f"Unknown habit: {habit_id}")
        return habit

    @callback
    def ensure(self, name: str) -> str:
        """Return the id of the habit with this name, creating it if needed."""
        cleaned = _clean_name(name)
        for habit_id, habit in self._habits.items():
            if habit["name"].casefold() == cleaned.casefold():
                return habit_id
        base = slugify(cleaned) or "habit"
        habit_id = base
        suffix = 2
        while habit_id in self._habits:
            habit_id = f"{base}_{suffix}"
            suffix += 1
        self._habits[habit_id] = {"name": cleaned, "days": {}}
        self._changed()
        return habit_id

    @callback
    def rename(self, habit_id: str, name: str) -> None:
        """Change a habit's name. Its id and history stay the same."""
        habit = self._get(habit_id)
        cleaned = _clean_name(name)
        for other_id, other in self._habits.items():
            if other_id != habit_id and other["name"].casefold() == cleaned.casefold():
                raise HabitError(f"Another habit is already called {cleaned}")
        if habit["name"] != cleaned:
            habit["name"] = cleaned
            self._changed()

    @callback
    def delete(self, habit_id: str) -> None:
        """Delete a habit and its history."""
        self._get(habit_id)
        del self._habits[habit_id]
        self._changed()

    def _set(self, habit: dict[str, Any], day: str, count: int) -> None:
        count = max(0, min(MAX_COUNT, int(count)))
        current = habit["days"].get(day, 0)
        if count == current:
            return
        if count:
            habit["days"][day] = count
        else:
            habit["days"].pop(day, None)
        self._changed()

    @callback
    def done(
        self,
        habit_id: str,
        day: str | date | None = None,
        count: int = 1,
        limit: int | None = None,
    ) -> int:
        """Add to a day's count. With a limit, the count never goes above it."""
        habit = self._get(habit_id)
        key = _clean_day(day, self.today())
        current = habit["days"].get(key, 0)
        new = current + max(1, int(count))
        if limit is not None:
            new = max(current, min(new, int(limit)))
        self._set(habit, key, new)
        return habit["days"].get(key, 0)

    @callback
    def undo(self, habit_id: str, day: str | date | None = None, count: int = 1) -> int:
        """Take away from a day's count, stopping at zero."""
        habit = self._get(habit_id)
        key = _clean_day(day, self.today())
        self._set(habit, key, habit["days"].get(key, 0) - max(1, int(count)))
        return habit["days"].get(key, 0)

    @callback
    def set_count(self, habit_id: str, day: str | date | None, count: int) -> int:
        """Set a day's count outright."""
        habit = self._get(habit_id)
        key = _clean_day(day, self.today())
        self._set(habit, key, count)
        return habit["days"].get(key, 0)
