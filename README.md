# Habit Tracker for Home Assistant

Count how many times a day you did something, and see it as a GitHub-style
heatmap. Habits and their history live in the integration's own storage, so it
adds no helper entities to Home Assistant.

## What you get

- **A dashboard card** with three views: compact (today only), week, and month.
- **Year view**: open it from any card to see the last 12 months, streaks, and
  to correct past days.
- **Actions** for automations, NFC tags and buttons: `habit_tracker.done`,
  `habit_tracker.undo`, `habit_tracker.set_count`, `habit_tracker.add_habit`,
  `habit_tracker.rename_habit`, `habit_tracker.delete_habit`.

## Install

1. In Home Assistant, open the Marketplace (HACS) and add
   `https://github.com/v1ctor/ha-habit-tracker` as a custom repository of type
   **Integration**.
2. Download **Habit Tracker** and restart Home Assistant.
3. Go to **Settings → Devices & services → Add integration** and pick
   **Habit Tracker**.

The card is served by the integration and loads automatically. The
integration adds and updates its own dashboard resource; there is nothing to
add by hand.

## Add a habit

1. Edit a dashboard, add a card and pick **Habit Tracker**.
2. Type the habit's name, choose a view and save.
3. Finish editing the dashboard. The habit is created a moment later.

Two cards with the same name share one habit. Changing the name on a card
later only changes the label; the habit and its history stay.

### Card options

| Option  | Meaning                                                       |
| ------- | ------------------------------------------------------------- |
| `name`  | Habit name. Creates the habit if it does not exist.           |
| `habit` | Habit id. Set by the editor when you rename a card.           |
| `view`  | `compact`, `week` (default) or `month`.                       |
| `goal`  | Target number of times. Default 1.                            |
| `period`| `day` (default) or `week`: what the target is counted over.   |
| `limit` | Most times per day. Presses beyond it are ignored. Optional.  |
| `color` | Hex colour such as `#2da44e`.                                 |

### Targets

A target is a number of times per day or per week, for example 2 times a day
or 3 times a week.

- **Per day**: a day's colour deepens as it approaches the target. A week is
  complete when every day met it.
- **Per week**: any press fills the day. A week (Monday to Sunday) is complete
  when its total reaches the target, and the compact view shows the week's
  total instead of today's.

The month view has a column, and the year view a bottom row, that marks each
week: solid when complete, faint for partial progress.

### Using the card

- **Week and month views**: Done and Undo buttons; tap anywhere else for the
  year view.
- **Compact view**: tap to add one, double tap for the year view, press and
  hold to undo.
- **Year view**: tap a day, then use − and + to correct it. Admins can delete
  the habit from here.

## Actions

```yaml
action: habit_tracker.done
data:
  habit: Reading        # name or id
  # date: "2026-11-29"  # optional, defaults to today
  # count: 1            # optional
  # limit: 1            # optional daily cap
```

`habit_tracker.set_count` sets a day's count outright, which is the way to
import history:

```yaml
action: habit_tracker.set_count
data:
  habit: Reading
  date: "2026-11-20"
  count: 3
```

## Data

Everything is stored in `.storage/habit_tracker` inside the Home Assistant
config folder and is included in Home Assistant backups. Days are counted in
Home Assistant's time zone.

## Development

The logic tests run without Home Assistant installed:

```sh
python3 tests/test_manager.py
node tests/card_smoke.js
node tests/card_targets.js
```

They cover counting, limits, storage and the card's logic. They do not replace
trying the integration in a real Home Assistant.
