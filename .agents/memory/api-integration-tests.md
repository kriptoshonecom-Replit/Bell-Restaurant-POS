---
name: API integration tests
description: Runtime constraints for testing the API server from Node's built-in test runner.
---

Node's built-in TypeScript loader does not resolve the API server's extensionless directory and barrel imports. Run integration tests against a built, running API server over HTTP instead of importing the TypeScript app source directly.

**Why:** Direct Node imports failed on the workspace's extensionless source imports, while the API's esbuild workflow runs correctly.

**How to apply:** Start the managed API workflow before running HTTP integration tests, and use `API_TEST_BASE_URL` when the server is not at the default local URL.
