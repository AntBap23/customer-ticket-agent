# Production release — December 9, 2026

The support-operations release was activated after explicit approval of the production D1 migration.

- Worker: `customer-ticket-agent`
- Version: `8df7413d-898e-4d8d-9f67-5456270fe9ef`
- Deployment: `5e642195-a748-46ef-ad7e-ab5e2c6a8912`
- Traffic: 100% to the new version
- Migration: `drizzle/0002_support_operations.sql`
- Migration SHA-256: `47526eeb1134a11d92374426fb94e5b61027384c1ba74cbc54296b62fff033d8`
- Worker bundle SHA-256: `9b8aa69a547624c516daa4307b60b92120ae531bd635dc9b8418b1b766462b48`
- Existing ticket count before and after migration: 6; foreign-key check returned no violations.
- Pre-deployment validation: all 9 isolated Miniflare/D1 tests passed.

Cloudflare Access was not enabled in the account at deployment time. The Worker preserves its fail-closed staff authentication; the old temporary link is expired and has not been extended. Staff sign-in requires enabling Access and configuring the intended `/staff-login` application, issuer and audience. No customer bridge secret or OpenAI secret was changed. Worker previews remain disabled.

The previous live Worker version remains available for code rollback. A pre-migration D1 Time Travel bookmark is stored only in the ignored local release record; restoring the whole database would need a separate incident decision because it can discard later writes. Additive schema changes do not require database rollback to restore the previous Worker code.

## Staff Access activated — December 13, 2026

The account owner activated Zero Trust Free and explicitly approved email-code authentication for `anthonybaptiste00@gmail.com`. The owner-only reusable Allow policy is attached to the self-hosted application at `customer-ticket-agent.antbap23.workers.dev/staff-login`, with eight-hour sessions. The Worker now verifies issuer `https://fancy-snowflake-3081.cloudflareaccess.com` and the application's real audience. The customer bridge remains outside the Access application's path, global deny-unmatched requests remains disabled, and Worker previews remain disabled. Existing D1, OpenAI and bridge bindings were preserved.

Settings deployment: `04a000f6-09f3-467a-8431-9e0809d6155d`; Worker version: `24b6221c-d7b6-4961-98c6-c8902293f9e9`. End-to-end owner login requires the owner to complete their email code; configuration alone is not evidence of a successful staff session.

## End-to-end staff verification — December 13, 2026

The owner completed the email code successfully. The live support queue identified the session as Support owner. Performance analytics, the 36-case answer-quality report and the controlled knowledge workflow loaded with the staff session. The health endpoint returned `ok`. A customer-bridge request without its separate service credential was rejected even with the staff browser session, confirming the two authorization paths remain separate. Verification used read-only views and did not alter existing tickets or publish knowledge.
