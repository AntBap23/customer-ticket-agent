# Staff sign-in

Open [staff sign-in](https://customer-ticket-agent.antbap23.workers.dev/staff-login), enter `anthonybaptiste00@gmail.com`, and complete Cloudflare's email-code verification. This is independent of your Qualitative AI Studio researcher session. Only the approved address is allowed. The session lasts up to eight hours; the Worker independently checks the JWT signature, issuer, audience, expiry and staff allowlist on each request.

After sign-in, use the support queue or [Support operations](https://customer-ticket-agent.antbap23.workers.dev/operations). Staff notes, analytics and knowledge administration remain staff-only. Customer bridge requests still require their separate server secret and verified customer identity; they do not use this login application.

The Access application covers only `/staff-login`, allowing the Worker to set its separate Secure, HttpOnly, SameSite=Lax `__Host-qual_support_staff` cookie for the staff application after verification. The Access JWT cookie is path-scoped to the login route. Sign out through the support application when done. The old fixed-deadline temporary owner link has not been renewed.

Deployment configuration includes the public issuer domain and audience identifier; these are verification settings, not secrets. Do not add an OTP, session token, bridge secret or API key to source control. Changing the staff email requires explicit authorization and matching updates to both the Access policy and Worker staff allowlist.

Knowledge publication still requires an independent second staff reviewer. A sole staff member can inspect the platform and create drafts but cannot approve their own draft; the review boundary is not relaxed.
