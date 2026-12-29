---
name: OpenAPI body naming
description: Avoid Orval TypeScript and Zod export collisions for request-body schemas.
---

Give reusable OpenAPI input schemas names that differ from operation-generated `*Body` aliases. For example, use `StaffPinInput` rather than `ResetStaffPinBody`.

**Why:** Orval generates operation-level body validators and separately exports component types; matching names collide in the package barrel and make code generation's typecheck fail.

**How to apply:** When adding request bodies, name their reusable component `*Input` or another distinct noun, regenerate the client, and run the workspace typecheck.
