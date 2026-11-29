"""Constants for the Habit Tracker integration."""

DOMAIN = "habit_tracker"
VERSION = "0.2.1"

STORAGE_KEY = DOMAIN
STORAGE_VERSION = 1
SAVE_DELAY = 2

CARD_FILENAME = "habit-tracker-card.js"
CARD_URL = f"/{DOMAIN}/{CARD_FILENAME}"

DATA_STATIC = f"{DOMAIN}_static_registered"
DATA_WEBSOCKET = f"{DOMAIN}_websocket_registered"

MAX_NAME_LENGTH = 60
MAX_COUNT = 999
