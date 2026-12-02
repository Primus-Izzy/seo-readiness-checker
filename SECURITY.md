# Security policy

SEO Readiness Checker fetches arbitrary URLs on behalf of anonymous visitors, so
security reports are welcome and taken seriously.

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub security advisories:

**[Report a vulnerability](https://github.com/Primus-Izzy/seo-readiness-checker/security/advisories/new)**

Do not open a public issue, pull request or discussion for a security problem
before it is fixed.

A useful report includes:

- what an attacker can do, and what they need to start with;
- the steps, request or page that reproduces it;
- the commit or deployment you tested.

You will get an acknowledgement through the advisory. Please allow reasonable
time for a fix before you disclose the issue anywhere else. Credit is given in
the advisory unless you ask otherwise.

## Supported versions

Fixes land on the `main` branch, which is what the public deployment runs.
Older commits are not patched separately.

## In scope

These matter most, because they are what the scanner is built to prevent:

- Reaching a private, loopback, link-local, CGNAT or cloud metadata address, or
  any port other than 80 and 443, through `/api/scan` or `/api/scan/batch`,
  directly, through a redirect, through DNS rebinding, or through an IPv6 form.
- Making one request cost the server disproportionate CPU, memory or time, for
  example a crafted page that blocks the event loop or inflates the cached
  report.
- Getting past the rate limits or the scan queue limits.
- Script injection through anything the app renders, exports or offers to
  copy: report text, the CSV, JSON and print exports, or the fix snippets.

## Out of scope

- A check giving a wrong verdict on a page. Please open an ordinary issue.
- Findings that need a malicious browser extension or a compromised machine.
- Load testing against someone else's deployment.
