# Visitor map Worker

This Worker records coarse visitor locations and page-view events in Cloudflare D1. It serves the aggregated map points at `/visits` and the statistics page at `/stats`. For each new session, it stores the connecting IP from Cloudflare's `CF-Connecting-IP` header in the private D1 column `visitor_recent_visits.client_ip`. Earlier session rows and requests without a valid header have a null IP. Both public endpoints omit the address.

The map location count is limited by the browser to once every six hours. Page-view events record the normalized path, Cloudflare-provided city/country, and timestamp. An anonymous 30-minute session key shared through browser storage lets the Recent visits list show one entry location and time across tabs and page navigation. Returning after 30 minutes of inactivity creates a new Recent visits row, including when the same machine is used from another location. The summary, trend, and popular-path totals still count every page view. Applying the statistics schema preserves the existing map count as the all-time baseline; time-series and path data begin when the event table is deployed.

## Filter Recent Sessions by IP

Recent visits displays US locations as `Boston MA, US` when the session has a state. US sessions without a recorded state and all international sessions use the original city and country code format, such as `Boston, US` or `Montréal, CA`.

Set the optional Worker secret `RECENT_SESSION_EXCLUDED_IPS` in Cloudflare Settings → Variables and Secrets, or run the following command and enter the addresses at the prompt.

```bash
npx wrangler@3 secret put RECENT_SESSION_EXCLUDED_IPS --config=worker/wrangler.toml
```

Use exact IPv4 or IPv6 addresses separated by commas, spaces, or newlines. An unset or empty secret includes everyone. The Worker filters by the session's entry IP before selecting the ten most recent sessions. Changing the list applies immediately to stored sessions with known IPs. All sessions are still recorded, and page views, popular paths, trends, and map totals count traffic from excluded addresses.

To rank the IPs seen since capture began, run this read-only query in the private D1 console:

```sql
SELECT client_ip, COUNT(*) AS sessions
FROM visitor_recent_visits
WHERE client_ip IS NOT NULL
GROUP BY client_ip
ORDER BY sessions DESC, client_ip
LIMIT 10;
```

## Deploy

1. Authenticate without placing an API key in the repository:

   ```bash
   npx wrangler@3 login
   ```

2. If setting up a new instance, create the database:

   ```bash
   npx wrangler@3 d1 create mlz-em-visitors
   ```

3. Put the returned database ID in `wrangler.toml`. The checked-in configuration already points to the deployed `mlz-em-visitors` database.

4. For a new database, initialize the schema from the repository root.

   ```bash
   npx wrangler@3 d1 execute mlz-em-visitors --remote --file=worker/schema.sql --config=worker/wrangler.toml
   ```

   For an existing database, check `PRAGMA table_info(visitor_recent_visits)` in D1. Apply the one-time upgrade below only if the table lacks `client_ip`.

   ```bash
   npx wrangler@3 d1 execute mlz-em-visitors --remote --file=worker/upgrades/session-client-ip.sql --config=worker/wrangler.toml
   ```

   If the table lacks `region`, apply its one-time upgrade as well.

   ```bash
   npx wrangler@3 d1 execute mlz-em-visitors --remote --file=worker/upgrades/session-region.sql --config=worker/wrangler.toml
   ```

5. Once both columns exist, deploy the Worker.

   ```bash
   npx wrangler@3 deploy --config=worker/wrangler.toml
   ```

6. In the personal-site GitHub repository, create an Actions variable named `VISITOR_MAP_API_URL` containing `https://mlz-em-visitor-map.mlz-em.workers.dev`.

For local site development, copy `.env.example` to `.env.local` and set the same URL.

Run `node --test worker/test/session-ips.mjs` with Node 24 to check the migration, session capture, and exclusion behavior against an in-memory SQLite database.
