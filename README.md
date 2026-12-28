# ZUII – Ride more. Plan less.

A motorcycle journey planner and ride companion. Mobile-first web app (installable PWA) with a Node API.

## Run it

Needs Node 22.13 or newer.

```
npm install
npm run dev        # app on http://localhost:5173, API on :8787
```

No keys are needed to start. Copy `.env.example` to `.env` to switch on each service.

| Service | Without keys | With keys |
| --- | --- | --- |
| Sign-in and data | Email and password, SQLite file in `.data/` | Firebase Auth (adds Google and password reset), Cloud Firestore |
| Roads, places, map | OSRM, Nominatim, Overpass, OpenStreetMap | Google Routes (two-wheeler), Places, Maps JavaScript |
| Conversation | Built-in language rules | Groq reads messages and answers open questions |
| ₹9 download | Shown as not on sale | Razorpay checkout, verified on the server |
| Weather | Open-Meteo | Open-Meteo |

To try the built app locally: `npm run build`, then `npm run preview` (uses `.env`, port 8787).

Production: copy `.env.production.example` to `.env.production`, run `npm run build`, then `npm start`. It serves the app and API on one port. Location, installation and offline use need HTTPS.

## Sharing, reminders, documents, rider reports, languages

- **View-only links** (`/s/<code>`) are off until the owner creates one. `shared/src/share.ts` builds the public view field by field: no start point within 3 km, no progress, costs, notes or contacts. Stopping deletes the code.
- **Reminders** use web push. On your own computer the keys are made in `.data`; in production run `npm run keys:push` once and set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`. The server checks every 20 minutes. If the host puts it to sleep (Render's free plan does), set up a scheduled job that sends `POST /api/cron/reminders` with `Authorization: Bearer <CRON_SECRET>` every 20 to 30 minutes, or reminders will be missed. `npm run dev` has no service worker, so try notifications with `npm run build && npm run preview`.
- **Tickets and documents** stay in the browser's storage on that device. They are never uploaded, and they are not encrypted.
- **Rider reports** (entry fee, parking, hours) need a checkpoint marked as visited, are shown with a date and no name, and never replace a listed price or the rider's own figure.
- **Hindi, Telugu and Kannada** live in `web/src/i18n/words.ts`, one row a phrase. They are AI drafts until a fluent speaker has checked them. Chat, voice, server messages and the PDF are in English.

## Deploy on Render

`render.yaml` describes the service. In Render choose New > Blueprint, pick the repository and enter the values it asks for (paste the service account JSON without the surrounding quotes). Leave Google Maps keys out until you have two production keys; the app uses OpenStreetMap until then. Afterwards add the site's domain in Firebase under Authentication > Settings > Authorized domains, or Google sign-in will fail. Free instances sleep when idle, so the first visit can be slow.

## Google Maps keys

| | `GOOGLE_MAPS_BROWSER_KEY` | `GOOGLE_MAPS_SERVER_KEY` |
| --- | --- | --- |
| Used by | The map in the web app | The API, for routes and places |
| Visible to visitors | Yes, by design | Never |
| API restrictions | Maps JavaScript API | Routes API, Places API (New) |
| Application restriction | Websites (HTTP referrers) | IP addresses, once hosted on a stable IP |

`GOOGLE_MAPS_MODE` is `demo` (the default in development) or `production`. Use separate keys for each.

- **Demo** suits a [Maps Demo Key](https://developers.google.com/maps/demo-key): 100 requests a day per API, prototyping only. It does not support Compute Route Matrix, so ZUII never calls it in this mode.
- **Production** refuses to start with demo mode on, or if the server key matches the browser key or the Firebase web key.
- **One key missing:** ZUII names it in the log and uses OpenStreetMap.
- **Quota reached:** calls pause for five minutes and riders see a clear message. Restriction and billing errors are logged with the setting to fix.
- `npm run build` ends with a scan that fails if a server key is in the web app.

## Check it

```
npm run typecheck
npm test                 # planner, interpreter, API, payments, privacy, groups (fake providers)
npm run test:live        # plans real trips against the live routing services
node e2e/walk.mjs http://localhost:8787                          # full journey in Chrome, against a built server
node e2e/rail.mjs http://localhost:8787                          # train trip, ticket times, costs, switching to a ride
node e2e/extras.mjs http://localhost:8787                        # sharing, reminders, documents, rider reports, languages
node e2e/ride.mjs http://localhost:8787 .data/zuii.db            # GPS, deviation, offline
node e2e/map-errors.mjs http://localhost:8787 <email> <password> <tripId>   # rejected key, no connection
npm run data:build       # rebuild the destination catalogue from Wikipedia
```

## How it fits together

```
shared/   data contracts, geometry, journey validation (used by both sides)
server/   src/services: interpreter, assistant, discovery, planner, feasibility, trips, costs, riders, payments, package, facilities
          src/providers: osm, google, placeinfo, weather, groq (swappable behind types.ts)
          src/db: SQLite and Firestore behind one Store interface
          data/destinations.json: sourced catalogue
web/      React app
```

Rules the code enforces:

- **One journey object.** Overview, roadbook, map, PDF and riding mode all read `Trip.journey`. Itineraries and checkpoints live inside the trip document rather than in their own collections, so they cannot drift apart.
- **The AI only fills in a form.** It returns an intent and constraints. Places are looked up, distances come from the road network, and `validateJourney` rejects any plan that breaks a rule.
- **Confirmed trips never change silently.** Edits become a proposal that the rider, or every group member, must accept.
- **One cost calculation.** `shared/src/cost.ts` feeds the cost tab, overview, chat, PDF and offline copy, and runs on every read. Each price is marked as listed by a source, entered by a rider, a ZUII estimate, or not counted. Tolls, parking, entry fees and maintenance are never guessed.
- **Paid means verified.** Only a payment confirmed by Razorpay's API creates an entitlement. One order and one entitlement per rider per trip.

## Status

**Working and tested:** email sign-in, onboarding, conversation with retained constraints, discovery, visited/saved/rejected places, planning (round, loop, one-way, multi-day), feasibility, timed day-wise itineraries, trip editing, cost estimates and budgets, map, facilities, checklist, expenses, riding mode, offline package and PDF, emergency page, groups (invites, approvals, votes, cost splitting, consented location), journal, account deletion.

**Checked against the live services:** Firebase email sign-in and Firestore, Google Maps, Routes and Places, Groq, and the Open-Meteo forecast. If Google refuses distance tables (Compute Route Matrix), destination distances come from OpenStreetMap instead.

**Built, but not run against the live service:** Google sign-in, password reset, and Razorpay (its logic is tested against a stand-in).

**Partial:**
- *Avoid highways* and *Scenic* choose between the alternatives the routing engine offers. Often there is only one, and the app says so. Google adds a true avoid-highways option.
- *Weather* warns on the Overview; it does not yet change the feasibility rating or destination suggestions.
- *Riding mode* follows the planned line and speaks checkpoints. It has no turn-by-turn directions, and browsers stop GPS in the background.

- *Opening hours and entry fees* come from OpenStreetMap, which lists few of them in India. Riders can enter fees themselves.
- *Train and bus trips* plan the days around the destination from ticket times and fares the traveller types in. No timetable, fare or seat source is connected, and the app says so.
- *Prices*: no live fuel, hotel or toll price feed is connected. Starting figures for petrol, food and rooms are labelled estimates in `shared/src/cost.ts`.

**Planned:** road-closure feeds (none connected), community features, push notifications, automated tests of Firestore rules.

## Before launch

- **Google Maps terms:** Google restricts storing and offline use of its route content. The paid package stores route geometry, so get this cleared, or keep routes on OSRM, before selling downloads with Google routing.
- **Open data hosts:** the public OSRM, Nominatim, Overpass and OSM tile servers are for light use only. Self-host or use a paid provider. Open-Meteo's free tier is non-commercial.
- **₹9 pricing:** check Razorpay's fees and tax on small payments.
- **Riding times** from OSRM are multiplied by 1.25 for Indian conditions (`RIDE_TIME_FACTOR`). This is a judgement, not a measurement. Tune it with recorded rides.
- **SQLite** suits one server. Use Firestore for more than one.

Destination text is from Wikipedia (CC BY-SA 4.0). Photos are from Wikimedia Commons, credited on the Photo credits page (`/credits`), which is linked from the sign-in screen, Profile, destination pages and shared trips. The licences require that credit, so keep the page if you change the design.

**Nights on the way:** a new ride that would need more than about 8 hours of riding a day (less for newer riders) gets extra days, with a night in a town on the road. The trip says so and offers "Keep it to N days". Riders should still book or check a room: ZUII does not know availability.
