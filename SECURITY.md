# Security Policy

## Supported Versions

| Version | Supported |
|---------|-----------|
| `1.x` (`main`) | Yes |
| `< 1.0` | Upgrade to `1.0.0` |

## Reporting a Vulnerability

If you discover a security vulnerability in **Zero-Click Expense**, please do **not** open a public GitHub issue.

1. Use GitHub's **Private Vulnerability Reporting** ("Report a vulnerability" under the repository's **Security** tab), or contact the repository maintainers directly.
2. Include a clear description of the issue, affected endpoints or files, reproduction steps, and potential impact.
3. We aim to acknowledge reports within **72 hours** and coordinate a patched release before public disclosure.

## Production Hardening Guidelines

Before exposing Zero-Click Expense outside `localhost`, enforce the following configuration in `.env`:

1. **JWT Secret & Session Hygiene**:
   - Replace the development fallback `JWT_SECRET_KEY` with a high-entropy 32+ byte random string (`openssl rand -hex 32`).
   - Set `AUTH_ENABLED=true` and `AUTH_DEMO_SHORTCUTS=false`.
   - Rotate or remove default seeded demo credentials (`admin@zeroclick.local`, `accountant@zeroclick.local`, `employee@zeroclick.local`) immediately after initial setup.
2. **CORS & Transport Security**:
   - Restrict `CORS_ORIGINS` strictly to your production frontend origin(s) (never `*` with credentials enabled).
   - Terminate TLS (HTTPS) at your reverse proxy (Nginx, Traefik, Caddy, or cloud load balancer) so JWT bearer tokens and `X-API-Key` headers are never transmitted in plaintext.
3. **Webhook Ingestion Keys (`X-API-Key`)**:
   - API keys are stored hashed (SHA-256) and displayed in plaintext only once upon creation.
   - Create separate keys per external workflow (e.g. n8n, Zapier, mail forwarder) and revoke unused keys from `/integrations`.
4. **Receipt File Storage**:
   - Uploaded receipts are validated against MIME allowlists (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`), capped at 10 MB, renamed to UUID filenames, and served via authenticated endpoints with path-traversal guards.
   - Mount `STORAGE_DIR` on an encrypted persistent volume (or plug in an S3/MinIO adapter implementing `ReceiptStorage`) and back up alongside PostgreSQL 16.
5. **Audit Trail Integrity**:
   - `audit_logs` is append-only at the API layer (no update or delete routes). In high-compliance environments, grant the application database role `INSERT`/`SELECT` only on `audit_logs`.
