# Orchestration readiness

Run `node scripts/orchestration-check.js` on the authorised host that will connect to both services. The command uses authenticated read requests and emits versioned JSON. It exits 0 when both reads succeed and 1 when a service is blocked or fails. Store the JSON in a private evidence location if needed.

Inject configuration through the host's secret manager or environment.

| Variable | Value |
| --- | --- |
| `PAPERCLIP_URL` | Paperclip origin, such as `http://127.0.0.1:3100` on the same host |
| `PAPERCLIP_COMPANY_ID` | UUID of the authorised Paperclip company |
| `PAPERCLIP_API_KEY` | Paperclip token authorised to read that company's agent roster |
| `AUTOGPT_URL` | Internal AutoGPT backend origin |
| `AUTOGPT_API_KEY` | AutoGPT external API key scoped to read blocks |

Use HTTPS for remote services. The probe disallows redirects and reports status, timing and record counts. It drops upstream response bodies and credentials from the report. Each request has a five-second deadline.

Paperclip's roster read verifies access to the configured company. AutoGPT's block list verifies external API access. Proving execution requires an assigned Paperclip issue, a completed AutoGPT graph and the result of the existing native quality gate. Run `npm run check` separately for the native gate.

Upstream references:

- [Paperclip agent API](https://github.com/paperclipai/paperclip-docs/blob/main/docs/reference/api/agents.md)
- [Paperclip source and requirements](https://github.com/paperclipai/paperclip)
- [AutoGPT external API guide](https://github.com/Significant-Gravitas/AutoGPT/blob/master/docs/platform/integrating/api-guide.md)
- [AutoGPT Platform license and hosting options](https://github.com/Significant-Gravitas/AutoGPT/blob/master/docs/platform/what-is-autogpt-platform.md)
