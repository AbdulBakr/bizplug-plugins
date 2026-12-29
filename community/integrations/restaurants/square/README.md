# Square adapter (DRAFT reference for `order/1`)

**Status: DRAFT, not connectable.** Built from Square's public documentation and API specification (version
2026-12-16), and run from start to finish on **Square's own sandbox** in December 2026: connecting, the menu, prices, a
refused card, an order paid in play money, the shop's buttons, disconnecting
([what came out](#what-is-verified-and-what-is-not)). **No real shop has used it yet.** Nothing is deployed, which takes
a Square application of BizPlug's own, and the listing waits in this folder: after a try
[with one real shop](#then-with-one-real-shop), a separate pull request publishes it as
`community/integrations/square.json`.

[Square](https://squareup.com) is a till, an item library and card payments for cafés, restaurants and shops. BizPlug
is not affiliated with Square.

| Listing | Contract | Answers at | What a shop gets |
| --- | --- | --- | --- |
| [`square.json`](listing/square.json) | [`order/1`](../../kit/contracts/order-1.md) | `<ADAPTER_BASE_URL>` (or `/square` beside others) | Its Square menu in the plug-in; prices signed to the cent, with its own taxes and automatic discounts; pickup orders paid on Square's page, which customers follow up to the counter |

Three decisions shape it:

- **Square does the sums.** The adapter adds no tax and applies no discount itself. Square prices each basket as the
  order it would become, and that price is signed only when every line, discount, charge and tax adds up to its total.
- **First the payment, then the order.** Square does not support an order that arrives unpaid and is charged at the
  till ([How orders arrive](#how-orders-arrive)). So the customer pays first, on Square's own page, and only then does
  the order reach the shop. The payment pages nobody used are closed here, because Square never closes them.
- **The customer can see how far it is.** After paying, Square sends the customer to the order's own page: a code of
  four characters in large print, the pickup time, and a colour that changes as the shop moves the order on at its
  till.

## Try it

Node 22.18 or later, no install, no account, nothing leaves your machine:

```bash
cd community/integrations/restaurants/square
npm run demo     # everybody played once: connect, menu, price, order, payment, pickup, disconnect
npm run try      # the same to click through: a customer's phone, the shop's counter, and every call in between
npm test         # the adapter's tests, no network
npm run demo -- --keep   # keeps serving, and prints the command for the kit's conformance runner
```

## What a shop needs

- A Square account in the United States, Canada, the United Kingdom, Ireland, France, Spain, Australia or Japan, with
  an active location that takes card payments.
- Items with a fixed price that customers pick up.
- Opening hours in Square, or pickup hours typed while connecting. One of them is required: customers pay before
  anybody at the shop has seen the order, so it must be for a time somebody is there.
- If it also has a Weebly account under the same e-mail address: the two linked with each other. Until then Square
  [makes no payment page](https://developer.squareup.com/docs/checkout-api/guidelines-and-limitations) for it, and
  every order is answered with that reason.

## Connecting

`connect.kind: "redirect"` (stay/1 §10), over Square's
[OAuth code flow](https://developer.squareup.com/docs/oauth-api/overview), with the application of whoever runs this
adapter.

1. BizPlug opens `<base>/connect?state=...&return_url=...`. The adapter checks BizPlug's signed state and sends the
   browser on to Square, where the shop signs in and allows six permissions: `MERCHANT_PROFILE_READ` (its locations),
   `ITEMS_READ`, `INVENTORY_READ`, and `ORDERS_READ`, `ORDERS_WRITE` and `PAYMENTS_WRITE`, the three Square asks for
   to make a payment page.
2. Square sends the browser back to `<base>/oauth/callback` with a code, which is exchanged for the shop's access.
3. A shop with several locations chooses one. Those that cannot take orders are named, with the reason.
4. One page shows the menu as customers will see it, read from Square at that moment: prices, sizes, what cannot be
   ordered and why. The shop takes the tick off what does not belong there; parts it hides on its Square Online site
   come without one. It checks its pickup hours, or types others the way they stand on its door ("Mon-Thu 7am to 6pm,
   Fri-Sat 5pm-2am"): they are shown once more, the way they were read, before they count. "9-5" is not read at all,
   because nobody should have to guess the afternoon. It gives the minutes an order takes (15 unless it says otherwise,
   1 to 1440), and ticks two boxes if it wants to: what is marked as alcoholic, and tips.
5. The browser goes back to BizPlug with a one-time code, exchanged at `POST /v1/connect/token`.

**What is kept:**

| What | Where | Until |
| --- | --- | --- |
| The shop's choices, and Square's refresh token | Sealed in the connection token, which BizPlug holds | |
| The access token made from it: good for 30 days, renewed after a week | Sealed in the store | The shop disconnects |
| What an order's page needs: the connection, the code, the items' names, the shop's address. Nothing about who ordered | Sealed in the store | A day after the pickup |
| Payment pages nobody has paid at yet: Square's ids, and when each closes | The store | They are paid or closed, a week at most |
| A connection somebody has begun | Sealed in the store | 15 minutes later |
| Which plug-ins share one Square account (ten are told apart) | The store | They disconnect; 25 minutes for one nobody finished connecting |
| What every adapter keeps: which calls it has answered, so that none counts twice; the answer to an order, so that a repeat gets the same one; that a connection has ended | The store | Minutes; a day; for good |

Disconnecting closes the shop's open payment pages, and then takes the application out of its Square account. When
other plug-ins still use that account, only this one's access ends.

## How Square maps to the contract

**Menu.** `POST /v2/catalog/search` brings the items and a part of what they name. One more round asks for the stock,
and for what did not come along: most of the items' categories, and the hours their menus are served. `?q=` and
`?category=` go to `POST /v2/catalog/search-catalog-items`, which looks in names, descriptions, SKUs
and barcodes.

| order/1 | Square |
| --- | --- |
| `price` | The variation's price, or the location's own. Of several variations, the lowest |
| `variants` | An item's variations when it has more than one, with SKU, picture and item options as `attributes` |
| `option_groups` | Modifier lists, with the item's own minimum, maximum and defaults. Choices hidden online or sold out at the location are left out |
| `price: null` | What a basket cannot say: a price asked at the till, sale by weight, a text to write, the same choice more than once, a choice that opens more of them. The description says "Cannot be ordered here:" and why |
| `available`, `stock` | Sold out at the location, until the time the shop gave; the count, where it tracks stock there |
| `tax_rate`, `prices_include_tax` | The one tax an item carries; `false` as soon as a tax comes on top of anything |
| `allergens`, `dietary` | A food item's ingredients and dietary preferences, as the shop entered them |
| `categories` | The item's categories; for one that is only on menus, those. Kitchen categories are not shown |
| Served at certain hours | The availability periods of the menus it is on: "Served Mon-Fri 07:00-11:00." in the description, and `closed` for a pickup outside them |
| Left out | Archived items, items of other locations, everything that is not picked up (gift cards, appointments, events, donations and so on), and what the shop took the tick off |

A menu holds 500 items, 100 categories and 950 kB; beyond that it says `truncated`, and a search finds the rest. It
says so too when Square does not answer for a further page of a long catalog in time: a chat then gets what is there.
The page a shop connects on never does that: what the shop could not see, it could not take the tick off either.

**Price.** Location, items and stock are read again for every basket. Then
[`POST /v2/orders/calculate`](https://developer.squareup.com/docs/orders-api/price-adjustments) prices the very order
that would be made, with `auto_apply_taxes` and `auto_apply_discounts`, and makes nothing. The offer names each
discount, service charge and tax as the shop calls it. If any sum does not come out to the cent, the answer is
`unknown` and nothing is signed. "As soon as possible" is after the shop's minutes to prepare, and only while it is
open, when the order is made and when it is ready.

**The order** is made by paying for it: `partner_link` is the only method. The basket is checked once more, then
`POST /v2/online-checkout/payment-links` makes a payment page for the order. Its total is compared with the signed
one; if they differ, the page is deleted and the answer is `409`: nobody is ever charged another amount than the one
they were told. A tip the customer adds there comes on top. Coupons and loyalty rewards are switched off on the page
because they would change the total, and bank transfers because they clear days after the food was handed over. The
same offer always leads to the same page, also when an answer got lost on the way.

| order/1 state | Square |
| --- | --- |
| `held` | Nobody has paid: the order behind the page is a `DRAFT`, or `OPEN` with everything still due after a refused card |
| `confirmed` | Paid: `OPEN`, its fulfilment `PROPOSED` |
| `accepted` | Fulfilment `RESERVED`: the shop pressed In progress |
| `ready` | Fulfilment `PREPARED` |
| `completed` | Fulfilment `COMPLETED`: picked up |
| `cancelled` | Paid, then cancelled by the shop |
| `declined` | Fulfilment `FAILED` |
| `released` | Cancelled before anybody paid: the page is closed |

`DELETE /v1/order/{id}` closes a page nobody paid at. A paid order answers `409`: only the shop can cancel it and give
the money back, in Square. Money given back without cancelling changes no state here: Square
[writes a refund on an order of its own](https://developer.squareup.com/docs/orders-api/order-returns-exchanges), and the
paid one stays as it was.

**Unpaid pages.** A page for "as soon as possible" closes 15 minutes after the offer ran out (25 after the price), or
earlier when the order could not be made any more before the shop closes. For a chosen time, it closes when the
kitchen has to start, and after a day at the latest. A timer does it; after a restart, whoever next asks that shop for
its menu, a price or anything else does. When Square does not answer, it is asked again every five minutes for a day.

Closing a page takes more than deleting it. Once a card was refused on it, the order is no longer a draft, and Square
[leaves it as it is](https://developer.squareup.com/forums/t/deletepaymentlink-after-completed-payment-order-preservation-webhook-behavior-and-cross-application-visibility-api-2025-10-16/29108)
when the page is deleted. Shops have reported customers who
[still paid there hours later](https://developer.squareup.com/forums/t/delete-payment-link-api-didnt-return-the-cancelled-order-id-and-the-link-didnt-expire/21874).
So the adapter looks at the order again, and cancels it together with its fulfilment
([`PUT /v2/orders/{id}`](https://developer.squareup.com/docs/orders-api/fulfillments)). Square does that only while
nothing was paid: whoever pays in that very moment gets their order.

**The order's page** (`<base>/order/<22 characters>`, an address only Square's payment page is given) speaks English,
French, Spanish and Japanese, in the shop's own time and currency. It asks Square at most once in ten seconds however
many look at it, rests while it is in the background, and stops when the order is over. It works without scripts too.
A shop that disconnects takes the news away, not the code: whoever has paid still sees it, with the way to the shop.

## How orders arrive

The shop finds each order under Orders in Square: paid, with the customer's name and the pickup time. There is nothing
to type in and nothing to collect. Below the items stands a note, which begins with "BizPlug" and the code on the
customer's page and goes on with what the customer wrote: `BizPlug 7KQM: We are two, arriving by bike.` (Where both
would be longer than the 500 characters Square takes, it holds the customer's words alone: they may name an allergy.) The
order's `ticket_name` and `reference_id` say the code as well, but the Dashboard shows neither.

Paying at the counter is left out on purpose:

- Square's documentation: orders with a fulfilment
  [appear in the Dashboard and Point of Sale only after they are paid for](https://developer.squareup.com/docs/orders-api/fulfillments)
  (also: [Create Orders](https://developer.squareup.com/docs/orders-api/create-orders)).
- Square's staff, 24 November 2026: making an unpaid order through the API and charging it at the till
  "[is not currently a supported, documented integration pattern](https://developer.squareup.com/forums/t/orders-created-via-orders-api-with-a-pickup-fulfillment-state-proposed-can-t-be-tendered-at-pos-for-some-sellers-what-controls-tenderability/28703)".
  Such an order may show up in some accounts, but that does not mean the staff can take the money (also:
  [28801](https://developer.squareup.com/forums/t/is-it-possible-to-create-an-unpaid-order-through-orders-api-and-collect-payment-later-through-square-pos/28801)).
- Square's own [order-ahead example](https://developer.squareup.com/docs/orders-api/order-ahead-usecase) takes the
  payment before the shop starts.

The payment pages [have no end of their own](https://developer.squareup.com/forums/t/redirection-after-deleting-payment-link/19087),
and a shop [does not find them in its Dashboard](https://developer.squareup.com/forums/t/managing-payment-links-dashboard-vs-api/6110).
That is why the adapter remembers them and closes them itself.

## What is verified, and what is not

**On Square's sandbox**, on 29 December 2026: every step of [`npm run sandbox`](#verify-on-squares-sandbox). This is
what Square did where its documentation leaves something open, or says something else:

| Question | Square's sandbox | The adapter |
| --- | --- | --- |
| What comes along with an item? According to the documentation, its categories do | Only the one it is reported under: not the others, not its menus, not its item options | Asks for what is missing. With a menu come the hours it is served |
| What does the shop see of an order? | In its Dashboard, under Orders: the customer's name, phone and e-mail, the pickup time, the items with their choices and notes, and the pickup note. Not `ticket_name` or `reference_id`. The `payment_note` shows under Transactions | Puts the code into the pickup note and the payment's |
| What do the shop's buttons write? | In progress `RESERVED`, Ready `PREPARED`, Picked up `COMPLETED`. After Cancel & refund, the fulfilment is `CANCELED` and the order `COMPLETED` | Goes by the fulfilment |
| May an order come without anybody's name? | Yes | Sends none, since the chat does not pass one on. If Square refused, it would ask once more with the order's name |
| Does the pickup time of an order for "as soon as possible" move when the customer takes time to pay? | No, it counts from when the page was made | The customer's page counts from the payment: Square's time is earlier by as long as that took |
| Do taxes and automatic discounts count on a payment page as in the price? | Yes, to the cent | Compares the totals all the same: a page with another total is never handed out |
| Is an order cancelled with its page after a refused card, and does it take another card? | Deleting the page leaves it open, as shops had reported. Once the order itself is cancelled, no card is taken | Cancels the order itself |
| What if a page is deleted that is gone already? | The same answer as the first time, without the cancelled order's id | Whatever the answer, looks at the order behind the page |
| Which ways to pay does a page have beside cards, with only bank transfers switched off? | Apple Pay and Google Pay, but not Cash App and Afterpay, says the API | Names no others |
| How are hours past midnight written? | As two periods, to 24:00 and from 00:00 the next day. One that ends before it begins is refused | Reads either as one night |
| When does access end after a disconnect? | One to three seconds after Square said that it has | |

**On a pretend Square** ([`test/square.ts`](test/square.ts)): everything on this page. It keeps to the documented
shapes, limits, errors and rounding (both ways a tax's fraction of a cent can fall), and to the sandbox where that did
something else. It can lose an answer, take too long, refuse a card or change a price in between. Beside a test for each
rule, [`test/random.test.ts`](test/random.test.ts) makes up shops, baskets and whole days at the counter: customers,
staff, cards and restarts in any order, on two servers at once, while Square is slow, busy or gone. After every step it
checks that what was promised still holds. `npm test` plays 60 days. For 5,000 of them:

```bash
SEEDS=5000 node --test test/random.test.ts   # PowerShell: $env:SEEDS = 5000; node --test test/random.test.ts
```

**Read in Square's documentation, specification or staff answers, and built that way.** The pages for each part of
Square's API are named in [`src/square.ts`](src/square.ts).

**Still open.** Only a real shop, or time, can tell. The adapter works either way.

| Open | What is known, or what the adapter does |
| --- | --- |
| How the order shows on Point of Sale and a kitchen screen, and how it prints | The sandbox has none of them |
| What customers see where they pay | In place of Square's payment page the sandbox has a panel with a button. The amount was right, and so was the address it sends the customer on to |
| Whether the money goes back when the shop cancels an order in its Dashboard | In the sandbox the order was cancelled, and the refund failed. The customer's page and the chat say that it is cancelled, and promise no money |
| How long Square remembers a repeated request | Orders are repeated within minutes, never later |
| Whether an access token goes on working once Square has given the next one | A server whose token is refused takes the newest from the store. A plug-in that disconnects ends every one it still knows |
| Square's rate limits | A `429` is answered as busy, and nothing is tried again and again |

### Verify on Square's sandbox

Free, and in play money. It takes a Square developer account, which you make yourself at
https://developer.squareup.com.

1. In the Developer Console, make an application, open it, and choose **Sandbox** at the top: every new browser begins
   with Production.
2. Under **OAuth**, press **Update** beside Sandbox Redirect URL, and enter `http://localhost:8790/oauth/callback`. The
   pair the script needs is on the same page: Sandbox Application ID and Sandbox Application secret.
3. Under **Credentials** is the Sandbox Access token of the Default Test Account. Give it to the script as well, and it
   puts a small menu into that account. Without it, add an item with a price there yourself.
4. Under **Sandbox test accounts**, open that account's **Square Dashboard**, and leave it open: Square's sign-in
   works only in a browser where it is.
5. Stop `npm run try` if it is running, because both use ports 8790 and 8791, and start the script:

   ```bash
   export SQUARE_APPLICATION_ID=sandbox-... SQUARE_APPLICATION_SECRET=sandbox-...
   export SQUARE_ACCESS_TOKEN=...   # only to have the menu made
   npm run sandbox
   ```

   In PowerShell: `$env:SQUARE_APPLICATION_ID = "sandbox-..."` and so on, then `npm run sandbox`.
6. Do what it prints. In place of a payment page, Square shows its Checkout API Sandbox Testing Panel: press **Next**,
   **Test Payment**, and then the address under "Customer redirected to". That is the order's own page, and it changes
   while the script presses the shop's buttons.

It connects, reads the menu and searches it, ends its own access and sees it renewed, prices a basket, makes an order for
tomorrow and withdraws it, does the same after a refused card, makes one for you to pay, moves it on, and disconnects.
Every line says `ok`, `FAIL` with what Square answered, or `note` for something the documentation leaves open. It refuses
the pair for real shops, and prints no secret. The paid order stays in the account's Dashboard, under Orders.

### Then with one real shop

1. Sign in with an account that has several locations, and one without opening hours.
2. Order and pay a small amount, and see which ways to pay the page offers. Look at the order on Point of Sale: the
   customer's name, the pickup time, the choices, the note with the code, and whether a ticket prints with all of them.
3. Press In progress, Ready and Picked up while the order's page is open on a phone.
4. Order again, and cancel and refund it in Square: the page and the chat must both say that it is cancelled, and the
   money must go back, which the sandbox did not do.
5. Let one payment page run out, and try to pay on it afterwards. Then the same on a page where a card was refused
   first.
6. Disconnect, and see that the application is gone from App integrations in the Square Dashboard.

## Limits

- **Pickup only.** Square opens delivery and eating in to partners alone.
- **One location per plug-in.** A shop with two connects two plug-ins.
- **No coupons, loyalty points or discounts for customer groups**: nobody is signed in when they ask for a price.
- **Holidays.** Square's API has no hours for single days. On a day the shop is closed, it takes that day out of its
  opening hours in Square: they are read again for every order.
- **Money back** is given in Square, by the shop.
- **Leaving.** Disconnecting in BizPlug closes the shop's unpaid payment pages. Taking the application out under App
  integrations in Square does not, nor does a disconnect while Square does not answer: without the shop's access, they
  can no longer be closed from here.
- **Not on the menu to order:** sale by weight, prices asked at the till, items that need something written, choices
  inside choices. They are shown with the reason.
- At most 200 unpaid payment pages are remembered per plug-in, and at most 2,000 catalog items are looked through for
  one menu.
- A shop with more than about 250 menu categories cannot connect: the kit's pages take what a form sends in the
  address, and servers cut that off at 8 kB.

## Deploy

As every adapter ([kit/README.md](../../kit/README.md)), plus:

| Variable | | |
| --- | --- | --- |
| `SQUARE_APPLICATION_ID`, `SQUARE_APPLICATION_SECRET` | required | The application's pair, from **OAuth** in Square's Developer Console. Its redirect URL must be `<base_url>/oauth/callback`, with https. |
| `STORE_URL` | required outside localhost | A store that survives a restart: `file:./data/adapters.db` for one machine, a Redis or MongoDB address for several. Without one, open payment pages would be forgotten, and the adapter refuses to start. |
| `SQUARE_API_BASE` | not set | Only for a stand-in. A pair that begins with `sandbox-` goes to Square's sandbox by itself, any other to `https://connect.squareup.com`. |

Before real shops connect, go through Square's own
[checklist](https://developer.squareup.com/docs/oauth-api/movetoprod): the adapter keeps its tokens sealed, renews
them weekly, asks for no permission it does not use, and has every shop sign in anew (`session=false`).
