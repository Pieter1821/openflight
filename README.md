# OpenFlight Browser Flight Simulator

**Play it: [https://openflightsim.co.za](https://openflightsim.co.za)**

A free flight simulator that runs in your browser. Pick an aircraft and a runway, fly over real terrain, and land. There is nothing to install.

![Start screen with an aircraft on the runway at Cape Town](docs/screenshots/start.jpg)

## Screenshots

| | |
|---|---|
| ![Airliner flying towards Table Mountain](docs/screenshots/flight.jpg) | ![Autopilot flying over the lake at Queenstown](docs/screenshots/autopilot.jpg) |
| Flying to a sight | Autopilot |
| ![Cockpit view over the Alps near Innsbruck](docs/screenshots/cockpit.jpg) | ![Final approach with the tower on the radio](docs/screenshots/landing.jpg) |
| Cockpit | Final approach with radio calls and approach frames |

![Map with the route to Table Mountain](docs/screenshots/map.jpg)

## What you can do

- Fly eight aircraft: a touring plane, a bush plane, an aerobatic plane, a fighter jet, a twin-jet airliner, a fast turboprop, a lighter twin jet and a supersonic delta airliner.
- Start from eleven areas: Cape Town, Queenstown, Innsbruck, Madeira, San Francisco, Lukla, George, Rio de Janeiro, Sint Maarten, the Grand Canyon and London, with their nearby airfields. Heathrow has its real terminals.
- Fly a roll, loop, Immelmann or Split-S in the aerobatic plane or the jet and get a score.
- Visit sights, follow a tour, land at another airfield, practise a landing or fly free.
- Change the time and weather: cloud, wind, turbulence, rain, fog and storms.
- Or switch on field weather to fly in what the airfield last reported.
- Fly to 22 wonders and more than 1,200 World Heritage sites: open the map, press **World**, pick one and press **Start here in the air**.
- Fly low and the ground comes to life: grass and rock stay sharp, trees and scrub stand where the satellite photo shows them, mountains throw long shadows, and lakes and seas have shallows, surf and a glittering path towards the sun. Skim the water and you leave a wake. From the cockpit you see rain and ice on the canopy. Each has its own switch under **Time and weather**.
- Fly between the buildings of Cape Town, San Francisco, London and Rio de Janeiro, with lit windows at night. Switch **City buildings** off under Time and weather if your computer is slow.
- See towns light up at dusk, all over the world: street lamps along the real roads, houses that go dark late at night, moving cars, light in the water and under the clouds. Each has its own switch under **City lights**.
- Read the map like a chart, with shaded hills, roads and names. Search for any airfield, sight or town, or switch to satellite photos.
- See tower, ground and ATIS frequencies and radio beacons on the map.
- Share busy airports with computer traffic: aircraft at the gates, pushbacks, a queue for the runway and arrivals in between. Everybody can touch and crash, and the tower works to prevent it.
- Watch the apron: passengers on the stairs, baggage carts, a pushback tug, and a fire engine that comes when it goes wrong.
- Talk to air traffic control, by tower only or with full radio: ground, tower, departure and approach, with route clearances, readbacks and handovers.
- Let the autopilot fly what the controller says: heights, headings, speeds, spacing turns and go-arounds.
- Use the autopilot, or skip ahead to the next sight or the approach.
- Share the sky with other pilots when a server is running.
- Look back at your landed flights in the logbook, kept in your browser.
- Play with a keyboard, gamepad or touch screen.

## How to play

1. Choose an aircraft, a start and a flight, then press **Fly**.
2. Add full power, keep straight, and pull up gently when you reach take-off speed.
3. Follow the amber marker. It shows the distance and the minutes left.
4. To land, follow the frames down the approach, then brake on the runway.

On the start screen, drag the aircraft to look at it from all sides. Scroll or pinch to zoom.

To roll the jet or the aerobatic plane right round, hold A or D (or the stick hard over) and keep holding. Let go and it levels itself.

A crash never resets or blocks the game. You choose when to go back.

Your flight is kept in the browser, so after a refresh or a closed tab you can pick **Continue your flight** on the start screen. **Menu**, then **Exit to main menu**, keeps it too.

| Key | Action |
|---|---|
| W S | Nose down, nose up |
| A D | Roll left, right |
| Q E | Rudder and steering |
| Shift, Z | More power, less power. Stopped with the power off, hold Z to go backwards |
| F V | Flaps down, up |
| Space | Brakes |
| C | Change view |
| H | Hide or show the controls |
| M | Map |
| X | Autopilot |
| T | Skip ahead |
| N | Nearest runway |
| O | Time and weather |
| R | Back to the runway |
| P | Pause |
| / | All keys |

On a phone or tablet, use the on-screen stick, power lever and buttons.

## How it works

**Flight model** (`src/sim`). Each aircraft has its own wing, tail, engine, mass and landing gear. Forces are worked out 120 times a second from the real shape and the moving air, so stall, crosswind, ground effect and runway surface change how it flies. An assist layer holds bank and pitch for you and can be switched off.

**World** (`src/world`, `src/render`). Height and photo tiles are loaded as you fly, sharper near you and coarser far away, and placed on a round Earth. Runways and airfields are flattened into the terrain. The sky, clouds, rain and lights are drawn with WebGL 2.

**Autopilot** (`src/game/autopilot.ts`, `highground.ts`). It moves the same controls you do. It looks ahead at the ground, climbs or goes round mountains, keeps a safe circle to fall back on, and lands the airliner by itself.

**Shared sky** (`server`). A small Node server sends each pilot the positions of others nearby, ten times a second. Without it the game flies solo.

## Run it yourself

You need Node 24.

```sh
npm ci
npm run dev
```

Open the address it prints. To fly with others while developing, run `npm run server` in a second terminal.

| Command | What it does |
|---|---|
| `npm run build` | Type check and production build into `dist` |
| `npm run server` | Serve the built game and the shared sky |
| `npm test` | Run the tests |

## Deploy

The game is a static site. The included `vercel.json` sets the build command, output folder and cache headers.

| Setting | Needed | What it is |
|---|---|---|
| `SITE_URL` | No | Public address, used for link previews. Some hosts, including the one `vercel.json` is for, provide it automatically. |
| `SKY_SERVER` | No | Address of a running shared sky server, for example `wss://sky.example.com/ws`. |

The shared sky is a long-running process, so static hosting alone does not run it. Leave `SKY_SERVER` empty to fly solo.

## Terrain and imagery

Tiles come from a public tile service set in `src/config.ts`. The in-game **Sources** link lists the data credits, from `public/sources.html`. Keep that page up to date when you add data. Check the service's terms and limits before running a busy public site.

OpenFlight is a game. Do not use it for real navigation or flight training.

## License

The code is under the [MIT License](LICENSE). The aircraft models, map data, place names and other material from elsewhere keep their own licenses. See `public/models/LICENSE.txt` and `public/sources.html`.
