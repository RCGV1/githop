# Private GitHop analytics

This Worker serves only GET /admin on githop.app. Deploy it separately from the public site. The public Worker does not need dashboard configuration or authentication dependencies.

1. Protect githop.app/admin with a Cloudflare Access self-hosted application. Use one Allow policy with a single exact owner email and no bypass rules. Check that a signed-out request goes to Access and the homepage stays public.
2. In this directory run `pnpm install --frozen-lockfile` and `node --test dashboard.test.mjs`.
3. Set GITHOP_D1_ID, ACCESS_ISSUER (https://TEAM.cloudflareaccess.com without a trailing slash), ACCESS_AUD (the application's audience tag) and OWNER_EMAIL in the deployment environment. Run `node config.mjs`. Keep the generated config out of version control.
4. Run `pnpm dlx wrangler@4.175.0 deploy -c wrangler.production.json` with authorized Worker and zone access. Verify signed-out denial again and sign in as the owner to check the report.

The Worker [checks the Access JWT](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) and owner email before reading D1. It renders one uncached HTML response with no separate API. Refreshes read seven UTC days of filtered totals and the current growth counters. They make no GitHub requests. See [metric definitions](../docs/metrics.md).

To disable, remove the dashboard Worker route before removing its Access application.
