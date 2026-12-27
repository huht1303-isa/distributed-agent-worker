# Security and disclosure boundaries

This is a local-only educational demo. Do not expose it to the public internet or use it with sensitive data.

- All example inputs are synthetic, and the server binds only to `127.0.0.1`.
- Authentication tokens and worker lease/session credentials are generated at runtime. Never commit them.
- Workers can perform only two validated built-in operations. There is no shell or arbitrary-code execution endpoint.
- Requests, registration counts, job counts, attempts and input sizes are bounded. No private error stack is returned by the server.
- Status views omit credentials, lease tokens and input payloads. Worker-reported failures use a fixed generic reason; successful result objects are limited to the expected numeric field.
- The shared bearer token is appropriate only for the local demo; it is not a multi-tenant security boundary. Local processes or users with the token can submit and inspect jobs. The HTTP transport is not TLS.
- For real workloads, use authenticated and authorized per-worker identities, TLS, network isolation, secure secret storage, input/output access controls, durable storage and a threat-model review.

Report issues through the repository's normal issue workflow using synthetic reproduction data only. Do not include secrets, personal information, proprietary source code or private service details in reports.
