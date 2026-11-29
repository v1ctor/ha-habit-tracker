"""Config flow for Habit Tracker: a single instance with nothing to configure."""

from __future__ import annotations

from typing import Any

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult

from .const import DOMAIN


class HabitTrackerConfigFlow(ConfigFlow, domain=DOMAIN):
    """Set up the one Habit Tracker instance."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Confirm and create the entry."""
        if self._async_current_entries():
            return self.async_abort(reason="single_instance_allowed")
        if user_input is not None:
            return self.async_create_entry(title="Habit Tracker", data={})
        return self.async_show_form(step_id="user")
