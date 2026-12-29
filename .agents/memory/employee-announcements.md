---
name: Employee announcement scope
description: How pre-sign-in employee messages must be scoped to paired POS terminals.
---

Resolve pre-sign-in announcements through the paired terminal credential to that terminal's assigned store. Return only active announcements from that store; do not accept a store identifier from the public request or gate by whichever store is currently marked active.

**Why:** A terminal's pairing determines its store authorization, and the selected current store can change independently. The credential is the boundary that prevents one store's employee messages from appearing on another store's terminal.

**How to apply:** For unauthenticated welcome and staff PIN screens, resolve the submitted node credential to its stored `storeId`, query active messages only for that store, and render no messages when the terminal is unpaired or the lookup fails.
