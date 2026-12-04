# Responsible Design & Guardrails

1. **Human Authority Preserved**: AQUASENSE never auto-dispatches field crews, never controls valves/pumps, and never alters customer billing.
2. **No Theft/Fraud Verdicts**: `illegal_connection_review` work orders are treated strictly as non-punitive field audit tasks requiring human verification.
3. **Honest Uncertainty**: Stale or offline telemetry caps confidence below `0.55` and displays exact observation vs overlay timestamps.
4. **Safe Evidence-Bound Language**: All explanations and Bengali summaries quote exact stored metrics and flag `review_required` whenever signals conflict or telemetry degrades.
5. **PII Redaction**: Application logs redact phone numbers, emails, and token/account patterns via `redactPII()` before emission.
