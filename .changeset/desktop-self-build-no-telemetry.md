---
'@inkeep/openknowledge': patch
---

The OpenKnowledge-OSS desktop build turns off diagnostic recording by default, starts no crash reporter on macOS, sends no OpenTelemetry data, never loads Sentry or PostHog, and offers an e-mail draft instead of uploading a bug report.

Local operational logs and crash records stay on the Mac.
