"""WebSocket API used by the Habit Tracker card."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import voluptuous as vol

from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant, callback

from .const import DATA_WEBSOCKET, DOMAIN
from .manager import HabitError, HabitManager

_COUNT = vol.All(vol.Coerce(int), vol.Range(min=0))
_POSITIVE = vol.All(vol.Coerce(int), vol.Range(min=1))


@callback
def async_register(hass: HomeAssistant) -> None:
    """Register the commands once per Home Assistant run."""
    if hass.data.get(DATA_WEBSOCKET):
        return
    hass.data[DATA_WEBSOCKET] = True
    for command in (
        ws_subscribe,
        ws_done,
        ws_undo,
        ws_set,
        ws_ensure,
        ws_rename,
        ws_delete,
    ):
        websocket_api.async_register_command(hass, command)


@callback
def _run(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
    action: Callable[[HabitManager], Any],
) -> None:
    manager: HabitManager | None = hass.data.get(DOMAIN)
    if manager is None:
        connection.send_error(msg["id"], "not_loaded", "Habit Tracker is not set up")
        return
    try:
        result = action(manager)
    except HabitError as err:
        connection.send_error(msg["id"], "habit_error", str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command({vol.Required("type"): "habit_tracker/subscribe"})
@callback
def ws_subscribe(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Send every habit now and again after each change."""
    manager: HabitManager | None = hass.data.get(DOMAIN)
    if manager is None:
        connection.send_error(msg["id"], "not_loaded", "Habit Tracker is not set up")
        return

    @callback
    def forward() -> None:
        current: HabitManager | None = hass.data.get(DOMAIN)
        if current is not None:
            connection.send_message(
                websocket_api.event_message(msg["id"], current.snapshot())
            )

    connection.subscriptions[msg["id"]] = manager.async_add_listener(forward)
    connection.send_result(msg["id"])
    forward()


@websocket_api.websocket_command(
    {
        vol.Required("type"): "habit_tracker/done",
        vol.Required("habit_id"): str,
        vol.Optional("date"): str,
        vol.Optional("limit"): _POSITIVE,
    }
)
@callback
def ws_done(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Add one to a day."""
    _run(
        hass,
        connection,
        msg,
        lambda m: {
            "count": m.done(msg["habit_id"], msg.get("date"), limit=msg.get("limit"))
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): "habit_tracker/undo",
        vol.Required("habit_id"): str,
        vol.Optional("date"): str,
    }
)
@callback
def ws_undo(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Take one away from a day."""
    _run(
        hass,
        connection,
        msg,
        lambda m: {"count": m.undo(msg["habit_id"], msg.get("date"))},
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): "habit_tracker/set",
        vol.Required("habit_id"): str,
        vol.Required("date"): str,
        vol.Required("count"): _COUNT,
    }
)
@callback
def ws_set(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Set a day's count."""
    _run(
        hass,
        connection,
        msg,
        lambda m: {"count": m.set_count(msg["habit_id"], msg["date"], msg["count"])},
    )


@websocket_api.websocket_command(
    {vol.Required("type"): "habit_tracker/ensure", vol.Required("name"): str}
)
@websocket_api.require_admin
@callback
def ws_ensure(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Find a habit by name, creating it if it does not exist."""
    _run(hass, connection, msg, lambda m: {"habit_id": m.ensure(msg["name"])})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "habit_tracker/rename",
        vol.Required("habit_id"): str,
        vol.Required("name"): str,
    }
)
@websocket_api.require_admin
@callback
def ws_rename(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Rename a habit."""
    _run(hass, connection, msg, lambda m: m.rename(msg["habit_id"], msg["name"]))


@websocket_api.websocket_command(
    {vol.Required("type"): "habit_tracker/delete", vol.Required("habit_id"): str}
)
@websocket_api.require_admin
@callback
def ws_delete(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Delete a habit and its history."""
    _run(hass, connection, msg, lambda m: m.delete(msg["habit_id"]))
