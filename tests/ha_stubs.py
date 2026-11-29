"""Minimal stand-ins for the Home Assistant modules the integration imports.

They let the storage and API logic run in plain Python, without installing
Home Assistant. They are not a substitute for testing inside Home Assistant.
"""

from __future__ import annotations

import datetime
import re
import sys
import types


def install() -> None:
    def module(name: str) -> types.ModuleType:
        mod = types.ModuleType(name)
        sys.modules[name] = mod
        return mod

    ha = module("homeassistant")
    core = module("homeassistant.core")
    core.callback = lambda func: func
    core.HomeAssistant = object
    core.ServiceCall = object

    exceptions = module("homeassistant.exceptions")

    class HomeAssistantError(Exception):
        pass

    exceptions.HomeAssistantError = HomeAssistantError

    helpers = module("homeassistant.helpers")
    storage = module("homeassistant.helpers.storage")

    class Store:
        saved: dict = {}

        def __init__(self, hass, version, key):
            self.key = key

        def __class_getitem__(cls, item):
            return cls

        async def async_load(self):
            return Store.saved.get(self.key)

        async def async_save(self, data):
            Store.saved[self.key] = data

        def async_delay_save(self, data_func, delay):
            Store.saved[self.key] = data_func()

    storage.Store = Store
    helpers.storage = storage

    util = module("homeassistant.util")
    util.slugify = lambda text: re.sub(r"[^a-z0-9]+", "_", str(text).lower()).strip("_")
    dt = module("homeassistant.util.dt")
    dt.FIXED_NOW = datetime.datetime(2026, 11, 29, 10, 0)
    dt.now = lambda: dt.FIXED_NOW
    util.dt = dt
    ha.util = util
