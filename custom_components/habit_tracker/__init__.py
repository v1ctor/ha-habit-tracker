"""Habit Tracker: count how many times a day you did something.

Habits and their per-day counts live in this integration's own storage, so no
helper entities are needed. The dashboard card is served by the integration
and loaded automatically.
"""

from __future__ import annotations

import logging
from pathlib import Path

import voluptuous as vol

from homeassistant.components import frontend
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.helpers import config_validation as cv

from . import websocket
from .const import CARD_FILENAME, CARD_URL, DATA_STATIC, DOMAIN, MAX_COUNT, VERSION
from .manager import HabitManager

_LOGGER = logging.getLogger(__name__)

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

_CARD_RESOURCE = f"{CARD_URL}?v={VERSION}"

SERVICE_DONE = "done"
SERVICE_UNDO = "undo"
SERVICE_SET_COUNT = "set_count"
SERVICE_ADD_HABIT = "add_habit"
SERVICE_RENAME_HABIT = "rename_habit"
SERVICE_DELETE_HABIT = "delete_habit"
SERVICES = (
    SERVICE_DONE,
    SERVICE_UNDO,
    SERVICE_SET_COUNT,
    SERVICE_ADD_HABIT,
    SERVICE_RENAME_HABIT,
    SERVICE_DELETE_HABIT,
)

_HABIT = vol.Required("habit")
_COUNT = vol.All(vol.Coerce(int), vol.Range(min=0, max=MAX_COUNT))
_STEP = vol.All(vol.Coerce(int), vol.Range(min=1, max=MAX_COUNT))


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up Habit Tracker."""
    manager = HabitManager(hass)
    await manager.async_load()
    hass.data[DOMAIN] = manager

    if not hass.data.get(DATA_STATIC):
        card_path = Path(__file__).parent / "frontend" / CARD_FILENAME
        await hass.http.async_register_static_paths(
            [StaticPathConfig(CARD_URL, str(card_path), False)]
        )
        hass.data[DATA_STATIC] = True
    frontend.add_extra_js_url(hass, _CARD_RESOURCE)
    await _async_register_dashboard_resource(hass)

    websocket.async_register(hass)
    _async_register_services(hass)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload Habit Tracker."""
    manager: HabitManager | None = hass.data.pop(DOMAIN, None)
    if manager is not None:
        await manager.async_flush()
    for service in SERVICES:
        hass.services.async_remove(DOMAIN, service)
    frontend.remove_extra_js_url(hass, _CARD_RESOURCE)
    return True


async def _async_register_dashboard_resource(hass: HomeAssistant) -> None:
    """List the card as a dashboard resource, so every dashboard load fetches it.

    The extra-JS registration above only reaches pages whose HTML was served
    after this integration started. A wall tablet that reloads from a cached
    page, or while Home Assistant is still starting, would otherwise show the
    cards as errors. Dashboards read the resource list over the WebSocket each
    time they load, which does not have that gap.

    This uses Lovelace internals, so any failure is logged and ignored: the
    extra-JS registration still covers the normal case.
    """
    try:
        lovelace = hass.data.get("lovelace")
        resources = getattr(lovelace, "resources", None)
        if resources is None and isinstance(lovelace, dict):
            resources = lovelace.get("resources")
        if resources is None or not hasattr(resources, "async_create_item"):
            # YAML-mode resources cannot be changed from code.
            return
        if not getattr(resources, "loaded", True):
            await resources.async_load()
            resources.loaded = True
        ours = [
            item
            for item in resources.async_items()
            if str(item.get("url", "")).split("?")[0] == CARD_URL
        ]
        if not ours:
            await resources.async_create_item(
                {"res_type": "module", "url": _CARD_RESOURCE}
            )
            return
        if ours[0].get("url") != _CARD_RESOURCE:
            await resources.async_update_item(
                ours[0]["id"], {"res_type": "module", "url": _CARD_RESOURCE}
            )
        for extra in ours[1:]:
            await resources.async_delete_item(extra["id"])
    except Exception:  # noqa: BLE001 - never block setup on a dashboard nicety
        _LOGGER.warning(
            "Could not register the Habit Tracker card as a dashboard resource",
            exc_info=True,
        )


@callback
def _async_register_services(hass: HomeAssistant) -> None:
    def manager() -> HabitManager:
        return hass.data[DOMAIN]

    @callback
    def handle_done(call: ServiceCall) -> None:
        m = manager()
        m.done(
            m.resolve(call.data["habit"]),
            call.data.get("date"),
            call.data.get("count", 1),
            call.data.get("limit"),
        )

    @callback
    def handle_undo(call: ServiceCall) -> None:
        m = manager()
        m.undo(
            m.resolve(call.data["habit"]),
            call.data.get("date"),
            call.data.get("count", 1),
        )

    @callback
    def handle_set_count(call: ServiceCall) -> None:
        m = manager()
        m.set_count(
            m.resolve(call.data["habit"]), call.data.get("date"), call.data["count"]
        )

    @callback
    def handle_add_habit(call: ServiceCall) -> None:
        manager().ensure(call.data["name"])

    @callback
    def handle_rename_habit(call: ServiceCall) -> None:
        m = manager()
        m.rename(m.resolve(call.data["habit"]), call.data["name"])

    @callback
    def handle_delete_habit(call: ServiceCall) -> None:
        m = manager()
        m.delete(m.resolve(call.data["habit"]))

    hass.services.async_register(
        DOMAIN,
        SERVICE_DONE,
        handle_done,
        schema=vol.Schema(
            {
                _HABIT: cv.string,
                vol.Optional("date"): cv.date,
                vol.Optional("count"): _STEP,
                vol.Optional("limit"): _STEP,
            }
        ),
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_UNDO,
        handle_undo,
        schema=vol.Schema(
            {
                _HABIT: cv.string,
                vol.Optional("date"): cv.date,
                vol.Optional("count"): _STEP,
            }
        ),
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_SET_COUNT,
        handle_set_count,
        schema=vol.Schema(
            {
                _HABIT: cv.string,
                vol.Optional("date"): cv.date,
                vol.Required("count"): _COUNT,
            }
        ),
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_ADD_HABIT,
        handle_add_habit,
        schema=vol.Schema({vol.Required("name"): cv.string}),
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_RENAME_HABIT,
        handle_rename_habit,
        schema=vol.Schema({_HABIT: cv.string, vol.Required("name"): cv.string}),
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_DELETE_HABIT,
        handle_delete_habit,
        schema=vol.Schema({_HABIT: cv.string}),
    )
