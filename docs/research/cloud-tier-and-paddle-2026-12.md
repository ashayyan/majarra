# Cloud tier and Paddle (research, 2026-12-14)

Owner's ask (2026-12-14): sell through **Paddle**, not Stripe. Find the cheapest way to sell a cloud plan where
the customer's purchase **creates a server from scratch**, so the cost is never fronted from our money or billed to
us before the customer pays. Teams/meeting chat, mobile and masked secret fields are parked.

Prices were read on the vendor pages on 2026-12-14 unless marked. SAR figures are our arithmetic
(1 USD = 3.75 SAR, 1 EUR ≈ 4.43 SAR) and are not quotes.

## 1. Paddle

**What it is:** a merchant of record (MoR). Paddle sells Majarra to the customer in its own name, collects the money,
and files sales tax and VAT in 200+ countries. It also handles fraud, chargebacks and buyer support, then pays us
once a month [P1, P2, P3].

| Item | Finding | Source |
|---|---|---|
| Fee | 5% + 50¢ per checkout transaction, no monthly fee | [P1] |
| Saudi seller | Saudi Arabia is not on the unsupported list; Paddle onboards Saudi-registered businesses | [P5] |
| Payout | Monthly by the 15th, wire or Payoneer, minimum balance $100; some countries pay a $15 SWIFT fee | [P6] |
| AI products | No general ban on AI software; content-generation bans are about faces, deepfakes and voice cloning. VPN and proxies are a *restricted* category, which does not apply to us | [P7] |
| Subscriptions | Trials, upgrades with proration, pause, cancel, dunning (Retain), customer portal hosted by Paddle | [P2] |
| Metered extras | `POST /subscriptions/{id}/charge` bills a one-time charge now or on the next renewal; usage-based billing is in beta | [P8, P9] |
| Fulfilment | Webhooks: `subscription.created` (grant), `subscription.updated` (status: `active`, `past_due`, `paused`, `canceled`) | [P2] |
| Payment methods | Cards, Apple Pay, Google Pay, PayPal and others. **mada is not in Paddle's list.** A mada card co-branded with Visa or Mastercard should go through as that card; a mada-only card may fail *(unverified, test in the sandbox)* | [P10, P11] |

**What Paddle cannot do:** pay for things on the person's behalf. Paddle only sells *our* product. The bot-purchase
tasks (P11-B4, P12-L7, P12-L8) need a different rail and stay parked; bots keep "pay in your own browser".

**Fit with the desktop app:** the app never sees a card. "Upgrade" opens Paddle Checkout on our web page in the
person's own browser (Paddle.js overlay, or a hosted checkout link). The webhook reaches a small backend (one
serverless function plus a database row), which records the plan. The app then reads its plan from that backend
with the account sign-in (P11-F5). Webhook bodies are checked with the `Paddle-Signature` HMAC before they are trusted.

**Replaces:** the Moyasar / HyperPay / Tap shortlist in P10-B3. The trade-off: those three take mada directly
and give a Saudi VAT invoice from us. Paddle charges more per sale (5% + 50¢ against roughly 2–3% *(unverified)*),
but it files VAT for us in every country and we need no tax registration abroad.

## 2. The cloud tier: four ways to run it

| | A. Customer's own cloud account (one click) | B. Server per customer on our account, created on payment | C. Shared host, container per customer (R6 original) | D. Fly.io machine per customer, suspended when idle |
|---|---|---|---|---|
| Who pays the cloud bill | **The customer, directly to the provider** | We do, from the Paddle payment that came first | We do | We do |
| Our cost before the first sale | 0 | 0, plus a Hetzner account in good standing | One always-on host | 0 |
| Created on purchase | Yes: on "Create my server" | Yes: on the `subscription.created` webhook | A container on an existing host | Yes |
| Cost per customer (smallest that fits) | DigitalOcean 1 GB $6/mo; Hetzner CX23 2 vCPU/4 GB €5.49 + €0.50 IPv4 | Same Hetzner CX23 ≈ 26.5 SAR/mo | ≈ 2 GB share of a host (R6: ≈ 33 SAR at 2 GB on Oracle, not re-checked) | shared-cpu-1x 1 GB $6.70/mo while running; $0.15/GB/mo rootfs when stopped |
| What we build | OAuth sign-in to the provider, create the VM with cloud-init running our P10-B5 installer, pair (P10-B2) | Paddle webhook handler, Hetzner API client, cleanup on cancel, limits watch, P10-B2 | Isolation, quotas, scheduler, noisy-neighbour limits (P10-B1) | Machines API, wake on schedule |
| Provider terms (R6) | Best fit: "a remote runtime only that user controls" | API keys / Ollama only (no ChatGPT-plan engines, Claude Code behind P10-B4's flag) | Same as B | Same as B |
| Main risk | Customer needs a cloud account and a card there | Hetzner limits new accounts and, since June 2026, refuses new servers at random for some customers; limit raises are manual and take days | Isolation engineering; one bad tenant hurts others | Schedules need the machine awake; cost grows with uptime |

### A. Customer's own account (recommended first)

The person picks a provider, signs in, and Majarra creates the server in **their** account. The provider bills the
person directly, so nothing is ever on our bill.

- **DigitalOcean:** OAuth for *public* clients (desktop apps) with PKCE and Dynamic Client Registration, so the
  app gets a client ID at run time and holds no secret. A token with the `droplet:create` scope creates the Droplet.
  Billing is per second, capped at $6.00/mo for 1 GB [D1, D3].
- **Vultr:** OAuth too, but our app must be reviewed and approved by Vultr before any customer can use it [V1].
- **Akamai / Linode:** OAuth clients with scopes, including public clients [L1].
- **Hetzner:** no OAuth. The person creates a project API token and pastes it. Main reads it from the clipboard
  into the vault, the same way as the other keys (P0-B5). It is the cheapest per GB [H1].
- The server boots with cloud-init user data that runs `install-server.sh` from P10-B5 and prints the pairing text
  back through the provider's API (or the app pairs over the first connection). Everything after that is
  [PR #217](https://github.com/ashayyan/majarra/pull/217) and [PR #218](https://github.com/ashayyan/majarra/pull/218):
  pairing, keys sent on request, scheduled bots.
- "Delete my server" destroys the VM through the same token, so nothing keeps billing the person after they leave.

We can give this away free (R6 already makes "own server" free), or put it behind a small Paddle plan for the
one-click setup and updates. Both cost us nothing per customer.

### B. Majarra Cloud: a server per customer, created on payment

For people who want no cloud account of their own:

1. They buy "Majarra Cloud" in Paddle Checkout. Paddle charges the month **up front**.
2. `subscription.created` reaches our backend → Hetzner `POST /v1/servers` (CX23, cloud-init with the P10-B5
   installer) → the desktop app pairs with it when the person signs in.
3. Hetzner bills us monthly in arrears, by the hour, capped at the monthly price, so each month's server is paid
   from money Paddle has already collected.
4. `subscription.updated` → `past_due`: bots pause and the server stays. `canceled`: the data can be exported for
   30 days, then the server is deleted (matches P10-B3's rule).

Unit maths at **49 SAR incl. 15% VAT** (our arithmetic): 42.6 SAR after VAT − Paddle 4.3 SAR (5% + 50¢)
− Hetzner ≈ 26.5 SAR = **≈ 12 SAR margin**. At **59 SAR**: ≈ 20 SAR. A 1 GB DigitalOcean Droplet (22.5 SAR) fits a
small margin but only 1 GB of RAM. R6's warning still applies: Claude Code wants 4 GB, so a P10-Q1 load test runs
before any price is published, and B launches with API keys and Ollama only.

Before launch: open the Hetzner account early, pay the first invoices, and request limit raises at least two
weeks ahead [H3]. Watch the hourly availability of the server type and fall back to a second location.

### Not now

- **C (shared host):** cheapest per user at scale, but it needs the isolation work in P10-B1 and fronts the host
  cost before any sale. Revisit once B has enough customers to fill a host.
- **D (Fly.io):** pays off only when the machine sleeps most of the day. Majarra runs schedules and messaging
  gateways, so it is awake most of the time.
- **Oracle Always Free:** halved on 15 June 2026 to 2 OCPU and 12 GB per tenancy, often out of capacity, and only
  for the tenancy owner. It cannot be a product base [O1, O2].

## 3. Recommendation

1. **Paddle** replaces P10-B3's provider shortlist: checkout in the browser, webhook to plan, portal for invoices
   and cancel. We need a Paddle **sandbox** account to build and test it, and live approval needs a website with
   pricing, terms, privacy and a refund policy.
2. **Cloud, step 1 = A:** "Create my server" in the person's own DigitalOcean (OAuth) or Hetzner (pasted token).
   Zero cost to us, and the bill goes to the customer.
3. **Cloud, step 2 = B:** "Majarra Cloud" sold in Paddle at 49 to 59 SAR. The purchase webhook creates the server
   and cancellation deletes it after 30 days. It reuses everything from A except who owns the cloud account.
4. R6's 2026-12-12 note made Teams the only paid product. This brings back one paid single-person plan (B), priced
   from our own unit maths. ROADMAP R6 points here.

## Sources

- [P1] https://www.paddle.com/pricing
- [P2] https://developer.paddle.com/get-started/how-paddle-works/saas/
- [P3] Paddle merchant-of-record pages and help center, read through web search on 2026-12-13
- [P5] https://www.theinternets.money/providers/paddle/in/saudi-arabia (secondary; cites Paddle's supported-countries page)
- [P6] Paddle Help Center on payouts, read through web search on 2026-12-13 (confirm in the dashboard)
- [P7] https://www.paddle.com/help/start/intro-to-paddle/what-am-i-not-allowed-to-sell-on-paddle (updated 2026-04-13)
- [P8] https://developer.paddle.com/api-reference/subscriptions/create-subscription-charge/
- [P9] https://developer.paddle.com/build/usage-based-billing/
- [P10] https://developer.paddle.com/concepts/payment-methods/
- [P11] https://www.paddle.com/blog/local-payment-methods-fltr
- [D1] https://docs.digitalocean.com/reference/api/oauth/
- [D3] https://www.digitalocean.com/pricing/droplets
- [V1] https://docs.vultr.com/platform/iam/oauth/access-tokens/how-to-integrate-a-third-party-app-with-vultr-oauth
- [L1] https://techdocs.akamai.com/linode-api/reference/post-client
- [H1] https://webhosting.today/2026/06/18/hetzners-price-increases-reached-209-the-30-headline-applied-to-a-different-tier/ (CX23 €5.49, CAX11 €5.99 from 15 June 2026; secondary, check Hetzner's own page before pricing)
- [H3] https://cloudfleet.ai/learning/cloud-providers/why-cant-i-create-a-hetzner-server/ (limits, June 2026 restriction)
- [F1] Fly.io Machines pricing, read through web search on 2026-12-13
- [O1] https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm
- [O2] https://www.infoq.com/news/2026/07/oracle-cloud-free-tier-limits/
