# Facebook and Instagram launch

Apply the existing DB migration workflow through 0035_campaign_events, then deploy the API and rebuild the web app with apps/web/.env.example values. Check the API URL and storefront CORS origin. Never place secrets in public variables.

Use the actual storefront host. Put the following in the ad URL parameters for each destination.

- Grocery orders at /groceries
- Grocery credit at /credit

`utm_source={{site_source_name}}&utm_medium=paid_social&utm_campaign={{campaign.id}}&utm_content={{ad.id}}`

Only source and campaign are stored. Use fb or ig for manual tests. No visitor identity fields belong in URLs. Check that a real click resolves the macros. Use the dashboard Marketing tab as an admin. Enter spend separately for each source and campaign for the last 30 days. Data starts after rollout. Attribution uses seven-day browser IDs. Visits can repeat across campaigns and devices. Client-side reporting can miss blocked requests. Public step counts can include bots. Orders and submissions are validated against the signed-in user and counted once per order or applicant. Delivered value includes fees and can change as orders progress.

## Acceptance checks

1. Decline optional tracking in a fresh browser. Verify no campaign requests or analytics cookies and check denied consent on the homepage. Allow through Analytics preferences. Check both ad links on mobile, cart recovery on a later visit, checkout stock errors and a successful test order.
2. Verify PageView, ViewContent, AddToCart, InitiateCheckout and OrderPlaced in Meta Test Events and equivalent events in GA Realtime. Sandboxed tags may have limited matching or be blocked. OrderPlaced is pending review. Do not map it to paid Purchase. No automated delivered Purchase export. Keep application events internal.
3. Test application start and successful submission using a test account. Confirm no vendor script on the application, account or staff pages. Check the dashboard after refreshing. Verify one order even after confirmation refresh.
4. In Tawk.to assign agents, enable notifications, configure coverage hours and an offline contact form. Ask only for a reply address and question. Suggested greeting — “Welcome to Farmer Market! Can we help with groceries, pickup or payment plans?” Test the direct link and a reply. The floating button opens an embedded Tawk.to chat on demand. The separate link opens a new tab. Chat loads only after a click.
5. Use international digits only for WhatsApp. Add a genuine approved quote and attribution together. Saved carts use this browser only. No outbound reminders or ad audiences are activated by this code.
6. Before increasing spend, review retention and deletion for the campaign table, event rate limits, vendor consent settings and ad audience eligibility. Keep credit, identity, account and repayment data out of ad tools.

## Google Tag Manager

GTM-WNKSFCQC loads in the homepage head with consent mode denied by default and limited cookieless signals. Other shopping routes use a consent-gated frame. Configure GA4 through GTM. The direct GA ID fallback is inactive while GTM is selected. Use custom event triggers for page_view, view_item, add_to_cart, begin_checkout and order_placed. Turn off automatic page views to avoid double counting. The frame does not receive checkout form values, credit events, product details or order amounts. Avoid duplicating a direct Meta Pixel in GTM.
