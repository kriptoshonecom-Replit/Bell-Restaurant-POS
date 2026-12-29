---
name: OpenAPI calendar dates
description: Preserve local calendar dates as strings through generated API types.
---

For date-only values that represent a store's local calendar day, define the OpenAPI property as a string with a `YYYY-MM-DD` pattern and omit `format: date`. Orval's generated Zod input type maps `format: date` to a JavaScript `Date`, which can add timezone semantics to a value that should remain a plain date string.

**Why:** Calendar-day overrides should not shift dates when clients serialize or parse them across time zones.

**How to apply:** Use the date pattern for schedule dates and similar local-day fields; use date-time formats only for actual instants.
